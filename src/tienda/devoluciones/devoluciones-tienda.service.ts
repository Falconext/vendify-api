import { BadRequestException, forwardRef, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomInt } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { S3Service } from '../../s3/s3.service';
import { WhatsAppService } from '../../whatsapp/whatsapp.service';
import { KardexService } from '../../kardex/kardex.service';
import { funcionesDeEmpresa } from '../funciones-tienda';
import { pedidoEntregado } from '../puntos/puntos-tienda';
import { GiftCardsTiendaService } from '../gift-cards/gift-cards-tienda.service';
import {
  armarItems,
  devolvibles,
  diasRestantes,
  generarCodigoDevolucion,
  itemsDe,
  MAX_FOTOS_DEVOLUCION,
  montoDe,
  MOTIVOS_DEVOLUCION,
  politicaDe,
  puedePasar,
  ultimos9,
  type EstadoDevolucion,
  type MotivoDevolucion,
  type PoliticaDevoluciones,
} from './devolucion-tienda';
import type {
  CambiarEstadoDevolucionDto,
  GuardarPoliticaDevolucionesDto,
  ListarDevolucionesDto,
  SolicitarDevolucionDto,
} from './dto/devolucion-tienda.dto';

const POR_PAGINA = 50;
const ESTADOS: EstadoDevolucion[] = ['SOLICITADA', 'APROBADA', 'RECHAZADA', 'RECIBIDA', 'RESUELTA'];

const SELECT_PEDIDO = {
  id: true,
  empresaId: true,
  codigoSeguimiento: true,
  estado: true,
  estadoEntrega: true,
  estadoEnvio: true,
  total: true,
  costoEnvio: true,
  clienteNombre: true,
  clienteTelefono: true,
  clienteTiendaId: true,
  sedeId: true,
  comprobanteId: true,
  creadoEn: true,
  actualizadoEn: true,
  items: {
    select: {
      id: true,
      productoId: true,
      cantidad: true,
      subtotal: true,
      descuentoPromocion: true,
      esCombo: true,
      producto: { select: { descripcion: true } },
    },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.PedidoTiendaSelect;
type PedidoParaDevolver = Prisma.PedidoTiendaGetPayload<{ select: typeof SELECT_PEDIDO }>;

const SELECT_PUBLICO_DEVOLUCION = {
  codigo: true,
  estado: true,
  tipo: true,
  motivo: true,
  items: true,
  respuesta: true,
  resolucion: true,
  montoResuelto: true,
  creadoEn: true,
} satisfies Prisma.DevolucionTiendaSelect;

/** Lo que el comprador ve de cada estado (WhatsApp y seguimiento). */
const TEXTO_ESTADO: Record<EstadoDevolucion, string> = {
  SOLICITADA: 'recibimos tu solicitud',
  APROBADA: 'aprobamos tu solicitud',
  RECHAZADA: 'no pudimos aprobar tu solicitud',
  RECIBIDA: 'recibimos el producto',
  RESUELTA: 'tu solicitud quedó resuelta',
};

/**
 * Devoluciones y cambios que pide el comprador de un pedido entregado
 * (tienda/devoluciones). Función del plan `tieneDevolucionesTienda`, más la
 * política de la tienda (activa, días, qué ofrece).
 */
@Injectable()
export class DevolucionesTiendaService {
  private readonly logger = new Logger(DevolucionesTiendaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly s3: S3Service,
    @Optional() private readonly whatsapp?: WhatsAppService,
    @Optional() @Inject(forwardRef(() => KardexService)) private readonly kardex?: KardexService,
  ) {}

  private giftCardsInstancia?: GiftCardsTiendaService;
  private get giftCards(): GiftCardsTiendaService {
    this.giftCardsInstancia ??= new GiftCardsTiendaService(this.prisma);
    return this.giftCardsInstancia;
  }

  async politica(empresaId: number): Promise<PoliticaDevoluciones> {
    return politicaDe((await this.prisma.configDevolucionesTienda.findUnique({ where: { empresaId } })) as never);
  }

  // ─── Comprador ───────────────────────────────────────────────────────────

  /**
   * ¿Se puede pedir una devolución de este pedido? Solo con el código de
   * seguimiento (lo mismo que ya muestra el seguimiento: productos y montos),
   * sin datos del cliente. Nunca lanza por la política: responde el motivo.
   */
  async opcionesPublicas(slug: string, codigo: string, ahora = new Date()) {
    const pedido = await this.pedidoPublico(slug, codigo);
    const [f, politica, previas] = await Promise.all([
      funcionesDeEmpresa(this.prisma, pedido.empresaId),
      this.politica(pedido.empresaId),
      this.prisma.devolucionTienda.findMany({ where: { pedidoId: pedido.id }, select: SELECT_PUBLICO_DEVOLUCION, orderBy: { id: 'desc' } }),
    ]);
    const solicitudes = previas.map((d) => ({ ...d, montoResuelto: d.montoResuelto == null ? null : Number(d.montoResuelto), items: itemsDe(d.items) }));
    const base = { solicitudes, politica: f.devoluciones && politica.activo ? this.politicaPublica(politica) : null };
    if (!f.devoluciones || !politica.activo) return { ...base, disponible: false, motivo: 'Esta tienda no recibe solicitudes por aquí.' };
    const eleg = await this.elegibilidad(pedido, politica, previas, ahora);
    return { ...base, ...eleg };
  }

  private politicaPublica(p: PoliticaDevoluciones) {
    return {
      diasParaPedir: p.diasParaPedir,
      permiteCambio: p.permiteCambio,
      permiteDevolucion: p.permiteReembolso || p.permiteSaldo,
      instrucciones: p.instrucciones,
      motivos: Object.entries(MOTIVOS_DEVOLUCION).map(([clave, texto]) => ({ clave, texto })),
    };
  }

  private async elegibilidad(pedido: PedidoParaDevolver, politica: PoliticaDevoluciones, previas: Array<{ estado: string; items: unknown }>, ahora: Date) {
    const items = devolvibles(
      { total: pedido.total, costoEnvio: pedido.costoEnvio, items: pedido.items.map((i) => ({ ...i, descripcion: i.producto?.descripcion ?? 'Producto' })) },
      previas,
    );
    if (!pedidoEntregado(pedido)) {
      return { disponible: false, motivo: 'Podrás pedir un cambio o devolución cuando recibas tu pedido.', items, diasRestantes: null };
    }
    const entregadoEn = await this.fechaEntrega(pedido);
    const quedan = diasRestantes(entregadoEn, politica.diasParaPedir, ahora);
    if (quedan < 0) {
      return { disponible: false, motivo: `El plazo para pedirla (${politica.diasParaPedir} días desde la entrega) ya pasó.`, items, diasRestantes: quedan };
    }
    if (!items.some((i) => i.disponible > 0)) {
      return { disponible: false, motivo: 'Ya pediste la devolución de todos los productos de este pedido.', items, diasRestantes: quedan };
    }
    return { disponible: true, motivo: null, items, diasRestantes: quedan };
  }

  /** Cuándo se entregó: el historial lo dice; si no, la última actualización del pedido. */
  private async fechaEntrega(pedido: { id: number; actualizadoEn: Date }): Promise<Date> {
    const h = await this.prisma.historialEstadoPedido.findFirst({
      where: { pedidoId: pedido.id, estadoNuevo: 'ENTREGADO' },
      orderBy: { creadoEn: 'desc' },
      select: { creadoEn: true },
    });
    return h?.creadoEn ?? pedido.actualizadoEn;
  }

  /**
   * Crea la solicitud. Prueba que es el comprador: la sesión de su cuenta o
   * el celular del pedido. Las fotos van en la misma petición (nadie sube
   * archivos sin un pedido entregado y su celular).
   */
  async solicitar(
    slug: string,
    codigo: string,
    dto: SolicitarDevolucionDto,
    fotos: Express.Multer.File[] = [],
    clienteTiendaId: number | null = null,
    ahora = new Date(),
  ) {
    const pedido = await this.pedidoPublico(slug, codigo);
    const esSuCuenta = clienteTiendaId != null && pedido.clienteTiendaId === clienteTiendaId;
    if (!esSuCuenta && (ultimos9(dto.celular).length !== 9 || ultimos9(dto.celular) !== ultimos9(pedido.clienteTelefono))) {
      throw new BadRequestException('El celular no coincide con el del pedido.');
    }
    const [f, politica, previas] = await Promise.all([
      funcionesDeEmpresa(this.prisma, pedido.empresaId),
      this.politica(pedido.empresaId),
      this.prisma.devolucionTienda.findMany({ where: { pedidoId: pedido.id }, select: { estado: true, items: true } }),
    ]);
    if (!f.devoluciones || !politica.activo) throw new BadRequestException('Esta tienda no recibe solicitudes por aquí.');
    if (dto.tipo === 'CAMBIO' && !politica.permiteCambio) throw new BadRequestException('Esta tienda no hace cambios.');
    if (dto.tipo === 'DEVOLUCION' && !politica.permiteReembolso && !politica.permiteSaldo) {
      throw new BadRequestException('Esta tienda solo hace cambios.');
    }
    const eleg = await this.elegibilidad(pedido, politica, previas, ahora);
    if (!eleg.disponible) throw new BadRequestException(eleg.motivo);
    const armado = armarItems(dto.items ?? [], eleg.items);
    if (!armado.ok) throw new BadRequestException(armado.motivo);
    if ((fotos?.length ?? 0) > MAX_FOTOS_DEVOLUCION) throw new BadRequestException(`Puedes adjuntar hasta ${MAX_FOTOS_DEVOLUCION} fotos.`);

    const codigoDv = generarCodigoDevolucion(randomInt);
    const urls: string[] = [];
    for (const [i, f2] of (fotos ?? []).entries()) {
      // Una foto que no sube no frena la solicitud: el negocio puede pedirla por WhatsApp.
      try {
        urls.push(await this.s3.uploadImage(f2.buffer, `devoluciones/${pedido.empresaId}/${codigoDv}-${i + 1}`, f2.mimetype, 1400));
      } catch (e) {
        this.logger.warn(`Foto ${i + 1} de la devolución ${codigoDv} no subió: ${(e as Error)?.message ?? e}`);
      }
    }
    const motivo = MOTIVOS_DEVOLUCION[dto.motivo as MotivoDevolucion] ? dto.motivo : 'OTRO';
    const creada = await this.prisma.devolucionTienda.create({
      data: {
        empresaId: pedido.empresaId,
        pedidoId: pedido.id,
        codigo: codigoDv,
        tipo: dto.tipo,
        motivo,
        comentario: dto.comentario?.trim() || null,
        fotos: urls,
        items: armado.items as unknown as Prisma.InputJsonValue,
        montoSugerido: montoDe(armado.items),
      },
      select: SELECT_PUBLICO_DEVOLUCION,
    });
    return { ...creada, items: itemsDe(creada.items), montoResuelto: null };
  }

  private async pedidoPublico(slug: string, codigo: string): Promise<PedidoParaDevolver> {
    const pedido = await this.prisma.pedidoTienda.findFirst({
      where: { codigoSeguimiento: String(codigo ?? '').trim().toUpperCase(), empresa: { slugTienda: slug } },
      select: SELECT_PEDIDO,
    });
    if (!pedido) throw new NotFoundException('No encontramos ese pedido.');
    return pedido;
  }

  // ─── Panel ───────────────────────────────────────────────────────────────

  async guardarPolitica(empresaId: number, dto: GuardarPoliticaDevolucionesDto) {
    const p = politicaDe({ ...(await this.politica(empresaId)), ...dto } as never);
    if (p.activo && !p.permiteCambio && !p.permiteReembolso && !p.permiteSaldo) {
      throw new BadRequestException('Elige al menos una opción: cambio, reembolso o saldo a favor.');
    }
    const data = { ...p };
    await this.prisma.configDevolucionesTienda.upsert({ where: { empresaId }, create: { empresaId, ...data }, update: data });
    return this.politica(empresaId);
  }

  async listar(empresaId: number, q: ListarDevolucionesDto = {}) {
    const busqueda = String(q.q ?? '').trim();
    const where: Prisma.DevolucionTiendaWhereInput = {
      empresaId,
      ...(q.estado && ESTADOS.includes(q.estado) ? { estado: q.estado } : {}),
      ...(busqueda
        ? {
            OR: [
              { codigo: { contains: busqueda.toUpperCase() } },
              { pedido: { codigoSeguimiento: { contains: busqueda.toUpperCase() } } },
              { pedido: { clienteNombre: { contains: busqueda, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const pagina = Math.max(1, Number(q.pagina) || 1);
    const [items, total, porEstado] = await Promise.all([
      this.prisma.devolucionTienda.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (pagina - 1) * POR_PAGINA,
        take: POR_PAGINA,
        include: { pedido: { select: { codigoSeguimiento: true, clienteNombre: true } } },
      }),
      this.prisma.devolucionTienda.count({ where }),
      this.prisma.devolucionTienda.groupBy({ by: ['estado'], where: { empresaId }, _count: { _all: true } }),
    ]);
    return {
      items: items.map((d) => this.paraPanel(d)),
      total,
      pagina,
      porPagina: POR_PAGINA,
      porEstado: Object.fromEntries(ESTADOS.map((e) => [e, porEstado.find((x) => x.estado === e)?._count._all ?? 0])),
    };
  }

  async detalle(empresaId: number, id: number) {
    const d = await this.prisma.devolucionTienda.findFirst({
      where: { id, empresaId },
      include: {
        pedido: {
          select: {
            id: true,
            codigoSeguimiento: true,
            clienteNombre: true,
            clienteTelefono: true,
            total: true,
            comprobanteId: true,
          },
        },
      },
    });
    if (!d) throw new NotFoundException('Solicitud no encontrada');
    const giftCard = d.giftCardId
      ? await this.prisma.giftCardTienda.findFirst({ where: { id: d.giftCardId, empresaId }, select: { id: true, codigo: true, saldo: true } })
      : null;
    // Para emitir la nota de crédito del reembolso desde Comprobantes.
    const comprobante = d.pedido.comprobanteId
      ? await this.prisma.comprobante.findFirst({
          where: { id: d.pedido.comprobanteId, empresaId },
          select: { id: true, serie: true, correlativo: true, tipoDoc: true },
        })
      : null;
    return { ...this.paraPanel(d), pedido: { ...d.pedido, total: Number(d.pedido.total), comprobante }, giftCard };
  }

  private paraPanel<T extends { montoSugerido: unknown; montoResuelto: unknown; items: unknown }>(d: T) {
    return {
      ...d,
      items: itemsDe(d.items),
      montoSugerido: Number(d.montoSugerido),
      montoResuelto: d.montoResuelto == null ? null : Number(d.montoResuelto),
    };
  }

  /**
   * Avanza la solicitud: aprobar o rechazar, marcar recibido (y reingresar el
   * stock) y resolver (reembolso registrado, saldo a favor como gift card o
   * cambio). Avisa al comprador por WhatsApp si la tienda lo tiene.
   */
  async cambiarEstado(empresaId: number, id: number, dto: CambiarEstadoDevolucionDto, usuarioId?: number, sedeUsuario?: number | null) {
    const d = await this.prisma.devolucionTienda.findFirst({
      where: { id, empresaId },
      include: { pedido: { select: { id: true, sedeId: true, clienteNombre: true, clienteTelefono: true, codigoSeguimiento: true } } },
    });
    if (!d) throw new NotFoundException('Solicitud no encontrada');
    const a = dto.estado;
    if (!puedePasar(d.estado as EstadoDevolucion, a)) {
      throw new BadRequestException(`No se puede pasar de ${d.estado.toLowerCase()} a ${a.toLowerCase()}.`);
    }
    if (a === 'RECHAZADA' && !dto.respuesta?.trim()) throw new BadRequestException('Escribe el motivo del rechazo: lo verá el cliente.');

    const data: Prisma.DevolucionTiendaUpdateInput = {
      estado: a,
      ...(dto.respuesta !== undefined ? { respuesta: dto.respuesta?.trim() || null } : {}),
      ...(dto.notaInterna !== undefined ? { notaInterna: dto.notaInterna?.trim() || null } : {}),
    };

    let giftCard: { id: number; codigo: string; textoEnvio?: string } | null = null;
    if (a === 'RESUELTA') {
      const resolucion = dto.resolucion ?? (d.tipo === 'CAMBIO' ? 'CAMBIO' : undefined);
      if (!resolucion) throw new BadRequestException('Elige cómo se resolvió: reembolso, saldo a favor o cambio.');
      const monto = Math.round(Number(dto.monto ?? d.montoSugerido) * 100) / 100;
      if (resolucion !== 'CAMBIO' && !(monto > 0)) throw new BadRequestException('Escribe el monto a devolver.');
      if (resolucion === 'SALDO_A_FAVOR') {
        if (!(await funcionesDeEmpresa(this.prisma, empresaId)).giftCards) {
          throw new BadRequestException('Tu plan no incluye gift cards: registra un reembolso o un cambio.');
        }
        const gc = await this.giftCards.crear(
          empresaId,
          {
            monto,
            destinatarioNombre: d.pedido.clienteNombre ?? undefined,
            destinatarioCelular: ultimos9(d.pedido.clienteTelefono) || undefined,
            mensaje: `Saldo a favor por tu devolución ${d.codigo}`,
            notaInterna: `Devolución ${d.codigo} · pedido ${d.pedido.codigoSeguimiento}`,
          } as never,
          usuarioId,
        );
        giftCard = { id: gc.id, codigo: gc.codigo, textoEnvio: (gc as { textoEnvio?: string }).textoEnvio };
        data.giftCardId = gc.id;
      }
      data.resolucion = resolucion;
      data.montoResuelto = resolucion === 'CAMBIO' ? null : monto;
    }

    // Reingresar el stock (una sola vez) al recibir el producto o al resolver.
    const reingresar = !!dto.reingresarStock && !d.stockReingresado && (a === 'RECIBIDA' || a === 'RESUELTA');
    if (reingresar) {
      await this.reingresarStock(empresaId, d, d.pedido.sedeId ?? sedeUsuario ?? null, usuarioId);
      data.stockReingresado = true;
    }

    const actualizada = await this.prisma.devolucionTienda.update({ where: { id }, data });
    void this.avisarAlCliente(empresaId, d.pedido, d.codigo, a, dto.respuesta, giftCard);
    return { ...(await this.detalle(empresaId, actualizada.id)), giftCardEmitida: giftCard };
  }

  private async reingresarStock(
    empresaId: number,
    d: { codigo: string; items: unknown; pedidoId: number },
    sedeId: number | null,
    usuarioId?: number,
  ) {
    if (!this.kardex) throw new BadRequestException('No se pudo reingresar el stock ahora. Inténtalo de nuevo.');
    const sede =
      sedeId ??
      (await this.prisma.sede.findFirst({ where: { empresaId, esPrincipal: true }, select: { id: true } }))?.id ??
      (await this.prisma.sede.findFirst({ where: { empresaId }, select: { id: true }, orderBy: { id: 'asc' } }))?.id;
    if (!sede) throw new BadRequestException('Tu empresa no tiene sede para reingresar el stock.');
    const combos = new Set(
      (await this.prisma.itemPedidoTienda.findMany({ where: { pedidoId: d.pedidoId, esCombo: true }, select: { id: true } })).map((i) => i.id),
    );
    for (const it of itemsDe(d.items)) {
      // Un combo agrupa varios productos: su stock se revisa a mano.
      if (combos.has(it.itemPedidoId) || !it.productoId) continue;
      await this.kardex.registrarMovimiento({
        productoId: it.productoId,
        empresaId,
        tipoMovimiento: 'INGRESO',
        concepto: `Devolución tienda ${d.codigo}`,
        cantidad: it.cantidad,
        usuarioId,
        sedeId: sede,
      });
    }
  }

  private async avisarAlCliente(
    empresaId: number,
    pedido: { clienteNombre: string | null; clienteTelefono: string | null; codigoSeguimiento: string },
    codigo: string,
    estado: EstadoDevolucion,
    respuesta: string | undefined,
    giftCard: { codigo: string } | null,
  ) {
    const tel = ultimos9(pedido.clienteTelefono);
    if (!this.whatsapp || tel.length !== 9) return;
    try {
      const empresa = await this.prisma.empresa.findUnique({ where: { id: empresaId }, select: { nombreComercial: true, razonSocial: true } });
      const tienda = empresa?.nombreComercial || empresa?.razonSocial || 'la tienda';
      const nombre = String(pedido.clienteNombre ?? '').split(/\s+/)[0] || '';
      const lineas = [
        `Hola${nombre ? ` ${nombre}` : ''}, ${TEXTO_ESTADO[estado]} (${codigo}, pedido ${pedido.codigoSeguimiento}).`,
        respuesta?.trim() ? respuesta.trim() : '',
        giftCard ? `Tu saldo a favor es la gift card ${giftCard.codigo}: úsala al pagar en nuestra tienda.` : '',
        `— ${tienda}`,
      ].filter(Boolean);
      await this.whatsapp.enviarTexto(tel, lineas.join('\n'));
    } catch (e) {
      this.logger.warn(`Aviso de devolución ${codigo} no enviado: ${(e as Error)?.message ?? e}`);
    }
  }
}
