import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { funcionesDeEmpresa } from '../funciones-tienda';
import {
  evaluarCanje,
  montoQueSumaPuntos,
  motivoReglasInvalidas,
  pedidoEntregado,
  puntosPorCompra,
  reglasDe,
  resumenReglas,
  type CanjePuntos,
  type ReglasPuntos,
} from './puntos-tienda';
import type { AjustarPuntosDto, GuardarProgramaPuntosDto, ListarClientesPuntosDto } from './dto/puntos-tienda.dto';

/** Cliente de Prisma o la transacción en curso. */
type Db = Pick<PrismaService, 'clienteTienda' | 'movimientoPuntosTienda' | 'pedidoTienda' | 'programaPuntosTienda'>;
type TipoMovimiento = 'GANADOS' | 'CANJE' | 'DEVOLUCION' | 'AJUSTE' | 'BIENVENIDA';

/** Error de puntos al confirmar el pedido: el checkout lo reconoce por `error`. */
export class PuntosNoValidosException extends BadRequestException {
  constructor(mensaje: string) {
    super(mensaje);
    // El filtro global responde `error: exception.name` (como CuponNoValido).
    this.name = 'PuntosNoValidos';
  }
}

const POR_PAGINA = 50;
const SELECT_CLIENTE = {
  id: true,
  nombre: true,
  celular: true,
  email: true,
  puntos: true,
  creadoEn: true,
} satisfies Prisma.ClienteTiendaSelect;

/**
 * Puntos de fidelidad de la tienda: reglas del programa (panel), saldo del
 * comprador (su cuenta), canje en el checkout y puntos ganados al entregar.
 * Función del plan `tienePuntosTienda` (requiere la cuenta del comprador).
 */
@Injectable()
export class PuntosTiendaService {
  private readonly logger = new Logger(PuntosTiendaService.name);

  constructor(private readonly prisma: PrismaService) {}

  async reglas(empresaId: number, db: Pick<Db, 'programaPuntosTienda'> = this.prisma): Promise<ReglasPuntos> {
    return reglasDe(await db.programaPuntosTienda.findUnique({ where: { empresaId } }));
  }

  // ─── Panel ────────────────────────────────────────────────────────────────

  async programa(empresaId: number) {
    const [reglas, agregado, conPuntos] = await Promise.all([
      this.reglas(empresaId),
      this.prisma.clienteTienda.aggregate({ where: { empresaId }, _sum: { puntos: true } }),
      this.prisma.clienteTienda.count({ where: { empresaId, puntos: { gt: 0 } } }),
    ]);
    const enCirculacion = agregado._sum.puntos ?? 0;
    return {
      reglas,
      resumen: {
        clientesConPuntos: conPuntos,
        puntosEnCirculacion: enCirculacion,
        valorEnCirculacion: Math.round(enCirculacion * reglas.valorPunto * 100) / 100,
      },
    };
  }

  async guardarPrograma(empresaId: number, dto: GuardarProgramaPuntosDto) {
    const reglas = { ...(await this.reglas(empresaId)), ...dto } as ReglasPuntos;
    const motivo = motivoReglasInvalidas(reglas);
    if (motivo) throw new BadRequestException(motivo);
    const data = {
      activo: reglas.activo,
      puntosPorSol: reglas.puntosPorSol,
      valorPunto: reglas.valorPunto,
      minimoCanje: reglas.minimoCanje,
      maxPorcentaje: reglas.maxPorcentaje,
      puntosBienvenida: reglas.puntosBienvenida,
    };
    await this.prisma.programaPuntosTienda.upsert({ where: { empresaId }, create: { empresaId, ...data }, update: data });
    return this.programa(empresaId);
  }

  async listarClientes(empresaId: number, q: ListarClientesPuntosDto = {}) {
    const busqueda = String(q.q ?? '').trim();
    const digitos = busqueda.replace(/\D/g, '');
    const where: Prisma.ClienteTiendaWhereInput = {
      empresaId,
      ...(busqueda
        ? {
            OR: [
              { nombre: { contains: busqueda, mode: 'insensitive' } },
              { email: { contains: busqueda.toLowerCase() } },
              ...(digitos.length >= 3 ? [{ celular: { contains: digitos } }] : []),
            ],
          }
        : { puntos: { gt: 0 } }),
    };
    const pagina = Math.max(1, Number(q.pagina) || 1);
    const [items, total] = await Promise.all([
      this.prisma.clienteTienda.findMany({
        where,
        select: SELECT_CLIENTE,
        orderBy: [{ puntos: 'desc' }, { id: 'desc' }],
        skip: (pagina - 1) * POR_PAGINA,
        take: POR_PAGINA,
      }),
      this.prisma.clienteTienda.count({ where }),
    ]);
    return { items, total, pagina, porPagina: POR_PAGINA };
  }

  async movimientosCliente(empresaId: number, clienteTiendaId: number) {
    const cliente = await this.prisma.clienteTienda.findFirst({ where: { id: clienteTiendaId, empresaId }, select: SELECT_CLIENTE });
    if (!cliente) throw new NotFoundException('Cliente no encontrado');
    return { cliente, movimientos: await this.historial(clienteTiendaId, 100) };
  }

  async ajustar(empresaId: number, clienteTiendaId: number, dto: AjustarPuntosDto, usuarioId?: number) {
    const puntos = Math.trunc(Number(dto.puntos));
    if (!puntos) throw new BadRequestException('Escribe cuántos puntos sumar o quitar.');
    const nota = String(dto.nota ?? '').trim();
    if (!nota) throw new BadRequestException('Escribe el motivo del ajuste.');
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.clienteTienda.updateMany({
        where: { id: clienteTiendaId, empresaId, ...(puntos < 0 ? { puntos: { gte: -puntos } } : {}) },
        data: { puntos: { increment: puntos } },
      });
      if (!r.count) {
        const existe = await tx.clienteTienda.count({ where: { id: clienteTiendaId, empresaId } });
        throw existe
          ? new BadRequestException('El cliente no tiene tantos puntos para quitar.')
          : new NotFoundException('Cliente no encontrado');
      }
      await this.registrar(tx, empresaId, clienteTiendaId, 'AJUSTE', puntos, null, nota, usuarioId);
    });
    return this.movimientosCliente(empresaId, clienteTiendaId);
  }

  // ─── Comprador (tienda pública) ──────────────────────────────────────────

  /** Programa vigente para la tienda; null si la función o el programa están apagados. */
  async programaPublico(empresaId: number) {
    if (!(await funcionesDeEmpresa(this.prisma, empresaId)).puntos) return null;
    const r = await this.reglas(empresaId);
    if (!r.activo) return null;
    return {
      puntosPorSol: r.puntosPorSol,
      valorPunto: r.valorPunto,
      minimoCanje: r.minimoCanje,
      maxPorcentaje: r.maxPorcentaje,
      puntosBienvenida: r.puntosBienvenida,
      resumen: resumenReglas(r),
    };
  }

  /** Saldo y movimientos del comprador con sesión; programa null = no hay. */
  async deCliente(empresaId: number, clienteTiendaId: number) {
    const programa = await this.programaPublico(empresaId);
    const cliente = await this.prisma.clienteTienda.findFirst({ where: { id: clienteTiendaId, empresaId }, select: { puntos: true } });
    return {
      programa,
      puntos: cliente?.puntos ?? 0,
      movimientos: programa ? await this.historial(clienteTiendaId, 30) : [],
    };
  }

  private historial(clienteTiendaId: number, take: number) {
    return this.prisma.movimientoPuntosTienda.findMany({
      where: { clienteTiendaId },
      orderBy: { id: 'desc' },
      take,
      select: { id: true, tipo: true, puntos: true, saldoDespues: true, nota: true, pedidoId: true, creadoEn: true },
    });
  }

  /** Puntos de regalo al crear la cuenta (una sola vez). */
  async darBienvenida(empresaId: number, clienteTiendaId: number) {
    const programa = await this.programaPublico(empresaId);
    if (!programa?.puntosBienvenida) return;
    await this.prisma.$transaction(async (tx) => {
      const ya = await tx.movimientoPuntosTienda.count({ where: { clienteTiendaId, tipo: 'BIENVENIDA' } });
      if (ya) return;
      await tx.clienteTienda.update({ where: { id: clienteTiendaId }, data: { puntos: { increment: programa.puntosBienvenida } } });
      await this.registrar(tx, empresaId, clienteTiendaId, 'BIENVENIDA', programa.puntosBienvenida, null, 'Bienvenida');
    });
  }

  // ─── Checkout ────────────────────────────────────────────────────────────

  /**
   * Valida el canje del pedido (sin tocar el saldo). `montoProductos` es lo de
   * los productos ya con promociones y cupón.
   */
  async evaluarParaPedido(
    empresaId: number,
    clienteTiendaId: number | null | undefined,
    pedidos: unknown,
    montoProductos: number,
  ): Promise<CanjePuntos> {
    const p = Math.trunc(Number(pedidos) || 0);
    if (p <= 0) return { puntos: 0, descuento: 0 };
    if (!clienteTiendaId) throw new PuntosNoValidosException('Inicia sesión para usar tus puntos.');
    if (!(await funcionesDeEmpresa(this.prisma, empresaId)).puntos) {
      throw new PuntosNoValidosException('Esta tienda ya no tiene programa de puntos.');
    }
    const [reglas, cliente] = await Promise.all([
      this.reglas(empresaId),
      this.prisma.clienteTienda.findFirst({ where: { id: clienteTiendaId, empresaId }, select: { puntos: true } }),
    ]);
    const r = evaluarCanje(reglas, p, cliente?.puntos ?? 0, montoProductos);
    if (!r.ok) throw new PuntosNoValidosException(r.motivo);
    return r.canje;
  }

  /**
   * Descuenta los puntos ANTES de cobrar, con un update condicional: dos
   * pedidos a la vez no dejan el saldo en negativo. Devuelve el movimiento.
   */
  async canjear(empresaId: number, clienteTiendaId: number, puntos: number): Promise<number | null> {
    if (puntos <= 0) return null;
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.clienteTienda.updateMany({
        where: { id: clienteTiendaId, empresaId, puntos: { gte: puntos } },
        data: { puntos: { decrement: puntos } },
      });
      if (!r.count) throw new PuntosNoValidosException('Tus puntos cambiaron. Vuelve a elegir cuántos usar.');
      return this.registrar(tx, empresaId, clienteTiendaId, 'CANJE', -puntos, null, 'Compra en la tienda');
    });
  }

  async ligarAlPedido(movimientoId: number | null, pedidoId: number) {
    if (!movimientoId) return;
    await this.prisma.movimientoPuntosTienda.update({ where: { id: movimientoId }, data: { pedidoId } });
  }

  /** El pedido no llegó a crearse (tarjeta rechazada, cupón agotado…): vuelven. */
  async deshacerCanje(empresaId: number, clienteTiendaId: number, puntos: number) {
    if (puntos <= 0) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.clienteTienda.update({ where: { id: clienteTiendaId }, data: { puntos: { increment: puntos } } });
      await this.registrar(tx, empresaId, clienteTiendaId, 'DEVOLUCION', puntos, null, 'El pedido no se completó');
    });
  }

  /**
   * Pedido cancelado: vuelven los puntos canjeados (neto de sus movimientos,
   * así cancelar dos veces no devuelve dos veces) y se quitan los ganados.
   */
  async alCancelar(
    tx: Db,
    pedido: { id: number; empresaId: number; clienteTiendaId: number | null; puntosGanados?: number | null },
    usuarioId?: number | null,
  ) {
    if (!pedido.clienteTiendaId) return;
    const neto = await this.netoCanje(tx, pedido.id);
    if (neto < 0) {
      await tx.clienteTienda.update({ where: { id: pedido.clienteTiendaId }, data: { puntos: { increment: -neto } } });
      await this.registrar(tx, pedido.empresaId, pedido.clienteTiendaId, 'DEVOLUCION', -neto, pedido.id, 'Pedido cancelado', usuarioId);
    }
    const ganados = Number(pedido.puntosGanados ?? 0);
    if (ganados > 0) {
      // Si ya los gastó, se quita lo que quede: el saldo nunca baja de cero.
      const { puntos } = await tx.clienteTienda.findUniqueOrThrow({ where: { id: pedido.clienteTiendaId }, select: { puntos: true } });
      const quitar = Math.min(ganados, puntos);
      await tx.pedidoTienda.update({ where: { id: pedido.id }, data: { puntosGanados: 0 } });
      if (quitar > 0) {
        await tx.clienteTienda.update({ where: { id: pedido.clienteTiendaId }, data: { puntos: { decrement: quitar } } });
      }
      await this.registrar(tx, pedido.empresaId, pedido.clienteTiendaId, 'GANADOS', -quitar, pedido.id, 'Pedido cancelado', usuarioId);
    }
  }

  /**
   * Reactivar un pedido cancelado vuelve a descontar los puntos que canjeó.
   * Si ya no los tiene, no se reactiva (motivo). Los ganados vuelven al entregarse.
   */
  async motivoParaReactivar(
    tx: Db,
    pedido: { id: number; empresaId: number; clienteTiendaId: number | null; puntosCanjeados?: number | null },
    usuarioId?: number | null,
  ): Promise<string | null> {
    const canjeados = Number(pedido.puntosCanjeados ?? 0);
    if (!pedido.clienteTiendaId || canjeados <= 0) return null;
    const falta = canjeados + (await this.netoCanje(tx, pedido.id));
    if (falta <= 0) return null;
    const r = await tx.clienteTienda.updateMany({
      where: { id: pedido.clienteTiendaId, puntos: { gte: falta } },
      data: { puntos: { decrement: falta } },
    });
    if (!r.count) return `el cliente ya no tiene los ${falta} puntos que canjeó`;
    await this.registrar(tx, pedido.empresaId, pedido.clienteTiendaId, 'CANJE', -falta, pedido.id, 'Pedido reactivado', usuarioId);
    return null;
  }

  /** Canjes y devoluciones del pedido (sin los ganados). */
  private async netoCanje(tx: Db, pedidoId: number): Promise<number> {
    const r = await tx.movimientoPuntosTienda.aggregate({
      where: { pedidoId, tipo: { in: ['CANJE', 'DEVOLUCION'] } },
      _sum: { puntos: true },
    });
    return r._sum.puntos ?? 0;
  }

  // ─── Ganar al entregar ───────────────────────────────────────────────────

  /**
   * Da los puntos de un pedido entregado (una sola vez). Se llama al cambiar
   * el estado desde el panel y cuando el despacho marca la entrega; si nada
   * aplica (sin cuenta, sin programa, ya dados) no hace nada.
   */
  async otorgarPorPedido(pedidoId: number, usuarioId?: number | null): Promise<number> {
    const pedido = await this.prisma.pedidoTienda.findUnique({
      where: { id: pedidoId },
      select: {
        id: true,
        empresaId: true,
        clienteTiendaId: true,
        estado: true,
        estadoEntrega: true,
        estadoEnvio: true,
        total: true,
        costoEnvio: true,
        puntosGanados: true,
      },
    });
    if (!pedido?.clienteTiendaId || pedido.puntosGanados > 0 || !pedidoEntregado(pedido)) return 0;
    if (!(await funcionesDeEmpresa(this.prisma, pedido.empresaId)).puntos) return 0;
    const puntos = puntosPorCompra(await this.reglas(pedido.empresaId), montoQueSumaPuntos(pedido));
    if (puntos <= 0) return 0;
    const clienteId = pedido.clienteTiendaId;
    return this.prisma.$transaction(async (tx) => {
      // La condición puntosGanados = 0 evita darlos dos veces si llegan dos avisos juntos.
      const r = await tx.pedidoTienda.updateMany({ where: { id: pedidoId, puntosGanados: 0 }, data: { puntosGanados: puntos } });
      if (!r.count) return 0;
      await tx.clienteTienda.update({ where: { id: clienteId }, data: { puntos: { increment: puntos } } });
      await this.registrar(tx, pedido.empresaId, clienteId, 'GANADOS', puntos, pedidoId, 'Compra entregada', usuarioId);
      return puntos;
    });
  }

  /** Igual que otorgarPorPedido, sin romper a quien lo llama (despacho, estado). */
  otorgarSinFallar(pedidoId: number, usuarioId?: number | null) {
    return this.otorgarPorPedido(pedidoId, usuarioId).catch((e) => {
      this.logger.warn(`No se pudieron dar los puntos del pedido ${pedidoId}: ${e?.message ?? e}`);
      return 0;
    });
  }

  private async registrar(
    tx: Db,
    empresaId: number,
    clienteTiendaId: number,
    tipo: TipoMovimiento,
    puntos: number,
    pedidoId: number | null,
    nota: string,
    usuarioId?: number | null,
  ): Promise<number> {
    const { puntos: saldo } = await tx.clienteTienda.findUniqueOrThrow({ where: { id: clienteTiendaId }, select: { puntos: true } });
    const m = await tx.movimientoPuntosTienda.create({
      data: { empresaId, clienteTiendaId, tipo, puntos, saldoDespues: saldo, pedidoId, nota, usuarioId: usuarioId ?? null },
      select: { id: true },
    });
    return m.id;
  }
}
