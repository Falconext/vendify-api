import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { randomInt } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { WhatsAppService } from '../../whatsapp/whatsapp.service';
import { NotificacionesService } from '../../notificaciones/notificaciones.service';
import { funcionesDeEmpresa } from '../funciones-tienda';
import { urlTienda } from '../retencion/tienda-de-slug';
import {
  configVentaDe,
  motivoMontoVenta,
  type ConfigVentaGiftCards,
  codigosGiftCardDelPedido,
  fechaVenceGiftCard,
  formatearCodigoGiftCard,
  generarCodigoGiftCard,
  giftCardsDelPedido,
  mascaraGiftCard,
  MAX_GIFT_CARDS_POR_PEDIDO,
  MENSAJE_GIFT_CARD_NO_VALIDA,
  MONTO_MAXIMO_GIFT_CARD,
  motivoCodigoManual,
  motivoNoUsable,
  normalizarCodigoGiftCard,
  textoParaEnviar,
  type AplicacionGiftCard,
  type GiftCardParaEvaluar,
} from './gift-card-tienda';
import type {
  ActualizarGiftCardDto,
  AjustarSaldoGiftCardDto,
  CrearGiftCardDto,
  ListarGiftCardsQueryDto,
} from './dto/gift-card-tienda.dto';

/** Cliente de Prisma o la transacción en curso. */
type Db = Pick<PrismaService, 'giftCardTienda' | 'movimientoGiftCard'>;

/** Error de gift card al confirmar el pedido: el checkout lo reconoce por `error`. */
export class GiftCardNoValidaException extends BadRequestException {
  constructor(mensaje: string) {
    super(mensaje);
    // El filtro global responde `error: exception.name`; el checkout lo usa
    // para mostrar el motivo junto al campo (como CuponNoValido).
    this.name = 'GiftCardNoValida';
  }
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const POR_PAGINA = 50;

const SELECT_LISTA = {
  id: true,
  codigo: true,
  montoInicial: true,
  saldo: true,
  fechaVence: true,
  activo: true,
  destinatarioNombre: true,
  destinatarioCelular: true,
  destinatarioEmail: true,
  mensaje: true,
  notaInterna: true,
  pendientePago: true,
  origen: true,
  compradorNombre: true,
  compradorCelular: true,
  medioPagoCompra: true,
  creadoEn: true,
} satisfies Prisma.GiftCardTiendaSelect;

/**
 * Gift cards de la tienda (panel → Tienda Virtual → Gift cards) y su canje en
 * el checkout. El saldo solo cambia por aquí, siempre con su movimiento: la
 * suma de los movimientos de una tarjeta es su saldo.
 */
@Injectable()
export class GiftCardsTiendaService {
  private readonly logger = new Logger(GiftCardsTiendaService.name);

  // WhatsApp y notificaciones solo existen en la instancia del módulo (la del
  // panel y la compra pública); la perezosa de TiendaService no los necesita.
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly whatsapp?: WhatsAppService,
    @Optional() private readonly notificaciones?: NotificacionesService,
  ) {}

  // ── Panel ────────────────────────────────────────────────────────────────

  async listar(empresaId: number, q: ListarGiftCardsQueryDto = {}) {
    const ahora = new Date();
    const texto = normalizarCodigoGiftCard(q.q);
    const nombre = String(q.q ?? '').trim();
    const where: Prisma.GiftCardTiendaWhereInput = {
      empresaId,
      ...(nombre
        ? {
            OR: [
              ...(texto ? [{ codigo: { contains: texto } }] : []),
              { destinatarioNombre: { contains: nombre, mode: 'insensitive' as const } },
              { destinatarioCelular: { contains: nombre.replace(/\D/g, '') || nombre } },
            ],
          }
        : {}),
      ...(q.estado === 'CON_SALDO'
        ? { activo: true, pendientePago: false, saldo: { gt: 0 }, OR: [{ fechaVence: null }, { fechaVence: { gte: ahora } }] }
        : q.estado === 'POR_PAGAR'
          ? { pendientePago: true, activo: true }
        : q.estado === 'AGOTADAS'
          ? { saldo: { lte: 0 } }
          : q.estado === 'VENCIDAS'
            ? { fechaVence: { lt: ahora } }
            : q.estado === 'DESACTIVADAS'
              ? { activo: false }
              : {}),
    };
    // Con búsqueda por texto y estado CON_SALDO se juntan dos OR: el de
    // estado va dentro de un AND para no pisar al de la búsqueda.
    if (nombre && q.estado === 'CON_SALDO') {
      delete (where as any).OR;
      where.AND = [
        {
          OR: [
            ...(texto ? [{ codigo: { contains: texto } }] : []),
            { destinatarioNombre: { contains: nombre, mode: 'insensitive' as const } },
          ],
        },
        { OR: [{ fechaVence: null }, { fechaVence: { gte: ahora } }] },
      ];
    }
    const pagina = Math.max(1, Number(q.pagina) || 1);
    const [items, total, resumen] = await Promise.all([
      this.prisma.giftCardTienda.findMany({
        where,
        select: SELECT_LISTA,
        orderBy: { creadoEn: 'desc' },
        skip: (pagina - 1) * POR_PAGINA,
        take: POR_PAGINA,
      }),
      this.prisma.giftCardTienda.count({ where }),
      this.resumen(empresaId, ahora),
    ]);
    return {
      items: items.map((c) => this.paraPanel(c, ahora)),
      total,
      pagina,
      porPagina: POR_PAGINA,
      resumen,
    };
  }

  /** Lo emitido y lo que falta canjear: ese saldo es plata que el negocio debe en productos. */
  private async resumen(empresaId: number, ahora: Date) {
    // Las compradas en la tienda sin pago confirmado no cuentan como emitidas.
    const [emitido, pendiente, porPagar] = await Promise.all([
      this.prisma.giftCardTienda.aggregate({
        where: { empresaId, pendientePago: false },
        _sum: { montoInicial: true },
        _count: true,
      }),
      this.prisma.giftCardTienda.aggregate({
        where: { empresaId, activo: true, pendientePago: false, saldo: { gt: 0 }, OR: [{ fechaVence: null }, { fechaVence: { gte: ahora } }] },
        _sum: { saldo: true },
        _count: true,
      }),
      this.prisma.giftCardTienda.count({ where: { empresaId, activo: true, pendientePago: true } }),
    ]);
    return {
      emitidas: emitido._count,
      montoEmitido: r2(Number(emitido._sum.montoInicial ?? 0)),
      conSaldo: pendiente._count,
      saldoPendiente: r2(Number(pendiente._sum.saldo ?? 0)),
      porPagar,
    };
  }

  async detalle(empresaId: number, id: number) {
    const card = await this.prisma.giftCardTienda.findFirst({
      where: { id, empresaId },
      select: {
        ...SELECT_LISTA,
        empresa: { select: { nombreComercial: true, razonSocial: true, slugTienda: true } },
        movimientos: { orderBy: { id: 'desc' }, take: 200 },
      },
    });
    if (!card) throw new NotFoundException('Gift card no encontrada');
    const pedidoIds = [...new Set(card.movimientos.map((m) => m.pedidoId).filter((x): x is number => x != null))];
    const pedidos = pedidoIds.length
      ? await this.prisma.pedidoTienda.findMany({
          where: { id: { in: pedidoIds }, empresaId },
          select: { id: true, codigoSeguimiento: true, estado: true },
        })
      : [];
    const porId = new Map(pedidos.map((p) => [p.id, p]));
    const ahora = new Date();
    const { empresa, movimientos, ...resto } = card;
    return {
      ...this.paraPanel(resto, ahora),
      textoEnvio: textoParaEnviar({
        tienda: empresa.nombreComercial || empresa.razonSocial || 'nuestra tienda',
        codigo: card.codigo,
        saldo: Number(card.saldo),
        fechaVence: card.fechaVence,
        destinatario: card.destinatarioNombre,
        mensaje: card.mensaje,
        urlTienda: urlDeTienda(empresa),
      }),
      movimientos: movimientos.map((m) => ({
        id: m.id,
        tipo: m.tipo,
        monto: Number(m.monto),
        saldoDespues: Number(m.saldoDespues),
        nota: m.nota,
        creadoEn: m.creadoEn,
        pedido: m.pedidoId != null ? (porId.get(m.pedidoId) ?? { id: m.pedidoId }) : null,
      })),
    };
  }

  async crear(empresaId: number, dto: CrearGiftCardDto, usuarioId?: number) {
    const monto = r2(Number(dto.monto));
    if (!(monto > 0) || monto > MONTO_MAXIMO_GIFT_CARD) {
      throw new BadRequestException(`El monto debe estar entre S/ 1 y S/ ${MONTO_MAXIMO_GIFT_CARD}.`);
    }
    const fechaVence = fechaVenceGiftCard(dto.fechaVence);
    if (fechaVence && fechaVence.getTime() < Date.now()) {
      throw new BadRequestException('La fecha de vencimiento ya pasó.');
    }
    const manual = normalizarCodigoGiftCard(dto.codigo);
    if (manual) {
      const motivo = motivoCodigoManual(manual);
      if (motivo) throw new BadRequestException(motivo);
    }
    const datos = {
      empresaId,
      montoInicial: monto,
      saldo: monto,
      fechaVence,
      destinatarioNombre: dto.destinatarioNombre?.trim() || null,
      destinatarioCelular: dto.destinatarioCelular?.replace(/\D/g, '') || null,
      destinatarioEmail: dto.destinatarioEmail?.trim().toLowerCase() || null,
      mensaje: dto.mensaje?.trim() || null,
      notaInterna: dto.notaInterna?.trim() || null,
      creadoPorId: usuarioId ?? null,
    };
    // Un código generado que choque con otro de la empresa (casi imposible)
    // se vuelve a generar; uno escrito a mano que ya exista se rechaza.
    for (let intento = 0; intento < 5; intento++) {
      const codigo = manual || generarCodigoGiftCard(randomInt);
      try {
        const card = await this.prisma.giftCardTienda.create({
          data: {
            ...datos,
            codigo,
            movimientos: {
              create: { tipo: 'EMISION', monto, saldoDespues: monto, usuarioId: usuarioId ?? null, nota: datos.notaInterna },
            },
          },
          select: { id: true },
        });
        const detalle = await this.detalle(empresaId, card.id);
        // Con correo del destinatario, le llega solo (fase 2 de gift cards).
        if (datos.destinatarioEmail) void this.enviarCorreo(empresaId, card.id);
        return detalle;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          if (manual) throw new BadRequestException('Ya existe una gift card con ese código.');
          continue;
        }
        throw e;
      }
    }
    throw new BadRequestException('No se pudo generar un código único. Intenta de nuevo.');
  }

  async actualizar(empresaId: number, id: number, dto: ActualizarGiftCardDto) {
    await this.existe(empresaId, id);
    const data: Prisma.GiftCardTiendaUpdateInput = {};
    if (dto.activo !== undefined) data.activo = dto.activo;
    if (dto.fechaVence !== undefined) data.fechaVence = fechaVenceGiftCard(dto.fechaVence);
    if (dto.destinatarioNombre !== undefined) data.destinatarioNombre = dto.destinatarioNombre?.trim() || null;
    if (dto.destinatarioCelular !== undefined) data.destinatarioCelular = dto.destinatarioCelular?.replace(/\D/g, '') || null;
    if (dto.destinatarioEmail !== undefined) data.destinatarioEmail = dto.destinatarioEmail?.trim().toLowerCase() || null;
    if (dto.mensaje !== undefined) data.mensaje = dto.mensaje?.trim() || null;
    if (dto.notaInterna !== undefined) data.notaInterna = dto.notaInterna?.trim() || null;
    await this.prisma.giftCardTienda.update({ where: { id }, data });
    return this.detalle(empresaId, id);
  }

  /** Sube o baja el saldo a mano (con motivo): queda como movimiento AJUSTE. */
  async ajustarSaldo(empresaId: number, id: number, dto: AjustarSaldoGiftCardDto, usuarioId?: number) {
    const monto = r2(Number(dto.monto));
    if (!monto) throw new BadRequestException('El ajuste no puede ser cero.');
    const nota = dto.nota?.trim();
    if (!nota) throw new BadRequestException('Escribe el motivo del ajuste.');
    await this.existe(empresaId, id);
    await this.prisma.$transaction(async (tx) => {
      // Bajar no puede dejarla en negativo; subir no puede pasar del tope.
      const r = await tx.giftCardTienda.updateMany({
        where: {
          id,
          empresaId,
          ...(monto < 0 ? { saldo: { gte: -monto } } : { saldo: { lte: MONTO_MAXIMO_GIFT_CARD - monto } }),
        },
        data: { saldo: { increment: monto } },
      });
      if (!r.count) {
        throw new BadRequestException(
          monto < 0 ? 'El saldo no alcanza para ese ajuste.' : `El saldo no puede pasar de S/ ${MONTO_MAXIMO_GIFT_CARD}.`,
        );
      }
      const { saldo } = await tx.giftCardTienda.findUniqueOrThrow({ where: { id }, select: { saldo: true } });
      await tx.movimientoGiftCard.create({
        data: { giftCardId: id, tipo: 'AJUSTE', monto, saldoDespues: saldo, usuarioId: usuarioId ?? null, nota },
      });
    });
    return this.detalle(empresaId, id);
  }

  private async existe(empresaId: number, id: number) {
    const c = await this.prisma.giftCardTienda.findFirst({ where: { id, empresaId }, select: { id: true } });
    if (!c) throw new NotFoundException('Gift card no encontrada');
  }

  private paraPanel(c: Prisma.GiftCardTiendaGetPayload<{ select: typeof SELECT_LISTA }>, ahora: Date) {
    const saldo = Number(c.saldo);
    const vencida = !!c.fechaVence && c.fechaVence.getTime() < ahora.getTime();
    return {
      ...c,
      codigo: formatearCodigoGiftCard(c.codigo),
      montoInicial: Number(c.montoInicial),
      saldo,
      estado: !c.activo ? 'DESACTIVADA' : c.pendientePago ? 'POR_PAGAR' : vencida ? 'VENCIDA' : saldo <= 0 ? 'AGOTADA' : 'CON_SALDO',
    };
  }

  // ── Venta en la tienda online ────────────────────────────────────────────

  async configVenta(empresaId: number): Promise<ConfigVentaGiftCards> {
    return configVentaDe((await this.prisma.configVentaGiftCardTienda.findUnique({ where: { empresaId } })) as never);
  }

  async guardarConfigVenta(empresaId: number, dto: Partial<ConfigVentaGiftCards>) {
    const c = configVentaDe({ ...(await this.configVenta(empresaId)), ...dto });
    if (c.activo && !c.montos.length && !c.montoLibre) {
      throw new BadRequestException('Elige al menos un monto o deja que el cliente escriba el suyo.');
    }
    await this.prisma.configVentaGiftCardTienda.upsert({ where: { empresaId }, create: { empresaId, ...c }, update: c });
    return this.configVenta(empresaId);
  }

  /** Lo que ve la página pública de compra; null si la tienda no las vende. */
  async ventaPublica(empresaId: number) {
    if (!(await funcionesDeEmpresa(this.prisma, empresaId)).giftCards) return null;
    const c = await this.configVenta(empresaId);
    if (!c.activo) return null;
    const { activo: _a, ...resto } = c;
    return resto;
  }

  /**
   * Un cliente compra una gift card en la tienda. Queda POR PAGAR (no se
   * puede usar) hasta que el negocio confirme el pago; el código no se
   * muestra: le llega al destinatario al confirmarse.
   */
  async comprarPublica(
    empresaId: number,
    dto: {
      monto: number;
      compradorNombre: string;
      compradorCelular: string;
      medioPago: string;
      destinatarioNombre?: string;
      destinatarioCelular?: string;
      destinatarioEmail?: string;
      mensaje?: string;
    },
  ) {
    const venta = await this.ventaPublica(empresaId);
    if (!venta) throw new NotFoundException('Esta tienda no vende gift cards por ahora.');
    const monto = Number(dto.monto);
    const motivo = motivoMontoVenta({ ...venta, activo: true }, monto);
    if (motivo) throw new BadRequestException(motivo);
    const celularComprador = dto.compradorCelular.replace(/\D/g, '').slice(-9);
    if (celularComprador.length !== 9) throw new BadRequestException('Escribe tu celular (9 dígitos).');
    const celularDestino = dto.destinatarioCelular?.replace(/\D/g, '').slice(-9) || null;
    if (celularDestino && celularDestino.length !== 9) throw new BadRequestException('El celular de quien la recibe debe tener 9 dígitos.');
    if (!celularDestino && !dto.destinatarioEmail?.trim()) {
      throw new BadRequestException('Escribe el celular o el correo de quien la recibe: ahí le llega.');
    }
    for (let intento = 0; intento < 5; intento++) {
      try {
        const card = await this.prisma.giftCardTienda.create({
          data: {
            empresaId,
            codigo: generarCodigoGiftCard(randomInt),
            montoInicial: monto,
            saldo: monto,
            pendientePago: true,
            origen: 'TIENDA',
            compradorNombre: dto.compradorNombre.trim().slice(0, 120),
            compradorCelular: celularComprador,
            medioPagoCompra: dto.medioPago,
            destinatarioNombre: dto.destinatarioNombre?.trim().slice(0, 120) || null,
            destinatarioCelular: celularDestino,
            destinatarioEmail: dto.destinatarioEmail?.trim().toLowerCase() || null,
            mensaje: dto.mensaje?.trim().slice(0, 300) || null,
            notaInterna: `Comprada en la tienda por ${dto.compradorNombre.trim()} (${celularComprador}) · ${dto.medioPago}`,
            movimientos: { create: { tipo: 'EMISION', monto, saldoDespues: monto, nota: 'Compra en la tienda (por confirmar pago)' } },
          },
          select: { id: true, codigo: true },
        });
        void this.notificaciones
          ?.notificarAdminsEmpresa({
            empresaId,
            tipo: 'INFO',
            titulo: '🎁 Compraron una gift card en tu tienda',
            mensaje: `${dto.compradorNombre.trim()} compró una gift card de S/ ${monto.toFixed(2)} (${dto.medioPago}). Confirma el pago en Tienda → Gift cards para enviarla.`,
            metaData: { giftCardId: card.id },
          })
          .catch((e: unknown) => this.logger.warn(`Aviso de gift card ${card.id}: ${(e as Error)?.message ?? e}`));
        return { id: card.id, referencia: mascaraGiftCard(card.codigo), monto };
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
    throw new BadRequestException('No se pudo registrar la compra. Intenta de nuevo.');
  }

  /**
   * El negocio confirma el pago de una gift card comprada en la tienda: queda
   * activa y le llega al destinatario (WhatsApp y/o correo) y al comprador.
   */
  async confirmarPago(empresaId: number, id: number, usuarioId?: number) {
    const r = await this.prisma.giftCardTienda.updateMany({
      where: { id, empresaId, pendientePago: true, activo: true },
      data: { pendientePago: false },
    });
    if (!r.count) {
      await this.existe(empresaId, id);
      throw new BadRequestException('Esta gift card no está esperando pago.');
    }
    await this.prisma.movimientoGiftCard.create({
      data: { giftCardId: id, tipo: 'AJUSTE', monto: 0, saldoDespues: (await this.prisma.giftCardTienda.findUniqueOrThrow({ where: { id }, select: { saldo: true } })).saldo, usuarioId: usuarioId ?? null, nota: 'Pago confirmado' },
    });
    const entregas = await this.entregar(empresaId, id);
    return { ...(await this.detalle(empresaId, id)), entregas };
  }

  /** Envía la gift card a quien la recibe (y avisa al comprador). Nunca lanza. */
  private async entregar(empresaId: number, id: number) {
    const card = await this.prisma.giftCardTienda.findUnique({
      where: { id },
      select: { destinatarioCelular: true, destinatarioEmail: true, compradorCelular: true, compradorNombre: true, saldo: true },
    });
    const entregas = { whatsapp: false, correo: false };
    if (!card) return entregas;
    const { textoEnvio } = await this.detalle(empresaId, id);
    if (this.whatsapp && card.destinatarioCelular) {
      const r = await this.whatsapp.enviarTexto(card.destinatarioCelular, textoEnvio, empresaId).catch(() => null);
      entregas.whatsapp = !!r?.success;
    }
    if (card.destinatarioEmail) entregas.correo = await this.enviarCorreo(empresaId, id);
    if (this.whatsapp && card.compradorCelular && card.compradorCelular !== card.destinatarioCelular) {
      const aviso = `¡Gracias${card.compradorNombre ? ` ${card.compradorNombre.split(/\s+/)[0]}` : ''}! Confirmamos tu pago y ya enviamos la gift card de S/ ${Number(card.saldo).toFixed(2)}.`;
      await this.whatsapp.enviarTexto(card.compradorCelular, aviso, empresaId).catch(() => null);
    }
    return entregas;
  }

  /** Correo con la gift card a su destinatario (Resend). true si salió. */
  async enviarCorreo(empresaId: number, id: number): Promise<boolean> {
    try {
      const resendKey = process.env.RESEND_API_KEY;
      const card = await this.prisma.giftCardTienda.findFirst({
        where: { id, empresaId, activo: true, pendientePago: false },
        select: {
          codigo: true,
          saldo: true,
          fechaVence: true,
          destinatarioNombre: true,
          destinatarioEmail: true,
          mensaje: true,
          compradorNombre: true,
          empresa: { select: { nombreComercial: true, razonSocial: true, slugTienda: true } },
        },
      });
      if (!resendKey || !card?.destinatarioEmail) return false;
      const tienda = card.empresa.nombreComercial || card.empresa.razonSocial || 'nuestra tienda';
      const fromEmail = process.env.RESEND_FROM_EMAIL || process.env.MAIL_FROM || 'noreply@vendify.pe';
      const { Resend } = await import('resend');
      const { render } = await import('@react-email/render');
      const { GiftCardEmail } = await import('../emails/GiftCardEmail.js');
      const html = await render(
        (GiftCardEmail as any)({
          tienda,
          destinatario: card.destinatarioNombre,
          deParteDe: card.compradorNombre,
          mensaje: card.mensaje,
          codigo: formatearCodigoGiftCard(card.codigo),
          monto: `S/ ${Number(card.saldo).toFixed(2)}`,
          vence: card.fechaVence ? card.fechaVence.toLocaleDateString('es-PE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Lima' }) : null,
          urlTienda: urlDeTienda(card.empresa),
        }),
      );
      const { error } = await new Resend(resendKey).emails.send({
        from: `${tienda} <${fromEmail}>`,
        to: card.destinatarioEmail,
        subject: `🎁 Tienes una gift card de S/ ${Number(card.saldo).toFixed(2)} en ${tienda}`,
        html,
      });
      if (error) throw new Error(error.message);
      return true;
    } catch (e) {
      this.logger.warn(`Correo de la gift card ${id} no enviado: ${(e as Error)?.message ?? e}`);
      return false;
    }
  }

  // ── Checkout ─────────────────────────────────────────────────────────────

  /** "Consultar saldo" del checkout. Responde 200 aun si no sirve (como el cupón). */
  async consultarPublico(empresaId: number, codigo: unknown) {
    const n = normalizarCodigoGiftCard(codigo);
    const card = n
      ? await this.prisma.giftCardTienda.findUnique({
          where: { empresaId_codigo: { empresaId, codigo: n } },
          select: { id: true, codigo: true, saldo: true, activo: true, fechaVence: true, pendientePago: true },
        })
      : null;
    const motivo = motivoNoUsable(card, new Date());
    if (motivo || !card) return { valido: false as const, motivo: motivo ?? MENSAJE_GIFT_CARD_NO_VALIDA };
    return {
      valido: true as const,
      codigo: n,
      mascara: mascaraGiftCard(n),
      saldo: Number(card.saldo),
      fechaVence: card.fechaVence,
    };
  }

  /**
   * Tarjetas del pedido, en el orden en que las puso el comprador. La primera
   * que no sirva frena el pedido con su motivo.
   */
  async cargarParaPedido(empresaId: number, codigos: unknown, ahora: Date): Promise<GiftCardParaEvaluar[]> {
    const lista = codigosGiftCardDelPedido(codigos);
    if (!lista.length) return [];
    if (lista.length > MAX_GIFT_CARDS_POR_PEDIDO) {
      throw new GiftCardNoValidaException(`Puedes usar hasta ${MAX_GIFT_CARDS_POR_PEDIDO} gift cards por pedido.`);
    }
    const filas = await this.prisma.giftCardTienda.findMany({
      where: { empresaId, codigo: { in: lista } },
      select: { id: true, codigo: true, saldo: true, activo: true, fechaVence: true, pendientePago: true },
    });
    const porCodigo = new Map(filas.map((f) => [f.codigo, f]));
    return lista.map((c) => {
      const card = porCodigo.get(c) ?? null;
      const motivo = motivoNoUsable(card, ahora);
      if (motivo || !card) throw new GiftCardNoValidaException(motivo ?? MENSAJE_GIFT_CARD_NO_VALIDA);
      return card;
    });
  }

  /**
   * Descuenta el saldo ANTES de cobrar la tarjeta o crear el pedido: si otro
   * pedido gastó el saldo mientras tanto, este se frena aquí y no se cobra de
   * menos. Cada descuento es condicional (`saldo >= monto`), así que dos
   * pedidos a la vez con la misma tarjeta no la dejan en negativo. Devuelve
   * los movimientos creados para ligarlos al pedido o deshacerlos.
   */
  async canjear(empresaId: number, aplicaciones: AplicacionGiftCard[], ahora: Date): Promise<number[]> {
    if (!aplicaciones.length) return [];
    return this.prisma.$transaction(async (tx) => {
      const ids: number[] = [];
      for (const a of [...aplicaciones].sort((x, y) => x.giftCardId - y.giftCardId)) {
        const r = await tx.giftCardTienda.updateMany({
          where: {
            id: a.giftCardId,
            empresaId,
            activo: true,
            pendientePago: false,
            saldo: { gte: a.monto },
            OR: [{ fechaVence: null }, { fechaVence: { gte: ahora } }],
          },
          data: { saldo: { decrement: a.monto } },
        });
        if (!r.count) {
          throw new GiftCardNoValidaException('El saldo de tu gift card cambió. Vuelve a aplicarla para ver cuánto le queda.');
        }
        ids.push(await this.registrar(tx, a.giftCardId, 'CANJE', -a.monto, null, 'Compra en la tienda'));
      }
      return ids;
    });
  }

  /** El pedido ya existe: sus movimientos de canje quedan ligados a él. */
  async ligarAlPedido(movimientoIds: number[], pedidoId: number) {
    if (!movimientoIds.length) return;
    await this.prisma.movimientoGiftCard.updateMany({ where: { id: { in: movimientoIds } }, data: { pedidoId } });
  }

  /** Deshace un canje cuyo pedido no llegó a crearse (tarjeta rechazada, cupón agotado…). */
  async deshacerCanje(aplicaciones: AplicacionGiftCard[]) {
    if (!aplicaciones.length) return;
    await this.prisma.$transaction(async (tx) => {
      for (const a of aplicaciones) {
        await tx.giftCardTienda.update({ where: { id: a.giftCardId }, data: { saldo: { increment: a.monto } } });
        await this.registrar(tx, a.giftCardId, 'DEVOLUCION', a.monto, null, 'El pedido no se completó');
      }
    });
  }

  /**
   * Pedido cancelado: lo que las tarjetas pagaron vuelve a su saldo. Se mira
   * el neto de los movimientos del pedido, así cancelar dos veces no devuelve
   * dos veces. Vencida o desactivada, el saldo vuelve igual (es del comprador).
   */
  async devolverDePedido(tx: Db, pedidoId: number, usuarioId?: number | null) {
    for (const [giftCardId, neto] of await this.netoPorTarjeta(tx, pedidoId)) {
      if (neto >= 0) continue;
      await tx.giftCardTienda.update({ where: { id: giftCardId }, data: { saldo: { increment: -neto } } });
      await this.registrar(tx, giftCardId, 'DEVOLUCION', -neto, pedidoId, 'Pedido cancelado', usuarioId);
    }
  }

  /**
   * Reactivar un pedido cancelado vuelve a cobrar de las tarjetas lo que
   * pagaron. Si alguna ya no tiene ese saldo, no se reactiva (motivo).
   * Como en los cupones, vencer o apagar la tarjeta después no lo impide.
   */
  async motivoParaReactivar(tx: Db, pedido: { id: number; giftCardsAplicadas: unknown }, usuarioId?: number | null): Promise<string | null> {
    const neto = await this.netoPorTarjeta(tx, pedido.id);
    for (const a of giftCardsDelPedido(pedido.giftCardsAplicadas)) {
      const falta = r2(a.monto + (neto.get(a.giftCardId) ?? 0));
      if (falta <= 0) continue;
      const r = await tx.giftCardTienda.updateMany({
        where: { id: a.giftCardId, saldo: { gte: falta } },
        data: { saldo: { decrement: falta } },
      });
      if (!r.count) return `la gift card ${mascaraGiftCard(a.codigo)} ya no tiene S/ ${falta.toFixed(2)} de saldo`;
      await this.registrar(tx, a.giftCardId, 'CANJE', -falta, pedido.id, 'Pedido reactivado', usuarioId);
    }
    return null;
  }

  private async netoPorTarjeta(tx: Db, pedidoId: number): Promise<Map<number, number>> {
    const filas = await tx.movimientoGiftCard.groupBy({
      by: ['giftCardId'],
      where: { pedidoId },
      _sum: { monto: true },
    });
    return new Map(filas.map((f) => [f.giftCardId, r2(Number(f._sum.monto ?? 0))]));
  }

  private async registrar(
    tx: Db,
    giftCardId: number,
    tipo: 'CANJE' | 'DEVOLUCION',
    monto: number,
    pedidoId: number | null,
    nota: string,
    usuarioId?: number | null,
  ): Promise<number> {
    const { saldo } = await tx.giftCardTienda.findUniqueOrThrow({ where: { id: giftCardId }, select: { saldo: true } });
    const m = await tx.movimientoGiftCard.create({
      data: { giftCardId, tipo, monto, saldoDespues: saldo, pedidoId, nota, usuarioId: usuarioId ?? null },
      select: { id: true },
    });
    return m.id;
  }
}

/** La tienda dentro del dominio del sistema. */
function urlDeTienda(e: { slugTienda?: string | null }): string | null {
  return e.slugTienda ? urlTienda(e.slugTienda, '') : null;
}
