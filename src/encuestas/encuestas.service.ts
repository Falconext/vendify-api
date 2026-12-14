import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { S3Service } from '../s3/s3.service';
import { PdfGeneratorService } from '../comprobante/pdf-generator.service';
import {
  exportarTabla,
  type ArchivoExportado,
  type FormatoExport,
} from '../common/export/exportar-tabla';
import {
  ESTADOS_NO_ENCUESTABLES,
  MENSAJE_ENCUESTA_POR_DEFECTO,
  TIPOS_ENCUESTABLES,
  celularValido,
  encuestaDeLaCadena,
  encuestaVigente,
  esRespuestaBaja,
  expiraEncuesta,
  mensajeEncuesta,
  motivoNoEncuestable,
  normalizarMensajeConfig,
  nuevoTokenEncuesta,
  primerNombre,
  rangoDeFechas,
  referenciaDe,
  resumirEncuestas,
  telefonoDeLaVenta,
  urlBaseEncuesta,
  urlEncuesta,
  validarRespuesta,
  vendedorDeLaVenta,
  type RespuestaEntrada,
  type VentaParaEncuesta,
} from './encuesta-venta';

const SOLO_ENCUESTA = { select: { id: true } } as const;

/** Lo que `encuesta-venta.ts` necesita de una venta. */
const VENTA_PARA_ENCUESTA = {
  id: true,
  empresaId: true,
  sedeId: true,
  tipoDoc: true,
  serie: true,
  correlativo: true,
  estadoEnvioSunat: true,
  fechaEmision: true,
  creadoEn: true,
  usuarioId: true,
  vendedorCampoId: true,
  vendedorCampoNombre: true,
  clienteId: true,
  usuario: { select: { nombre: true } },
  cliente: { select: { nombre: true, telefono: true } },
  encuesta: SOLO_ENCUESTA,
  comprobanteOrigen: {
    select: {
      usuarioId: true,
      vendedorCampoId: true,
      vendedorCampoNombre: true,
      usuario: { select: { nombre: true } },
      encuesta: SOLO_ENCUESTA,
    },
  },
  origenesExtra: { select: { origen: { select: { encuesta: SOLO_ENCUESTA } } } },
  comprobantesDerivados: { select: { estadoEnvioSunat: true, encuesta: SOLO_ENCUESTA } },
  consolidadoEn: {
    select: { formal: { select: { estadoEnvioSunat: true, encuesta: SOLO_ENCUESTA } } },
  },
  envioDespacho: { select: { estado: true, celularDest: true } },
  despachoAgrupado: { select: { despacho: { select: { estado: true, celularDest: true } } } },
} as const;

type VentaConEncuesta = VentaParaEncuesta & {
  id: number;
  empresaId: number;
  sedeId: number | null;
  serie: string;
  correlativo: number;
  clienteId: number | null;
};

const EMPRESA_PARA_MENSAJE = {
  id: true,
  razonSocial: true,
  nombreComercial: true,
  brand: true,
  encuestaMensaje: true,
} as const;

type EmpresaParaMensaje = {
  id: number;
  razonSocial: string;
  nombreComercial: string | null;
  brand?: string | null;
  encuestaMensaje: string | null;
};

const nombreEmpresa = (e: { nombreComercial?: string | null; razonSocial?: string | null }) =>
  e.nombreComercial?.trim() || e.razonSocial?.trim() || '';

const ENCUESTA_LISTADO = {
  id: true,
  comprobanteId: true,
  clienteNombre: true,
  vendedorId: true,
  vendedorNombre: true,
  envioEstado: true,
  enviadaEn: true,
  notaAsesor: true,
  notaExperiencia: true,
  comentario: true,
  respondidaEn: true,
  creadoEn: true,
  comprobante: { select: { serie: true, correlativo: true, fechaEmision: true } },
} as const;

export interface FiltrosEncuestas {
  desde?: string;
  hasta?: string;
  sedeId?: string | number;
  vendedorId?: string | number;
  estado?: string;
  notaMax?: string | number;
  page?: string | number;
  limit?: string | number;
}

const entero = (v: unknown): number | undefined => {
  const n = Number(v);
  return v !== undefined && v !== null && v !== '' && Number.isInteger(n) && n > 0 ? n : undefined;
};

/** Ver `encuesta-venta.ts`. */
@Injectable()
export class EncuestasService {
  private readonly logger = new Logger(EncuestasService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly notificaciones?: NotificacionesService,
    @Optional() private readonly s3?: S3Service,
    @Optional() private readonly pdf?: PdfGeneratorService,
  ) {}

  // ── Configuración ─────────────────────────────────────────────────────────

  async config(empresaId: number) {
    const e = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { encuestaActiva: true, encuestaDesde: true, encuestaMensaje: true },
    });
    if (!e) throw new NotFoundException('Empresa no encontrada.');
    return {
      activa: e.encuestaActiva,
      desde: e.encuestaDesde,
      mensaje: e.encuestaMensaje ?? MENSAJE_ENCUESTA_POR_DEFECTO,
      mensajePorDefecto: MENSAJE_ENCUESTA_POR_DEFECTO,
      mensajePropio: !!e.encuestaMensaje,
      // Aquí no hay WhatsApp del negocio por QR: la encuesta se comparte con
      // su enlace desde la venta (ver `enlace`), no sale sola.
      whatsappConectado: false,
    };
  }

  /**
   * Al pasar a activa se sella `encuestaDesde = ahora`: también al
   * REactivar. Si conservara la fecha vieja, prender de nuevo después de un
   * mes apagado le mandaría la encuesta a ventas de hace tres días que el
   * negocio nunca quiso encuestar.
   */
  async guardarConfig(
    empresaId: number,
    body: { activa?: unknown; mensaje?: unknown } | null | undefined,
    ahora: Date = new Date(),
  ) {
    const actual = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { encuestaActiva: true, encuestaDesde: true },
    });
    if (!actual) throw new NotFoundException('Empresa no encontrada.');

    const data: Prisma.EmpresaUpdateInput = {};
    if (body?.activa !== undefined) {
      if (typeof body.activa !== 'boolean') {
        throw new BadRequestException('"activa" debe ser verdadero o falso.');
      }
      data.encuestaActiva = body.activa;
      if (body.activa && (!actual.encuestaActiva || !actual.encuestaDesde)) {
        data.encuestaDesde = ahora;
      }
    }
    if (body?.mensaje !== undefined) {
      data.encuestaMensaje = normalizarMensajeConfig(body.mensaje);
    }
    if (Object.keys(data).length) {
      await this.prisma.empresa.update({ where: { id: empresaId }, data });
    }
    return this.config(empresaId);
  }

  // ── Crear / enlace manual ─────────────────────────────────────────────────

  private datosDeFila(v: VentaConEncuesta, ahora: Date) {
    const vendedor = vendedorDeLaVenta(v);
    return {
      empresaId: v.empresaId,
      comprobanteId: v.id,
      clienteId: v.clienteId,
      clienteNombre: v.cliente?.nombre?.trim() || null,
      vendedorId: vendedor.id,
      vendedorNombre: vendedor.nombre,
      sedeId: v.sedeId,
      token: nuevoTokenEncuesta(),
      telefono: telefonoDeLaVenta(v),
      expiraEn: expiraEncuesta(ahora),
    };
  }

  /** El vendedor de campo puede venir sin nombre copiado: se busca una vez. */
  private async conNombreDeVendedor<T extends { vendedorId: number | null; vendedorNombre: string | null; empresaId: number }>(
    data: T,
  ): Promise<T> {
    if (data.vendedorId == null || data.vendedorNombre) return data;
    const u = await this.prisma.usuario.findFirst({
      where: { id: data.vendedorId, empresaId: data.empresaId },
      select: { nombre: true },
    });
    return { ...data, vendedorNombre: u?.nombre?.trim() || null };
  }

  /**
   * Envío manual: crea (o reutiliza) la encuesta y devuelve el mensaje listo
   * para `wa.me`. Funciona aunque el envío automático esté apagado: mandarla a
   * mano es una decisión de quien la manda.
   *
   * Idempotente, como el enlace del repartidor: un token nuevo dejaría muerto
   * el enlace que el cliente ya tiene en su chat. Y una por cadena: pedirla
   * sobre la boleta de una nota ya encuestada devuelve la de la nota.
   */
  async enlace(comprobanteId: number, empresaId: number, ahora: Date = new Date()) {
    const venta = (await this.prisma.comprobante.findFirst({
      where: { id: comprobanteId, empresaId },
      select: VENTA_PARA_ENCUESTA,
    })) as VentaConEncuesta | null;
    if (!venta) throw new NotFoundException('Comprobante no encontrado.');
    const motivo = motivoNoEncuestable(venta);
    if (motivo) throw new BadRequestException(motivo);

    const empresa = (await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: EMPRESA_PARA_MENSAJE,
    })) as EmpresaParaMensaje | null;
    if (!empresa) throw new NotFoundException('Empresa no encontrada.');

    const existenteId = encuestaDeLaCadena(venta);
    let encuesta = existenteId
      ? await this.prisma.encuestaVenta.findFirst({ where: { id: existenteId, empresaId } })
      : null;

    if (!encuesta) {
      const data = await this.conNombreDeVendedor(this.datosDeFila(venta, ahora));
      try {
        encuesta = await this.prisma.encuestaVenta.create({
          data: { ...data, envioEstado: 'MANUAL', enviadaEn: ahora },
        });
      } catch (e: any) {
        // Dos clics a la vez (o el cron en ese instante): gana la que ya está.
        if (e?.code !== 'P2002') throw e;
        encuesta = await this.prisma.encuestaVenta.findUnique({ where: { comprobanteId } });
        if (!encuesta) throw e;
      }
    } else if (!encuesta.respondidaEn) {
      // Reenviarla le da 30 días más y deja constancia de que salió a mano
      // (si el automático había fallado, ya no figura como error).
      const yaSalio = encuesta.envioEstado === 'ENVIADA' || encuesta.envioEstado === 'MANUAL';
      encuesta = await this.prisma.encuestaVenta.update({
        where: { id: encuesta.id },
        data: {
          expiraEn: expiraEncuesta(ahora),
          ...(yaSalio ? {} : { envioEstado: 'MANUAL', envioError: null, enviadaEn: ahora }),
        },
      });
    }

    const url = urlEncuesta(urlBaseEncuesta(empresa), encuesta.token);
    return {
      token: encuesta.token,
      url,
      telefono: encuesta.telefono ?? telefonoDeLaVenta(venta),
      mensaje: mensajeEncuesta(empresa.encuestaMensaje, {
        nombre: encuesta.clienteNombre,
        empresa: nombreEmpresa(empresa),
        asesor: encuesta.vendedorNombre,
        enlace: url,
      }),
      respondida: !!encuesta.respondidaEn,
    };
  }

  // ── Página pública ────────────────────────────────────────────────────────

  private async porToken(token: string, ahora: Date) {
    // Un token real mide 43 caracteres; lo demás ni llega a la base.
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
    const e = await this.prisma.encuestaVenta.findUnique({
      where: { token },
      select: {
        id: true,
        empresaId: true,
        comprobanteId: true,
        clienteNombre: true,
        vendedorId: true,
        vendedorNombre: true,
        respondidaEn: true,
        expiraEn: true,
        comprobante: { select: { serie: true, correlativo: true } },
      },
    });
    return encuestaVigente(e, ahora) ? e : null;
  }

  private async logoPublico(logo: string | null | undefined): Promise<string | null> {
    if (!logo) return null;
    try {
      const idx = logo.indexOf('amazonaws.com/');
      if (idx === -1 || !this.s3) return logo;
      const key = logo.substring(idx + 'amazonaws.com/'.length);
      return key ? (await this.s3.getSignedGetUrl(key, 3600)) || logo : logo;
    } catch {
      return logo;
    }
  }

  /**
   * Lo que ve el cliente al abrir el enlace: de quién es la encuesta y por
   * qué compra. Nada más: ni ids, ni montos, ni su teléfono; el enlace puede
   * reenviarse. Null = inválido o vencido (el controlador da el mismo 404).
   */
  async verPorToken(token: string, ahora: Date = new Date()) {
    const e = await this.porToken(token, ahora);
    if (!e) return null;
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: e.empresaId },
      select: { razonSocial: true, nombreComercial: true, logo: true },
    });
    return {
      empresa: {
        nombre: empresa ? nombreEmpresa(empresa) : '',
        logo: await this.logoPublico(empresa?.logo),
      },
      asesor: e.vendedorNombre?.trim() || null,
      cliente: primerNombre(e.clienteNombre) || null,
      referencia: referenciaDe(e.comprobante),
      respondida: !!e.respondidaEn,
    };
  }

  /**
   * Guarda la respuesta. Se responde una sola vez: el `updateMany` con
   * `respondidaEn: null` hace que de dos envíos a la vez gane uno solo.
   */
  async responderPorToken(token: string, body: RespuestaEntrada, ahora: Date = new Date()) {
    const e = await this.porToken(token, ahora);
    if (!e) return null;
    if (e.respondidaEn) throw new ConflictException('Ya recibimos tu respuesta');
    const r = validarRespuesta(body);
    const { count } = await this.prisma.encuestaVenta.updateMany({
      where: { id: e.id, respondidaEn: null },
      data: { ...r, respondidaEn: ahora },
    });
    if (!count) throw new ConflictException('Ya recibimos tu respuesta');

    if (esRespuestaBaja(r)) {
      // El aviso jamás rompe la respuesta del cliente.
      try {
        const ref = referenciaDe(e.comprobante);
        await this.notificaciones?.notificarAdminsEmpresa({
          empresaId: e.empresaId,
          tipo: 'WARNING',
          titulo: 'Encuesta con nota baja',
          mensaje:
            `${e.clienteNombre?.trim() || 'Un cliente'} calificó la venta ${ref}` +
            `${e.vendedorNombre ? ` (asesor ${e.vendedorNombre})` : ''}: ` +
            `asesor ${r.notaAsesor}/5, experiencia ${r.notaExperiencia}/5.` +
            `${r.comentario ? ` "${r.comentario.slice(0, 160)}"` : ''}`,
          metaData: {
            tipo: 'ENCUESTA_BAJA',
            encuestaId: e.id,
            comprobanteId: e.comprobanteId,
            vendedorId: e.vendedorId,
            notaAsesor: r.notaAsesor,
            notaExperiencia: r.notaExperiencia,
          },
        });
      } catch (err: any) {
        this.logger.warn(`Encuesta ${e.id}: no se pudo avisar la nota baja: ${err?.message}`);
      }
    }
    return { ok: true };
  }

  // ── Reportes ──────────────────────────────────────────────────────────────

  private whereDe(empresaId: number, f: FiltrosEncuestas): Prisma.EncuestaVentaWhereInput {
    const rango = rangoDeFechas(f.desde, f.hasta);
    const sedeId = entero(f.sedeId);
    const vendedorId = entero(f.vendedorId);
    const notaMax = entero(f.notaMax);
    const estado = String(f.estado ?? 'TODAS').toUpperCase();
    return {
      empresaId,
      ...(Object.keys(rango).length ? { creadoEn: rango } : {}),
      ...(sedeId ? { sedeId } : {}),
      ...(vendedorId ? { vendedorId } : {}),
      ...(estado === 'RESPONDIDA' ? { respondidaEn: { not: null } } : {}),
      ...(estado === 'PENDIENTE' ? { respondidaEn: null } : {}),
      // "Con nota hasta N": en cualquiera de las dos preguntas.
      ...(notaMax
        ? {
            respondidaEn: { not: null },
            OR: [{ notaAsesor: { lte: notaMax } }, { notaExperiencia: { lte: notaMax } }],
          }
        : {}),
    };
  }

  async resumen(empresaId: number, f: FiltrosEncuestas) {
    const filas = await this.prisma.encuestaVenta.findMany({
      where: this.whereDe(empresaId, { desde: f.desde, hasta: f.hasta, sedeId: f.sedeId, vendedorId: f.vendedorId }),
      select: {
        vendedorId: true,
        vendedorNombre: true,
        envioEstado: true,
        notaAsesor: true,
        notaExperiencia: true,
        respondidaEn: true,
      },
    });
    return resumirEncuestas(filas);
  }

  private aFila(e: Prisma.EncuestaVentaGetPayload<{ select: typeof ENCUESTA_LISTADO }>) {
    return {
      id: e.id,
      comprobanteId: e.comprobanteId,
      referencia: referenciaDe(e.comprobante),
      fecha: e.comprobante.fechaEmision,
      cliente: e.clienteNombre,
      vendedor: e.vendedorNombre,
      vendedorId: e.vendedorId,
      envioEstado: e.envioEstado,
      enviadaEn: e.enviadaEn,
      notaAsesor: e.notaAsesor,
      notaExperiencia: e.notaExperiencia,
      comentario: e.comentario,
      respondidaEn: e.respondidaEn,
    };
  }

  async listar(empresaId: number, f: FiltrosEncuestas) {
    const where = this.whereDe(empresaId, f);
    const page = entero(f.page) ?? 1;
    const limit = Math.min(entero(f.limit) ?? 20, 100);
    const [total, filas] = await Promise.all([
      this.prisma.encuestaVenta.count({ where }),
      this.prisma.encuestaVenta.findMany({
        where,
        select: ENCUESTA_LISTADO,
        orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return {
      data: filas.map((e) => this.aFila(e)),
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  /** Excel (dos hojas) o PDF (dos secciones): por asesor y detalle. */
  async exportar(
    empresaId: number,
    f: FiltrosEncuestas,
    formato: FormatoExport,
  ): Promise<ArchivoExportado> {
    const filtros = { desde: f.desde, hasta: f.hasta, sedeId: f.sedeId, vendedorId: f.vendedorId };
    const [empresa, resumen, detalle] = await Promise.all([
      this.prisma.empresa.findUnique({
        where: { id: empresaId },
        select: { razonSocial: true, nombreComercial: true, ruc: true },
      }),
      this.resumen(empresaId, filtros),
      this.prisma.encuestaVenta.findMany({
        where: this.whereDe(empresaId, filtros),
        select: ENCUESTA_LISTADO,
        orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
        take: 20000,
      }),
    ]);
    const subtitulo =
      [f.desde ? `Desde ${f.desde}` : '', f.hasta ? `hasta ${f.hasta}` : ''].filter(Boolean).join(' ') ||
      'Todas las fechas';
    const ENVIO: Record<string, string> = {
      ENVIADA: 'Enviada',
      MANUAL: 'Enviada a mano',
      PENDIENTE: 'Pendiente',
      SIN_NUMERO: 'Sin celular',
      ERROR: 'No se pudo enviar',
    };

    return exportarTabla(
      {
        formato,
        empresa: empresa ? { nombre: nombreEmpresa(empresa), ruc: empresa.ruc } : null,
        titulo: 'Encuestas de satisfacción · por asesor',
        hoja: 'Por asesor',
        subtitulo,
        columnas: [
          { clave: 'nombre', titulo: 'Asesor', ancho: 30 },
          { clave: 'enviadas', titulo: 'Enviadas', ancho: 12, tipo: 'numero' },
          { clave: 'respondidas', titulo: 'Respondidas', ancho: 13, tipo: 'numero' },
          { clave: 'tasa', titulo: '% respuesta', ancho: 13, tipo: 'numero' },
          { clave: 'promedioAsesor', titulo: 'Nota asesor', ancho: 13, tipo: 'numero' },
          { clave: 'promedioExperiencia', titulo: 'Nota experiencia', ancho: 16, tipo: 'numero' },
          { clave: 'bajas', titulo: 'Notas bajas (≤2)', ancho: 16, tipo: 'numero' },
        ],
        filas: resumen.porVendedor.map((v) => ({
          ...v,
          tasa: v.enviadas ? Math.round((v.respondidas / v.enviadas) * 1000) / 10 : 0,
        })),
        totales: {
          enviadas: resumen.enviadas,
          respondidas: resumen.respondidas,
          tasa: resumen.tasaRespuesta,
          promedioAsesor: resumen.promedioAsesor ?? '',
          promedioExperiencia: resumen.promedioExperiencia ?? '',
          bajas: resumen.porVendedor.reduce((s, v) => s + v.bajas, 0),
        },
        secciones: [
          {
            titulo: 'Encuestas de satisfacción · detalle',
            hoja: 'Detalle',
            subtitulo,
            columnas: [
              { clave: 'referencia', titulo: 'Venta', ancho: 16 },
              { clave: 'fecha', titulo: 'Fecha venta', ancho: 12, tipo: 'fecha' },
              { clave: 'cliente', titulo: 'Cliente', ancho: 28 },
              { clave: 'vendedor', titulo: 'Asesor', ancho: 22 },
              { clave: 'envio', titulo: 'Envío', ancho: 16 },
              { clave: 'enviadaEn', titulo: 'Enviada', ancho: 16, tipo: 'fechaHora' },
              { clave: 'notaAsesor', titulo: 'Nota asesor', ancho: 11, tipo: 'numero' },
              { clave: 'notaExperiencia', titulo: 'Nota exp.', ancho: 11, tipo: 'numero' },
              { clave: 'comentario', titulo: 'Comentario', ancho: 40 },
              { clave: 'respondidaEn', titulo: 'Respondida', ancho: 16, tipo: 'fechaHora' },
            ],
            filas: detalle.map((e) => {
              const fila = this.aFila(e);
              return { ...fila, envio: ENVIO[fila.envioEstado] ?? fila.envioEstado };
            }),
          },
        ],
      },
      this.pdf,
    );
  }
}
