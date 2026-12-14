import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../prisma/prisma.service';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import {
  ESTADOS_RESERVA_ACTIVA,
  disponibleParaVenta,
  esProductoServicio,
} from '../common/utils/stock-disponible-sede';
import { num } from '../common/utils/stock';
import {
  usuarioIdParaListado,
  ventasDelUsuario,
  type UsuarioConAlcance,
} from '../common/utils/alcance-lectura';
import { ESTADOS_EN_CAMINO, agruparEnCamino } from '../compras/stock-en-camino';
import {
  avisoPreventaLista,
  estadoDeLinea,
  factorDeLinea,
  pendienteDeLinea,
  referenciaDePedido,
  repartirAsignaciones,
  type AsignacionDeLinea,
  type EstadoLineaPreventa,
} from './preventa-asignacion';
import { PEDIDO_PREVENTA_ABIERTO, lineaPreventaAbierta } from './preventa-abierta';
import { empresaConPreventa, leerInterruptorPreventa } from './preventa-stock';

export interface ParProductoSede {
  productoId: number;
  sedeId: number;
}

export interface LineaPreventa {
  detalleId: number;
  comprobanteId: number;
  referencia: string;
  fecha: string;
  cliente: string;
  vendedor: string;
  productoId: number;
  codigo: string;
  descripcion: string;
  cantidad: number;
  asignada: number;
  pendiente: number;
  estado: EstadoLineaPreventa;
  pedidoListo: boolean;
}

const esPostgres = () => /^postgres(ql)?:/i.test(String(process.env.DATABASE_URL ?? ''));

/** Tope de líneas abiertas que se cargan para el listado (se pagina en memoria). */
const TOPE_LINEAS = 5000;

const r3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

/**
 * Preventas en notas de pedido (Empresa.preventaEnPedidos).
 *
 * Servicio delgado: la cuenta vive en `preventa-asignacion.ts` y la regla de
 * "línea abierta" en `preventa-abierta.ts`. Acá están el recálculo con candado,
 * los avisos y los listados.
 *
 * Los métodos `tras…` son los que llaman las ventas y el kardex DESPUÉS de
 * confirmar su operación. Nunca lanzan: un fallo de preventas no puede romper
 * una venta ni un ingreso de mercadería. Y si la empresa no usa preventas
 * salen de inmediato, sin consultar nada más.
 */
@Injectable()
export class PreventasService {
  private readonly logger = new Logger(PreventasService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** ¿La empresa usa preventas? (memoria de un minuto). */
  activa(empresaId: number): Promise<boolean> {
    return empresaConPreventa(this.prisma as any, empresaId);
  }

  // ───────────────────────────── Recálculo ─────────────────────────────

  /**
   * Recalcula la asignación de UN producto en UNA sede.
   *
   * Dentro de una transacción con candado de Postgres por producto+sede: dos
   * recálculos simultáneos del mismo producto se ponen en fila, y el segundo
   * vuelve a leer la cola y el stock ya confirmados. Como la cuenta es
   * determinista (no incremental), el resultado final no depende de quién
   * llegó primero y ninguna unidad queda asignada dos veces.
   */
  async recalcularAsignaciones(
    empresaId: number,
    productoId: number,
    sedeId: number,
  ): Promise<{ lineas: number; cambios: number; pedidosListos: number[] }> {
    const vacio = { lineas: 0, cambios: 0, pedidosListos: [] as number[] };
    if (!(productoId > 0) || !(sedeId > 0)) return vacio;

    const resultado = await this.prisma.$transaction(
      async (tx) => {
        if (esPostgres()) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`preventa:${productoId}:${sedeId}`}))`;
        }
        const base = lineaPreventaAbierta(empresaId);
        const cola = await tx.detalleComprobante.findMany({
          where: {
            ...base,
            productoId,
            comprobante: { ...base.comprobante, sedeId },
          },
          select: {
            id: true,
            comprobanteId: true,
            cantidad: true,
            cantidadAsignada: true,
            unidadesPorPaquete: true,
            comprobante: { select: { fechaEmision: true } },
          },
        });
        if (cola.length === 0) return { asignaciones: [] as AsignacionDeLinea[] };

        const [producto, fila, reservas] = await Promise.all([
          tx.producto.findFirst({
            where: { id: productoId, empresaId },
            select: { stock: true, porcentajeProvision: true },
          }),
          tx.productoStock.findUnique({
            where: { productoId_sedeId: { productoId, sedeId } },
            select: { stock: true },
          }),
          tx.reserva.aggregate({
            _sum: { cantidad: true },
            where: {
              empresaId,
              sedeId,
              productoId,
              estado: { in: ESTADOS_RESERVA_ACTIVA },
            },
          }),
        ]);
        // Misma base que valida la venta (ComprobanteService.
        // validarStockDisponibleParaVenta): si acá se apartara contra otro
        // número, un pedido "completo" podría no dejarse convertir.
        const disponible = disponibleParaVenta({
          stockBase: num(fila?.stock ?? producto?.stock),
          reservado: num(reservas._sum.cantidad),
          porcentajeProvision: producto?.porcentajeProvision,
        });
        const asignaciones = repartirAsignaciones(
          cola.map((l) => ({
            detalleId: l.id,
            comprobanteId: l.comprobanteId,
            fechaEmision: l.comprobante?.fechaEmision,
            cantidad: l.cantidad,
            asignada: l.cantidadAsignada,
            unidadesPorPaquete: l.unidadesPorPaquete,
          })),
          disponible,
        );
        for (const a of asignaciones) {
          if (!a.cambia) continue;
          await tx.detalleComprobante.update({
            where: { id: a.detalleId },
            data: { cantidadAsignada: a.asignada },
          });
        }
        return { asignaciones };
      },
      { maxWait: 10_000, timeout: 30_000 },
    );

    const asignaciones = resultado.asignaciones;
    return {
      lineas: asignaciones.length,
      cambios: asignaciones.filter((a) => a.cambia).length,
      pedidosListos: [
        ...new Set(asignaciones.filter((a) => a.recienCompleta).map((a) => a.comprobanteId)),
      ],
    };
  }

  /**
   * Recalcula varios pares producto+sede y avisa los pedidos que quedaron
   * completos. Nunca lanza.
   */
  async recalcularPares(empresaId: number, pares: ParProductoSede[]): Promise<number> {
    const vistos = new Set<string>();
    const candidatos = new Set<number>();
    let cambios = 0;
    for (const par of pares ?? []) {
      const productoId = Number(par?.productoId);
      const sedeId = Number(par?.sedeId);
      const clave = `${productoId}:${sedeId}`;
      if (!(productoId > 0) || !(sedeId > 0) || vistos.has(clave)) continue;
      vistos.add(clave);
      try {
        const r = await this.recalcularAsignaciones(empresaId, productoId, sedeId);
        cambios += r.cambios;
        r.pedidosListos.forEach((id) => candidatos.add(id));
      } catch (e) {
        this.logger.warn(
          `No se pudo recalcular la preventa del producto ${productoId} en la sede ${sedeId}: ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
      }
    }
    if (candidatos.size) await this.avisarPedidosListos(empresaId, [...candidatos]);
    return cambios;
  }

  /**
   * Tras un movimiento de stock ya confirmado (ingreso de compra, ajuste,
   * venta, devolución). Lo llama el kardex. Empresa sin preventas: sale con la
   * lectura en memoria. Producto sin líneas de preventa: una consulta por
   * índice y sale.
   */
  async trasMovimientoDeStock(
    empresaId: number,
    productoIds: number[],
    sedeIds: number[],
  ): Promise<void> {
    try {
      if (!(await this.activa(empresaId))) return;
      const ids = [...new Set((productoIds ?? []).map(Number).filter((id) => id > 0))];
      const sedes = [...new Set((sedeIds ?? []).map(Number).filter((id) => id > 0))];
      if (!ids.length || !sedes.length) return;
      const conPreventa = await this.prisma.detalleComprobante.findMany({
        where: { esPreventa: true, productoId: { in: ids } },
        select: { productoId: true },
        distinct: ['productoId'],
      });
      const pares: ParProductoSede[] = [];
      for (const l of conPreventa) {
        for (const sedeId of sedes) pares.push({ productoId: Number(l.productoId), sedeId });
      }
      if (pares.length) await this.recalcularPares(empresaId, pares);
    } catch (e) {
      this.logger.warn(
        `Preventas: fallo tras un movimiento de stock (empresa ${empresaId}): ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }

  /**
   * Igual que `trasMovimientoDeStock`, pero para movimientos hechos DENTRO de
   * una transacción ajena (traslado de una guía de remisión): desde ahí no se
   * sabe cuándo confirma, así que se recalcula un momento después y otra vez
   * más tarde. Recalcular de más no daña: la cuenta es determinista.
   */
  programarTrasTransaccion(empresaId: number, productoIds: number[], sedeIds: number[]): void {
    void this.activa(empresaId)
      .then((activa) => {
        if (!activa) return;
        for (const espera of [1_500, 12_000]) {
          const t = setTimeout(() => {
            void this.trasMovimientoDeStock(empresaId, productoIds, sedeIds);
          }, espera);
          t.unref?.();
        }
      })
      .catch(() => undefined);
  }

  /**
   * Tras crear, editar, anular o convertir un pedido: recalcula los productos
   * de sus líneas de preventa. `extra` son pares que ya no están en el pedido
   * (líneas que la edición quitó). Nunca lanza.
   */
  async trasCambioDePedidos(
    empresaId: number,
    comprobanteIds: Array<number | null | undefined>,
    extra: ParProductoSede[] = [],
  ): Promise<void> {
    try {
      if (!(await this.activa(empresaId))) return;
      const pares = [...extra, ...(await this.paresDePedidos(empresaId, comprobanteIds))];
      if (pares.length) await this.recalcularPares(empresaId, pares);
    } catch (e) {
      this.logger.warn(
        `Preventas: fallo tras un cambio de pedido (empresa ${empresaId}): ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }

  /** Producto+sede de las líneas de preventa de esos pedidos. */
  async paresDePedidos(
    empresaId: number,
    comprobanteIds: Array<number | null | undefined>,
  ): Promise<ParProductoSede[]> {
    const ids = [...new Set((comprobanteIds ?? []).map(Number).filter((id) => id > 0))];
    if (!ids.length) return [];
    const lineas = await this.prisma.detalleComprobante.findMany({
      where: {
        esPreventa: true,
        comprobanteId: { in: ids },
        productoId: { not: null },
        comprobante: { empresaId },
      },
      select: { productoId: true, comprobante: { select: { sedeId: true } } },
    });
    return lineas
      .filter((l) => l.comprobante?.sedeId != null)
      .map((l) => ({ productoId: Number(l.productoId), sedeId: Number(l.comprobante.sedeId) }));
  }

  /**
   * Herramienta de soporte (`POST /preventas/recalcular`): recalcula todo lo
   * abierto de la empresa, o un solo producto. También cubre lo que mueve stock
   * sin pasar por el kardex (cargas masivas, edición directa del stock).
   */
  async recalcularTodo(empresaId: number, productoId?: number) {
    if (!(await leerInterruptorPreventa(this.prisma as any, empresaId))) {
      return { productos: 0, cambios: 0 };
    }
    const base = lineaPreventaAbierta(empresaId);
    const lineas = await this.prisma.detalleComprobante.findMany({
      where: {
        ...base,
        productoId: productoId && productoId > 0 ? productoId : { not: null },
      },
      select: { productoId: true, comprobante: { select: { sedeId: true } } },
    });
    const pares = new Map<string, ParProductoSede>();
    for (const l of lineas) {
      const sedeId = Number(l.comprobante?.sedeId);
      if (!(sedeId > 0) || l.productoId == null) continue;
      pares.set(`${l.productoId}:${sedeId}`, { productoId: Number(l.productoId), sedeId });
    }
    const cambios = await this.recalcularPares(empresaId, [...pares.values()]);
    return { productos: pares.size, cambios };
  }

  // ───────────────────────────── Avisos ─────────────────────────────

  /**
   * "Pedido NP… listo: llegó la mercadería", al asesor del pedido y a los
   * administradores. Solo cuando TODAS sus líneas de preventa están completas
   * y solo la primera vez (se busca el aviso anterior del mismo pedido). Sin
   * WhatsApp al cliente.
   */
  private async avisarPedidosListos(empresaId: number, comprobanteIds: number[]) {
    try {
      const notificaciones = this.moduleRef?.get(NotificacionesService, { strict: false });
      if (!notificaciones) return;
      const pedidos = await this.prisma.comprobante.findMany({
        where: { id: { in: comprobanteIds }, empresaId, ...PEDIDO_PREVENTA_ABIERTO },
        select: {
          id: true,
          serie: true,
          correlativo: true,
          usuarioId: true,
          vendedorCampoId: true,
          cliente: { select: { nombre: true } },
          detalles: {
            where: { esPreventa: true },
            select: { cantidad: true, cantidadAsignada: true },
          },
        },
      });
      for (const p of pedidos) {
        const completo =
          p.detalles.length > 0 &&
          p.detalles.every((d) => estadoDeLinea(d.cantidad, d.cantidadAsignada) === 'LISTA');
        if (!completo) continue;
        const yaAvisado = await this.prisma.notificacion.findFirst({
          where: {
            empresaId,
            AND: [
              { metaData: { path: ['tipo'], equals: 'PREVENTA_LISTA' } },
              { metaData: { path: ['comprobanteId'], equals: p.id } },
            ],
          },
          select: { id: true },
        });
        if (yaAvisado) continue;
        const aviso = avisoPreventaLista({
          comprobanteId: p.id,
          referencia: referenciaDePedido(p),
          cliente: p.cliente?.nombre,
        });
        await notificaciones.notificarAdminsEmpresa({ empresaId, tipo: 'INFO', ...aviso });
        // El asesor dueño del pedido, si no es uno de los administradores que
        // ya lo recibieron.
        const asesorId = p.vendedorCampoId ?? p.usuarioId;
        if (asesorId) {
          const asesor = await this.prisma.usuario.findFirst({
            where: { id: asesorId, empresaId, estado: 'ACTIVO' },
            select: { id: true, rol: true },
          });
          if (asesor && asesor.rol !== 'ADMIN_EMPRESA') {
            await notificaciones.crearNotificacion({
              usuarioId: asesor.id,
              empresaId,
              tipo: 'INFO',
              titulo: aviso.titulo,
              mensaje: aviso.mensaje,
              metaData: aviso.metaData as any,
            });
          }
        }
      }
    } catch (e) {
      this.logger.warn(
        `No se pudo avisar los pedidos de preventa listos: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  // ───────────────────────────── Listados ─────────────────────────────

  /** Líneas de preventa abiertas que ve el usuario, en su sede. */
  private async lineasAbiertas(user: UsuarioConAlcance & { empresaId: number }) {
    const base = lineaPreventaAbierta(user.empresaId);
    const sedeId = Number(user.sedeId) > 0 ? Number(user.sedeId) : undefined;
    // Mismo alcance que el listado de comprobantes: quien no ve las ventas de
    // todos queda en las suyas (las que emitió o están a su nombre).
    const propio = usuarioIdParaListado(user);
    return this.prisma.detalleComprobante.findMany({
      where: {
        ...base,
        productoId: { not: null },
        comprobante: {
          ...base.comprobante,
          ...(sedeId ? { sedeId } : {}),
          ...ventasDelUsuario(propio),
        },
      },
      take: TOPE_LINEAS,
      orderBy: [{ comprobante: { fechaEmision: 'asc' } }, { comprobanteId: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        comprobanteId: true,
        productoId: true,
        descripcion: true,
        cantidad: true,
        cantidadAsignada: true,
        unidadesPorPaquete: true,
        producto: { select: { codigo: true, descripcion: true } },
        comprobante: {
          select: {
            serie: true,
            correlativo: true,
            fechaEmision: true,
            sedeId: true,
            vendedorCampoNombre: true,
            cliente: { select: { nombre: true } },
            usuario: { select: { nombre: true } },
          },
        },
      },
    });
  }

  async listar(
    user: UsuarioConAlcance & { empresaId: number },
    filtros: {
      estado?: string;
      productoId?: number;
      buscar?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const page = Math.max(1, Math.floor(Number(filtros.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.floor(Number(filtros.limit) || 20)));
    const resumenVacio = {
      pedidos: 0,
      unidadesComprometidas: 0,
      unidadesAsignadas: 0,
      unidadesPendientes: 0,
    };
    if (!(await this.activa(user.empresaId))) {
      return { data: [] as LineaPreventa[], total: 0, page, totalPages: 0, resumen: resumenVacio };
    }
    const crudas = await this.lineasAbiertas(user);

    // Un pedido está listo cuando TODAS sus líneas de preventa lo están.
    const incompletos = new Set<number>();
    for (const l of crudas) {
      if (estadoDeLinea(l.cantidad, l.cantidadAsignada) !== 'LISTA') incompletos.add(l.comprobanteId);
    }
    const lineas: LineaPreventa[] = crudas.map((l) => ({
      detalleId: l.id,
      comprobanteId: l.comprobanteId,
      referencia: referenciaDePedido(l.comprobante),
      fecha: l.comprobante.fechaEmision.toISOString(),
      cliente: l.comprobante.cliente?.nombre ?? '—',
      vendedor: l.comprobante.vendedorCampoNombre ?? l.comprobante.usuario?.nombre ?? '—',
      productoId: Number(l.productoId),
      codigo: l.producto?.codigo ?? '',
      descripcion: l.producto?.descripcion ?? l.descripcion,
      cantidad: num(l.cantidad),
      asignada: Math.min(num(l.cantidad), Math.max(0, num(l.cantidadAsignada))),
      pendiente: pendienteDeLinea(l.cantidad, l.cantidadAsignada),
      estado: estadoDeLinea(l.cantidad, l.cantidadAsignada),
      pedidoListo: !incompletos.has(l.comprobanteId),
    }));

    const resumen = {
      pedidos: new Set(lineas.map((l) => l.comprobanteId)).size,
      unidadesComprometidas: r3(lineas.reduce((a, l) => a + l.cantidad, 0)),
      unidadesAsignadas: r3(lineas.reduce((a, l) => a + l.asignada, 0)),
      unidadesPendientes: r3(lineas.reduce((a, l) => a + l.pendiente, 0)),
    };

    const estado = String(filtros.estado ?? 'TODAS').toUpperCase();
    const productoId = Number(filtros.productoId) > 0 ? Number(filtros.productoId) : null;
    const buscar = String(filtros.buscar ?? '').trim().toLowerCase();
    const filtradas = lineas.filter((l) => {
      if (estado === 'PENDIENTE' && l.estado === 'LISTA') return false;
      if (estado === 'LISTA' && l.estado !== 'LISTA') return false;
      if (productoId && l.productoId !== productoId) return false;
      if (!buscar) return true;
      return [l.referencia, l.cliente, l.vendedor, l.codigo, l.descripcion]
        .join(' ')
        .toLowerCase()
        .includes(buscar);
    });
    const total = filtradas.length;
    return {
      data: filtradas.slice((page - 1) * limit, page * limit),
      total,
      page,
      totalPages: Math.ceil(total / limit),
      resumen,
    };
  }

  /** Por producto: stock, comprometido, asignado, pendiente y lo que viene en camino. */
  async porProducto(user: UsuarioConAlcance & { empresaId: number }) {
    if (!(await this.activa(user.empresaId))) return [];
    const crudas = await this.lineasAbiertas(user);
    if (!crudas.length) return [];
    const sedeId = Number(user.sedeId) > 0 ? Number(user.sedeId) : undefined;
    const porProducto = new Map<
      number,
      { productoId: number; codigo: string; descripcion: string; comprometido: number; asignado: number }
    >();
    for (const l of crudas) {
      const productoId = Number(l.productoId);
      const factor = factorDeLinea(l.unidadesPorPaquete);
      const fila = porProducto.get(productoId) ?? {
        productoId,
        codigo: l.producto?.codigo ?? '',
        descripcion: l.producto?.descripcion ?? l.descripcion,
        comprometido: 0,
        asignado: 0,
      };
      fila.comprometido += num(l.cantidad) * factor;
      fila.asignado += Math.min(num(l.cantidad), Math.max(0, num(l.cantidadAsignada))) * factor;
      porProducto.set(productoId, fila);
    }
    const ids = [...porProducto.keys()];
    const [productos, filas, pedidos] = await Promise.all([
      this.prisma.producto.findMany({
        where: { id: { in: ids }, empresaId: user.empresaId },
        select: { id: true, stock: true, atributosTecnicos: true },
      }),
      sedeId
        ? this.prisma.productoStock.findMany({
            where: { productoId: { in: ids }, sedeId },
            select: { productoId: true, stock: true },
          })
        : Promise.resolve([] as { productoId: number; stock: unknown }[]),
      // Mismas reglas del "en camino" del inventario (compras/stock-en-camino).
      this.prisma.detalleOrdenCompra.findMany({
        where: {
          productoId: { in: ids },
          ordenCompra: {
            empresaId: user.empresaId,
            estado: { in: ESTADOS_EN_CAMINO as any },
            ...(sedeId ? { OR: [{ sedeId }, { sedeId: null }] } : {}),
          },
        },
        select: { productoId: true, cantidad: true, cantidadRecibida: true },
      }),
    ]);
    const stockGlobal = new Map(productos.map((p) => [p.id, p] as const));
    const stockSede = new Map(filas.map((f) => [f.productoId, num(f.stock)] as const));
    const enCamino = agruparEnCamino(
      pedidos.map((d: any) => ({
        productoId: d.productoId,
        cantidad: Number(d.cantidad) - Number(d.cantidadRecibida ?? 0),
      })),
    );
    return [...porProducto.values()]
      .map((f) => {
        const producto = stockGlobal.get(f.productoId);
        const stock = esProductoServicio(producto?.atributosTecnicos)
          ? 0
          : (stockSede.get(f.productoId) ?? num(producto?.stock));
        return {
          productoId: f.productoId,
          codigo: f.codigo,
          descripcion: f.descripcion,
          stock: r3(stock),
          comprometido: r3(f.comprometido),
          asignado: r3(f.asignado),
          pendiente: r3(Math.max(0, f.comprometido - f.asignado)),
          enCamino: enCamino.get(f.productoId)?.cantidad ?? 0,
        };
      })
      .sort((a, b) => b.pendiente - a.pendiente || a.descripcion.localeCompare(b.descripcion));
  }
}
