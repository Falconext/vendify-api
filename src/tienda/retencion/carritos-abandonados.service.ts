import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { EnvioRetencionService } from './envio-retencion.service';
import { CuentaClienteService } from './cuenta-cliente.service';
import { Limitador, QUINCE_MIN } from './limitador';
import { cuponVigente, textoCupon } from './cupon-texto';
import {
  accionCarrito,
  DIAS_VENCE,
  firmarEnlace,
  hashIp,
  hashSha256,
  HORAS_DEFECTO,
  leerEnlace,
  mensajeRecordatorio,
  normalizarCelularPe,
  normalizarEmail,
  sanearLineas,
  tokenAleatorio,
  variantesCelular,
  type Canal,
  type LineaGuardada,
} from './retencion.util';
import { tiendaDeSlug, urlTienda } from './tienda-de-slug';
import { funcionesDePlan, SELECT_FEATURES_PLAN } from '../funciones-tienda';
import { precioComprador } from '../orden-catalogo';
import type { ConfigCarritosDto, GuardarCarritoDto } from './dto/retencion.dto';

/** Lo que el comprador aceptó, guardado tal cual como prueba del consentimiento. */
export const TEXTO_CONSENTIMIENTO: Record<Canal, string> = {
  WHATSAPP: 'Avísame por WhatsApp si dejo mi carrito sin terminar.',
  EMAIL: 'Avísame por correo si dejo mi carrito sin terminar.',
};
const TEXTO_CONSENTIMIENTO_CUENTA = 'Mi cuenta: avisarme si dejo mi carrito sin terminar.';

const ACTIVOS = ['PENDIENTE', 'RECORDADO'] as const;
const CARRITOS_POR_IP_15MIN = 60;
const LOTE_JOB = 100;

type Resultado =
  | { guardado: true; token: string }
  | { guardado: false; motivo: 'INACTIVO' | 'VACIO' | 'SIN_CONSENTIMIENTO' | 'BAJA' | 'NO_ENCONTRADO' };

export interface ResumenJob {
  revisados: number;
  enviados: number;
  fallidos: number;
  bajas: number;
  comprados: number;
  vencidos: number;
  /** Tiendas con recordatorios encendidos cuyo plan ya no trae la función. */
  sinFuncion: number;
}

/**
 * Carritos abandonados. El carrito del navegador solo llega al servidor
 * cuando el comprador marcó "Avísame si dejo mi carrito" (o lo activó en su
 * cuenta); sin eso no se guarda nada.
 *
 * El job (cada 10 min, CARRITOS_ABANDONADOS_JOBS_ENABLED=false lo apaga)
 * manda como máximo 2 recordatorios por carrito, solo de 9:00 a 20:59 de Lima,
 * con un enlace firmado que lo restaura y otro para darse de baja. Comprar
 * (con o sin el enlace) o pedir la baja lo detiene.
 */
@Injectable()
export class CarritosAbandonadosService {
  private readonly logger = new Logger(CarritosAbandonadosService.name);
  readonly limitador = new Limitador();
  private corriendo = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly envio: EnvioRetencionService,
    private readonly cuentas: CuentaClienteService,
  ) {}

  // ── Público: guardar, recuperar, baja ─────────────────────────────────────

  async guardar(slug: string, dto: GuardarCarritoDto, ip: string, sesion?: unknown, ahora = new Date()): Promise<Resultado> {
    const tienda = await tiendaDeSlug(this.prisma, slug);
    const config = await this.prisma.configRetencionTienda.findUnique({ where: { empresaId: tienda.id } });
    if (!config?.carritoActivo) return { guardado: false, motivo: 'INACTIVO' };
    this.limitador.consumir(`carrito:${hashIp(ip)}`, CARRITOS_POR_IP_15MIN, QUINCE_MIN, 'Demasiados cambios seguidos. Intenta en unos minutos.');

    const existente = dto.token
      ? await this.prisma.carritoAbandonadoTienda.findFirst({
          where: { tokenHash: hashSha256(dto.token), empresaId: tienda.id, estado: { in: [...ACTIVOS] } },
        })
      : null;
    const lineas = sanearLineas(dto.items);
    if (!lineas.length) {
      // Carrito vacío: no queda nada que recordar.
      if (existente) await this.prisma.carritoAbandonadoTienda.delete({ where: { id: existente.id } });
      return { guardado: false, motivo: 'VACIO' };
    }

    const contacto = await this.contactoConConsentimiento(tienda.id, dto, sesion, ahora);
    if (!contacto && !existente) return { guardado: false, motivo: dto.token ? 'NO_ENCONTRADO' : 'SIN_CONSENTIMIENTO' };
    const destino = contacto ?? {
      canal: existente!.canal as Canal,
      celular: existente!.celular,
      email: existente!.email,
      nombre: existente!.nombre,
      clienteTiendaId: existente!.clienteTiendaId,
      consentimientoTexto: existente!.consentimientoTexto,
      consentimientoEn: existente!.consentimientoEn,
    };
    if (await this.estaDeBaja(tienda.id, destino.canal, destino.celular, destino.email)) return { guardado: false, motivo: 'BAJA' };

    const { subtotal, unidades } = await this.valorDeLineas(tienda.id, lineas);
    const token = tokenAleatorio();
    const datos = {
      tokenHash: hashSha256(token),
      canal: destino.canal,
      celular: destino.celular,
      email: destino.email,
      nombre: destino.nombre,
      clienteTiendaId: destino.clienteTiendaId,
      consentimientoTexto: destino.consentimientoTexto,
      consentimientoEn: destino.consentimientoEn,
      items: lineas as unknown as Prisma.InputJsonValue,
      subtotal,
      unidades,
      actividadEn: ahora,
    };
    // Un carrito activo por contacto: si ya había uno (otro dispositivo), se reemplaza.
    const previo =
      existente ??
      (await this.prisma.carritoAbandonadoTienda.findFirst({
        where: {
          empresaId: tienda.id,
          estado: { in: [...ACTIVOS] },
          OR: [
            ...(destino.celular ? [{ celular: destino.celular }] : []),
            ...(destino.email ? [{ email: destino.email }] : []),
          ],
        },
        orderBy: { id: 'desc' },
      }));
    if (previo) await this.prisma.carritoAbandonadoTienda.update({ where: { id: previo.id }, data: datos });
    else await this.prisma.carritoAbandonadoTienda.create({ data: { ...datos, empresaId: tienda.id, creadoEn: ahora } });
    return { guardado: true, token };
  }

  /** Desmarcó la casilla: se borra lo guardado. */
  async quitar(slug: string, token: string) {
    const tienda = await tiendaDeSlug(this.prisma, slug);
    const { count } = await this.prisma.carritoAbandonadoTienda.deleteMany({
      where: { tokenHash: hashSha256(token), empresaId: tienda.id, estado: { in: [...ACTIVOS] } },
    });
    return { quitado: count > 0 };
  }

  /**
   * Contacto y canal del recordatorio, o null si no hay consentimiento.
   * La casilla (`consentimiento: true`) manda; si no, una cuenta con los
   * avisos activados usa su dato VERIFICADO.
   */
  private async contactoConConsentimiento(empresaId: number, dto: GuardarCarritoDto, sesion: unknown, ahora: Date) {
    const canales = await this.envio.canales(empresaId);
    const cliente = sesion ? await this.cuentas.autenticar(empresaId, sesion, ahora) : null;
    if (dto.consentimiento === true) {
      const celular = normalizarCelularPe(dto.celular);
      const email = normalizarEmail(dto.email);
      const canal: Canal = dto.canal ?? (celular && canales.whatsapp ? 'WHATSAPP' : 'EMAIL');
      if (canal === 'WHATSAPP' && (!celular || !canales.whatsapp)) {
        throw new BadRequestException(canales.whatsapp ? 'Escribe un celular válido para avisarte.' : 'Esta tienda no puede avisarte por WhatsApp.');
      }
      if (canal === 'EMAIL' && (!email || !canales.email)) {
        throw new BadRequestException(canales.email ? 'Escribe un correo válido para avisarte.' : 'Esta tienda no puede avisarte por correo.');
      }
      return {
        canal,
        celular: canal === 'WHATSAPP' ? celular : null,
        email: canal === 'EMAIL' ? email : null,
        nombre: dto.nombre?.trim().slice(0, 120) || null,
        clienteTiendaId: cliente?.id ?? null,
        consentimientoTexto: TEXTO_CONSENTIMIENTO[canal],
        consentimientoEn: ahora,
      };
    }
    if (!cliente) return null;
    const c = await this.prisma.clienteTienda.findUnique({ where: { id: cliente.id } });
    if (!c?.avisosCarrito) return null;
    const porWhatsapp = !!(c.celular && c.celularVerificadoEn && canales.whatsapp);
    const porCorreo = !!(c.email && c.emailVerificadoEn && canales.email);
    if (!porWhatsapp && !porCorreo) return null;
    const canal: Canal = porWhatsapp ? 'WHATSAPP' : 'EMAIL';
    return {
      canal,
      celular: canal === 'WHATSAPP' ? c.celular : null,
      email: canal === 'EMAIL' ? c.email : null,
      nombre: c.nombre,
      clienteTiendaId: c.id,
      consentimientoTexto: TEXTO_CONSENTIMIENTO_CUENTA,
      consentimientoEn: c.avisosCarritoEn ?? ahora,
    };
  }

  /** Valor con los precios del servidor (precioComprador, como el catálogo): nunca el que mandó el navegador. */
  private async valorDeLineas(empresaId: number, lineas: LineaGuardada[]) {
    const ids = [...new Set(lineas.map((l) => l.varianteId ?? l.productoId))];
    const productos = await this.prisma.producto.findMany({
      where: { id: { in: ids }, empresaId },
      select: { id: true, precioUnitario: true, precioOferta: true, fechaInicioOferta: true, fechaFinOferta: true },
    });
    const precio = new Map(productos.map((p) => [p.id, precioComprador(p)]));
    let subtotal = 0;
    let unidades = 0;
    for (const l of lineas) {
      const p = precio.get(l.varianteId ?? l.productoId);
      if (p == null) continue;
      subtotal += p * l.cantidad;
      unidades += l.cantidad;
    }
    return { subtotal: Math.round(subtotal * 100) / 100, unidades };
  }

  /**
   * Abre el enlace del recordatorio: devuelve las líneas que siguen a la
   * venta y un token nuevo para seguir sincronizando ese carrito.
   */
  async recuperar(slug: string, enlace: string, ahora = new Date()) {
    const tienda = await tiendaDeSlug(this.prisma, slug);
    const id = leerEnlace('recuperar', enlace, tienda.id, ahora);
    const carrito = id ? await this.prisma.carritoAbandonadoTienda.findFirst({ where: { id, empresaId: tienda.id } }) : null;
    if (!carrito || carrito.estado === 'BAJA') throw new NotFoundException('Este enlace ya no está disponible.');
    const lineas = sanearLineas(carrito.items);
    const ids = [...new Set(lineas.flatMap((l) => [l.productoId, l.varianteId ?? l.productoId]))];
    const vivos = await this.prisma.producto.findMany({
      where: { id: { in: ids }, empresaId: tienda.id, estado: 'ACTIVO', publicarEnTienda: true },
      select: { id: true, descripcion: true, precioUnitario: true, precioOferta: true, fechaInicioOferta: true, fechaFinOferta: true, imagenUrl: true },
    });
    const porId = new Map(vivos.map((p) => [p.id, p]));
    // Precio, nombre y foto de HOY (la oferta vigente, misma regla que el catálogo): lo guardado
    // es de cuando dejó el carrito y nunca se le muestra un precio viejo.
    const items = lineas
      .filter((l) => porId.has(l.productoId))
      .map((l) => {
        const p = porId.get(l.varianteId ?? l.productoId) ?? porId.get(l.productoId)!;
        return {
          ...l,
          descripcion: p.descripcion || l.descripcion,
          precioUnitario: precioComprador(p, ahora),
          ...(p.imagenUrl && /^https?:\/\//i.test(p.imagenUrl) ? { imagenUrl: p.imagenUrl } : {}),
        };
      });
    const activo = (ACTIVOS as readonly string[]).includes(carrito.estado);
    const token = activo ? tokenAleatorio() : null;
    await this.prisma.carritoAbandonadoTienda.update({
      where: { id: carrito.id },
      data: { abiertoEn: carrito.abiertoEn ?? ahora, ...(token ? { tokenHash: hashSha256(token) } : {}) },
    });
    return {
      items: items.map((l) => ({ ...l, id: l.productoId })),
      quitados: lineas.length - items.length,
      nombre: carrito.nombre,
      token,
      // Ya compró: el carrito se restaura igual, pero ya no se le recuerda.
      yaComprado: !activo,
    };
  }

  /** Datos de la página de baja (sin exponer el contacto completo). */
  async infoBaja(slug: string, enlace: string, ahora = new Date()) {
    const tienda = await tiendaDeSlug(this.prisma, slug, { exigirRetencion: false });
    const id = leerEnlace('baja', enlace, tienda.id, ahora);
    const carrito = id ? await this.prisma.carritoAbandonadoTienda.findFirst({ where: { id, empresaId: tienda.id } }) : null;
    if (!carrito) throw new NotFoundException('Este enlace ya no está disponible.');
    return { tienda: tienda.nombre, canal: carrito.canal, yaDeBaja: carrito.estado === 'BAJA' };
  }

  async darseDeBaja(slug: string, enlace: string, ahora = new Date()) {
    const tienda = await tiendaDeSlug(this.prisma, slug, { exigirRetencion: false });
    const id = leerEnlace('baja', enlace, tienda.id, ahora);
    const carrito = id ? await this.prisma.carritoAbandonadoTienda.findFirst({ where: { id, empresaId: tienda.id } }) : null;
    if (!carrito) throw new NotFoundException('Este enlace ya no está disponible.');
    await this.registrarBaja(tienda.id, carrito.celular, carrito.email, 'Enlace de baja del recordatorio de carrito', ahora);
    return { baja: true, tienda: tienda.nombre };
  }

  /**
   * Baja de un contacto en esta tienda: deja de recibir recordatorios y
   * promociones. Celular y correo van a la misma lista de bajas de la tienda.
   */
  async registrarBaja(empresaId: number, celular: string | null, email: string | null, motivo: string, ahora = new Date()) {
    await this.prisma.$transaction(async (tx) => {
      if (celular) {
        await tx.bajaMensajesTienda.upsert({
          where: { empresaId_destino: { empresaId, destino: `51${celular}` } },
          create: { empresaId, destino: `51${celular}`, motivo: motivo.slice(0, 300) },
          update: {},
        });
      }
      if (email) {
        await tx.bajaMensajesTienda.upsert({
          where: { empresaId_destino: { empresaId, destino: email } },
          create: { empresaId, destino: email, motivo: motivo.slice(0, 300) },
          update: {},
        });
      }
      const contacto = [...(celular ? [{ celular }] : []), ...(email ? [{ email }] : [])];
      if (!contacto.length) return;
      await tx.carritoAbandonadoTienda.updateMany({
        where: { empresaId, estado: { in: [...ACTIVOS] }, OR: contacto },
        data: { estado: 'BAJA' },
      });
      await tx.clienteTienda.updateMany({ where: { empresaId, OR: contacto }, data: { avisosCarrito: false, avisosCarritoEn: ahora } });
      await tx.suscriptorTienda.updateMany({ where: { empresaId, OR: contacto, bajaEn: null }, data: { bajaEn: ahora } });
    });
  }

  async estaDeBaja(empresaId: number, canal: Canal, celular: string | null, email: string | null): Promise<boolean> {
    if (canal === 'WHATSAPP' && celular) {
      return !!(await this.prisma.bajaMensajesTienda.findFirst({
        where: { empresaId, destino: { in: variantesCelular(celular) } },
        select: { id: true },
      }));
    }
    if (canal === 'EMAIL' && email) {
      return !!(await this.prisma.bajaMensajesTienda.findUnique({
        where: { empresaId_destino: { empresaId, destino: email } },
        select: { id: true },
      }));
    }
    return false;
  }

  // ── Al comprar ────────────────────────────────────────────────────────────

  /**
   * Un pedido detiene los recordatorios de ese comprador (por el token del
   * carrito, su cuenta, su celular o su correo). Si ya se le había recordado,
   * cuenta como recuperado.
   */
  async alCrearPedido(
    empresaId: number,
    pedido: { id: number; clienteTelefono?: string | null; clienteEmail?: string | null; clienteTiendaId?: number | null },
    carritoToken?: string | null,
    ahora = new Date(),
  ) {
    const celular = normalizarCelularPe(pedido.clienteTelefono);
    const email = normalizarEmail(pedido.clienteEmail);
    const OR: Prisma.CarritoAbandonadoTiendaWhereInput[] = [
      ...(carritoToken ? [{ tokenHash: hashSha256(carritoToken) }] : []),
      ...(pedido.clienteTiendaId ? [{ clienteTiendaId: pedido.clienteTiendaId }] : []),
      ...(celular ? [{ celular }] : []),
      ...(email ? [{ email }] : []),
    ];
    if (!OR.length) return { recuperados: 0, comprados: 0 };
    const [r, c] = await this.prisma.$transaction([
      this.prisma.carritoAbandonadoTienda.updateMany({
        where: { empresaId, estado: 'RECORDADO', OR },
        data: { estado: 'RECUPERADO', recuperadoEn: ahora, pedidoId: pedido.id },
      }),
      this.prisma.carritoAbandonadoTienda.updateMany({
        where: { empresaId, estado: 'PENDIENTE', OR },
        data: { estado: 'COMPRADO', recuperadoEn: ahora, pedidoId: pedido.id },
      }),
    ]);
    return { recuperados: r.count, comprados: c.count };
  }

  // ── Job ───────────────────────────────────────────────────────────────────

  @Cron('*/10 * * * *', { name: 'carritos-abandonados' })
  async ejecutarProgramado(): Promise<void> {
    if (process.env.CARRITOS_ABANDONADOS_JOBS_ENABLED === 'false') return;
    await this.ejecutar().catch((e) => this.logger.error(`Job de carritos abandonados: ${e?.message ?? e}`));
  }

  async ejecutar(ahora = new Date()): Promise<ResumenJob> {
    const resumen: ResumenJob = { revisados: 0, enviados: 0, fallidos: 0, bajas: 0, comprados: 0, vencidos: 0, sinFuncion: 0 };
    if (this.corriendo) return resumen;
    this.corriendo = true;
    try {
      const vencidos = await this.prisma.carritoAbandonadoTienda.updateMany({
        where: { estado: { in: [...ACTIVOS] }, actividadEn: { lt: new Date(ahora.getTime() - DIAS_VENCE * 86400_000) } },
        data: { estado: 'VENCIDO' },
      });
      resumen.vencidos = vencidos.count;
      // Los códigos de acceso no se guardan más de 2 días.
      await this.prisma.codigoAccesoTienda.deleteMany({ where: { creadoEn: { lt: new Date(ahora.getTime() - 2 * 86400_000) } } });

      const configs = await this.prisma.configRetencionTienda.findMany({ where: { carritoActivo: true } });
      for (const cfg of configs) {
        const empresa = await this.prisma.empresa.findUnique({
          where: { id: cfg.empresaId },
          select: {
            nombreComercial: true,
            razonSocial: true,
            slugTienda: true,
            plan: { select: { tieneTienda: true, ...SELECT_FEATURES_PLAN } },
          },
        });
        // Sin tienda o sin la función del plan `tieneRetencionTienda`, la
        // tienda se salta: no se manda nada (sus carritos quedan como están).
        if (!empresa?.slugTienda || !empresa.plan?.tieneTienda) continue;
        if (!funcionesDePlan(empresa.plan).retencion) {
          resumen.sinFuncion++;
          continue;
        }
        const carritos = await this.prisma.carritoAbandonadoTienda.findMany({
          where: { empresaId: cfg.empresaId, estado: { in: [...ACTIVOS] }, recordatorios: { lt: cfg.carritoSegundo ? 2 : 1 } },
          orderBy: { actividadEn: 'asc' },
          take: LOTE_JOB,
        });
        if (!carritos.length) continue;
        const cupon = cfg.carritoCuponId
          ? await this.prisma.cuponTienda.findFirst({ where: { id: cfg.carritoCuponId, empresaId: cfg.empresaId } })
          : null;
        const regalo = cupon && cuponVigente(cupon, ahora) ? { codigo: cupon.codigo, texto: textoCupon(cupon) } : null;
        for (const c of carritos) {
          resumen.revisados++;
          const accion = accionCarrito(
            { estado: c.estado as 'PENDIENTE' | 'RECORDADO', recordatorios: c.recordatorios, actividadEn: c.actividadEn, ultimoRecordatorioEn: c.ultimoRecordatorioEn },
            { carritoHoras: cfg.carritoHoras ?? HORAS_DEFECTO, carritoSegundo: cfg.carritoSegundo },
            ahora,
          );
          if (accion !== 'RECORDAR') continue;
          const canal = c.canal as Canal;
          if (await this.estaDeBaja(cfg.empresaId, canal, c.celular, c.email)) {
            await this.prisma.carritoAbandonadoTienda.update({ where: { id: c.id }, data: { estado: 'BAJA' } });
            resumen.bajas++;
            continue;
          }
          // Red de seguridad: compró desde otro dispositivo sin pasar por alCrearPedido.
          const pedidoId = await this.pedidoPosterior(cfg.empresaId, c.celular, c.email, c.clienteTiendaId, c.actividadEn);
          if (pedidoId) {
            await this.prisma.carritoAbandonadoTienda.update({
              where: { id: c.id },
              data: { estado: c.recordatorios > 0 ? 'RECUPERADO' : 'COMPRADO', recuperadoEn: ahora, pedidoId },
            });
            resumen.comprados++;
            continue;
          }
          // Se reserva el envío antes de mandar: con dos réplicas solo una lo manda.
          const { count } = await this.prisma.carritoAbandonadoTienda.updateMany({
            where: { id: c.id, recordatorios: c.recordatorios, estado: { in: [...ACTIVOS] } },
            data: { recordatorios: c.recordatorios + 1, estado: 'RECORDADO', ultimoRecordatorioEn: ahora, ultimoError: null },
          });
          if (count !== 1) continue;
          const tienda = empresa.nombreComercial || empresa.razonSocial || 'la tienda';
          const lineas = sanearLineas(c.items);
          const texto = mensajeRecordatorio({
            tienda,
            nombre: c.nombre,
            productos: lineas.map((l) => (l.cantidad > 1 ? `${l.descripcion} x${l.cantidad}` : l.descripcion)),
            enlace: urlTienda(empresa.slugTienda, `/carrito/recuperar?c=${firmarEnlace('recuperar', c.id, cfg.empresaId, c.creadoEn)}`),
            enlaceBaja: urlTienda(empresa.slugTienda, `/baja?c=${firmarEnlace('baja', c.id, cfg.empresaId, c.creadoEn)}`),
            cupon: regalo,
            canal,
            segundo: c.recordatorios > 0,
          });
          const destino = canal === 'WHATSAPP' ? c.celular : c.email;
          const r = destino
            ? await this.envio.enviar(cfg.empresaId, canal, destino, { texto, asunto: `Tu carrito en ${tienda} te espera`, tienda })
            : { success: false, error: 'Sin contacto' };
          if (r.success) resumen.enviados++;
          else {
            resumen.fallidos++;
            // El intento cuenta (no se reintenta en bucle); queda el motivo para el panel.
            await this.prisma.carritoAbandonadoTienda.update({ where: { id: c.id }, data: { ultimoError: String(r.error ?? 'Error').slice(0, 300) } });
          }
        }
      }
      return resumen;
    } finally {
      this.corriendo = false;
    }
  }

  private async pedidoPosterior(
    empresaId: number,
    celular: string | null,
    email: string | null,
    clienteTiendaId: number | null,
    desde: Date,
  ): Promise<number | null> {
    const porCelular = celular ? Prisma.sql`RIGHT(regexp_replace("clienteTelefono", '[^0-9]', '', 'g'), 9) = ${celular}` : Prisma.sql`FALSE`;
    const porEmail = email ? Prisma.sql`lower(trim(COALESCE("clienteEmail", ''))) = ${email}` : Prisma.sql`FALSE`;
    const porCuenta = clienteTiendaId ? Prisma.sql`"clienteTiendaId" = ${clienteTiendaId}` : Prisma.sql`FALSE`;
    const filas = await this.prisma.$queryRaw<Array<{ id: number }>>`
      SELECT id FROM "PedidoTienda"
      WHERE "empresaId" = ${empresaId} AND "estado" <> 'CANCELADO' AND "creadoEn" >= ${desde}
        AND (${porCelular} OR ${porEmail} OR ${porCuenta})
      ORDER BY id DESC LIMIT 1`;
    return filas[0] ? Number(filas[0].id) : null;
  }

  // ── Panel ─────────────────────────────────────────────────────────────────

  async obtenerConfig(empresaId: number) {
    const [cfg, canales, cupones] = await Promise.all([
      this.prisma.configRetencionTienda.findUnique({ where: { empresaId } }),
      this.envio.canales(empresaId),
      this.prisma.cuponTienda.findMany({
        where: { empresaId, activo: true },
        select: { id: true, codigo: true, tipo: true, valor: true, montoMinimo: true, fechaInicio: true, fechaFin: true, activo: true },
        orderBy: { creadoEn: 'desc' },
        take: 100,
      }),
    ]);
    const ahora = new Date();
    return {
      carritoActivo: cfg?.carritoActivo ?? false,
      carritoHoras: cfg?.carritoHoras ?? HORAS_DEFECTO,
      carritoSegundo: cfg?.carritoSegundo ?? false,
      carritoCuponId: cfg?.carritoCuponId ?? null,
      canales,
      cupones: cupones.filter((c) => cuponVigente(c, ahora)).map((c) => ({ id: c.id, codigo: c.codigo, texto: textoCupon(c) })),
    };
  }

  async guardarConfig(empresaId: number, dto: ConfigCarritosDto) {
    if (dto.carritoCuponId) {
      const cupon = await this.prisma.cuponTienda.findFirst({ where: { id: dto.carritoCuponId, empresaId }, select: { id: true } });
      if (!cupon) throw new BadRequestException('El cupón no es de tu tienda.');
    }
    if (dto.carritoActivo) {
      const canales = await this.envio.canales(empresaId);
      if (!canales.whatsapp && !canales.email) {
        throw new BadRequestException('Conecta tu WhatsApp por QR (Configuración → WhatsApp) para enviar recordatorios.');
      }
    }
    const data = {
      carritoActivo: dto.carritoActivo,
      carritoHoras: Math.min(48, Math.max(1, Math.floor(dto.carritoHoras))),
      carritoSegundo: dto.carritoSegundo,
      carritoCuponId: dto.carritoCuponId ?? null,
    };
    await this.prisma.configRetencionTienda.upsert({ where: { empresaId }, create: { empresaId, ...data }, update: data });
    return this.obtenerConfig(empresaId);
  }

  async listar(empresaId: number, estado?: string) {
    const valido = ['PENDIENTE', 'RECORDADO', 'RECUPERADO', 'COMPRADO', 'BAJA', 'VENCIDO'].includes(String(estado));
    const filas = await this.prisma.carritoAbandonadoTienda.findMany({
      where: { empresaId, ...(valido ? { estado: estado as never } : {}) },
      orderBy: { actividadEn: 'desc' },
      take: 200,
    });
    const pedidos = await this.prisma.pedidoTienda.findMany({
      where: { empresaId, id: { in: filas.map((f) => f.pedidoId).filter((v): v is number => !!v) } },
      select: { id: true, codigoSeguimiento: true, total: true },
    });
    const porId = new Map(pedidos.map((p) => [p.id, p]));
    return filas.map((f) => {
      const p = f.pedidoId ? porId.get(f.pedidoId) : undefined;
      return {
        id: f.id,
        estado: f.estado,
        canal: f.canal,
        nombre: f.nombre,
        celular: f.celular,
        email: f.email,
        unidades: f.unidades,
        subtotal: Number(f.subtotal),
        productos: sanearLineas(f.items).map((l) => ({ descripcion: l.descripcion, cantidad: l.cantidad })),
        recordatorios: f.recordatorios,
        ultimoRecordatorioEn: f.ultimoRecordatorioEn,
        ultimoError: f.ultimoError,
        abiertoEn: f.abiertoEn,
        actividadEn: f.actividadEn,
        recuperadoEn: f.recuperadoEn,
        pedido: p ? { codigoSeguimiento: p.codigoSeguimiento, total: Number(p.total) } : null,
      };
    });
  }

  /** Números del panel (últimos 30 días por actividad). */
  async resumen(empresaId: number, ahora = new Date()) {
    const desde = new Date(ahora.getTime() - 30 * 86400_000);
    const grupos = await this.prisma.carritoAbandonadoTienda.groupBy({
      by: ['estado'],
      where: { empresaId, actividadEn: { gte: desde } },
      _count: { _all: true },
      _sum: { subtotal: true },
    });
    const recordados = await this.prisma.carritoAbandonadoTienda.count({ where: { empresaId, actividadEn: { gte: desde }, recordatorios: { gt: 0 } } });
    const recuperadosPedidos = await this.prisma.$queryRaw<Array<{ total: unknown }>>`
      SELECT COALESCE(SUM(p."total"), 0) AS total FROM "CarritoAbandonadoTienda" c
      JOIN "PedidoTienda" p ON p.id = c."pedidoId"
      WHERE c."empresaId" = ${empresaId} AND c."estado" = 'RECUPERADO' AND c."actividadEn" >= ${desde}`;
    const por = (e: string) => grupos.find((g) => g.estado === e);
    const recuperados = por('RECUPERADO')?._count._all ?? 0;
    const valorRecuperable = ['PENDIENTE', 'RECORDADO'].reduce((s, e) => s + Number(por(e)?._sum.subtotal ?? 0), 0);
    return {
      porEstado: Object.fromEntries(grupos.map((g) => [g.estado, g._count._all])),
      valorRecuperable: Math.round(valorRecuperable * 100) / 100,
      valorRecuperado: Math.round(Number(recuperadosPedidos[0]?.total ?? 0) * 100) / 100,
      recordados,
      recuperados,
      tasaRecuperacion: recordados ? Math.round((recuperados / recordados) * 1000) / 10 : 0,
    };
  }
}
