import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  etiquetaDeUsuario,
  nombreDeUsuario,
} from '../common/utils/nombre-usuario.util';
import { S3Service } from '../s3/s3.service';
import { EnvioDespachoService } from './envio-despacho.service';
import { EstadoDespacho } from './dto/envio-despacho.dto';
import {
  RegistrarEvidenciaDto,
  EntregasSinEvidenciaQueryDto,
  CompartirEvidenciasDto,
} from './dto/evidencia-entrega.dto';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { ModuleRef } from '@nestjs/core';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { avisoFotosParaVendedora } from './fotos-despacho-obligatorias';
import {
  ETAPA_DESPACHO,
  ETAPA_ENTREGA,
  EtapaEvidencia,
  etapaDeEvidencia,
  mensajeFotosDespacho,
} from './mensaje-fotos-despacho';

/**
 * D3 — la prueba de que el pedido llegó.
 *
 * El reclamo "no me llegó" aparece en todo negocio que reparte, y hasta ahora
 * se resolvía de palabra: el negocio reenvía el pedido y pierde el margen, o
 * discute y pierde al cliente. Con la foto y su hora se resuelve en un
 * mensaje, y la IA puede mandarla sin que nadie busque nada.
 */

/**
 * Hasta cuántas fotos por entrega y POR ETAPA: las del paquete antes de salir
 * no le quitan lugar a la prueba de entrega. Más de esto es acumular, no probar.
 */
const MAX_POR_ENTREGA = 6;
/** Fotos de celular moderno: 5 MB se queda corto y la subida falla sin más. */
export const MAX_BYTES_EVIDENCIA = 12 * 1024 * 1024;

/** Quién puede anular una evidencia. */
const ROLES_QUE_ANULAN = new Set(['ADMIN_SISTEMA', 'ADMIN_EMPRESA']);

export interface UsuarioQueRegistra {
  id?: number;
  nombre?: string;
  rol?: string;
}

/** Lo que recibe el panel al compartir: con `enviado: false` abre wa.me. */
export interface ResultadoCompartirFotos {
  enviado: boolean;
  medio: 'IMAGEN' | 'TEXTO';
  /** Fotos que le llegaron al cliente. */
  fotos: number;
  motivo?: string;
}

@Injectable()
export class EvidenciaEntregaService {
  private readonly logger = new Logger(EvidenciaEntregaService.name);

  constructor(
    private prisma: PrismaService,
    private s3: S3Service,
    private despachos: EnvioDespachoService,
    // Solo para compartir las fotos con el cliente; subirlas no lo necesita.
    @Optional() private whatsapp?: WhatsAppService,
    // Aviso a la vendedora al subir las fotos del paquete (fotos-despacho-obligatorias.ts).
    @Optional() private moduleRef?: ModuleRef,
  ) {}

  /**
   * Sube una o varias fotos y las deja colgadas del despacho.
   *
   * Aquí S3 NO es best-effort: si el archivo no quedó guardado, decir que sí
   * es peor que fallar — el negocio creería tener una prueba que no existe.
   */
  async registrar(
    comprobanteId: number,
    empresaId: number,
    archivos: Express.Multer.File[],
    dto: RegistrarEvidenciaDto,
    usuario: UsuarioQueRegistra,
  ) {
    if (!archivos?.length) {
      throw new BadRequestException('No se adjuntó ninguna foto.');
    }
    if (!this.s3.isEnabled()) {
      throw new BadRequestException(
        'El almacenamiento de archivos no está configurado: la evidencia no se puede guardar.',
      );
    }

    const despacho = await this.despachoDeEmpresa(comprobanteId, empresaId);
    const etapa = etapaDeEvidencia(dto.etapa);
    const yaTiene = await this.prisma.evidenciaEntrega.count({
      where: { despachoId: despacho.id, anuladaEn: null, etapa },
    });
    if (yaTiene + archivos.length > MAX_POR_ENTREGA) {
      throw new BadRequestException(
        etapa === ETAPA_DESPACHO
          ? `Este envío ya tiene ${yaTiene} foto(s) antes del despacho; el máximo es ${MAX_POR_ENTREGA}.`
          : `Esta entrega ya tiene ${yaTiene} evidencia(s); el máximo es ${MAX_POR_ENTREGA}.`,
      );
    }

    // El token no trae el nombre del usuario: se lee de la BD, porque una
    // evidencia que no dice quién la subió sirve a medias.
    const quien = etiquetaDeUsuario(
      usuario.nombre ?? (await nombreDeUsuario(this.prisma, usuario.id)),
      usuario.id,
    );
    const repartidorId = dto.repartidorId ?? despacho.repartidorId ?? null;
    const tomadaEn = dto.tomadaEn ? new Date(dto.tomadaEn) : new Date();
    if (Number.isNaN(tomadaEn.getTime())) {
      throw new BadRequestException('La fecha de la entrega no es válida.');
    }
    // Una entrega no puede estar fechada en el futuro: sería un dato que nadie
    // podría haber tomado todavía.
    if (tomadaEn.getTime() > Date.now() + 60_000) {
      throw new BadRequestException(
        'La fecha de la entrega no puede estar en el futuro.',
      );
    }

    const creadas: { id: number; url: string }[] = [];
    for (const archivo of archivos) {
      const key = this.s3.generateEvidenciaEntregaKey(
        empresaId,
        despacho.id,
        archivo.mimetype,
      );
      const url = await this.s3.uploadImage(
        archivo.buffer,
        key,
        archivo.mimetype,
      );
      const fila = await this.prisma.evidenciaEntrega.create({
        data: {
          despachoId: despacho.id,
          empresaId,
          url,
          tipo: (dto.tipo as never) ?? undefined,
          etapa,
          nota: dto.nota?.trim() || null,
          usuarioId: usuario.id ?? null,
          usuarioNombre: quien,
          repartidorId,
          tomadaEn,
        },
        select: { id: true, url: true },
      });
      creadas.push(fila);
    }

    if (etapa === ETAPA_DESPACHO && creadas.length > 0) {
      await this.avisarFotosALaVendedora(comprobanteId, empresaId, creadas.length, usuario.id, quien);
    }

    // Marcar entregado es opcional y explícito: subir la foto y dar por
    // entregado el pedido no son lo mismo (se puede estar documentando un
    // intento fallido o una entrega parcial).
    // La foto del paquete antes de salir NUNCA lo marca: todavía no salió.
    let despachoActualizado: unknown = null;
    if (
      etapa === ETAPA_ENTREGA &&
      dto.marcarEntregado &&
      despacho.estado !== EstadoDespacho.ENTREGADO
    ) {
      // Se delega en update() para que el cambio de estado pase por el mismo
      // camino de siempre: historial, aviso por WhatsApp al cliente y
      // sincronización del pedido de la tienda.
      despachoActualizado = await this.despachos.update(
        comprobanteId,
        empresaId,
        { estado: EstadoDespacho.ENTREGADO } as never,
        usuario.id,
      );
      await this.prisma.envioDespacho.update({
        where: { id: despacho.id },
        data: { entregadoEn: tomadaEn },
      });
    }

    return {
      registradas: creadas.length,
      evidencias: await this.listar(comprobanteId, empresaId),
      ...(despachoActualizado ? { despacho: despachoActualizado } : {}),
    };
  }

  /**
   * Las evidencias vigentes de una entrega, de la más antigua a la más nueva.
   * Sin `etapa` van todas (antes del despacho y de entrega), cada una con la suya.
   */
  async listar(
    comprobanteId: number,
    empresaId: number,
    etapa?: EtapaEvidencia,
  ) {
    const despacho = await this.despachoDeEmpresa(comprobanteId, empresaId);
    return this.prisma.evidenciaEntrega.findMany({
      where: {
        despachoId: despacho.id,
        anuladaEn: null,
        ...(etapa ? { etapa } : {}),
      },
      orderBy: { tomadaEn: 'asc' },
      select: {
        id: true,
        url: true,
        tipo: true,
        etapa: true,
        nota: true,
        tomadaEn: true,
        usuarioNombre: true,
        repartidorId: true,
      },
    });
  }

  /**
   * "Así sale tu pedido": le manda al cliente las fotos del paquete antes de
   * despacharlo, por el mismo WhatsApp de los avisos de despacho.
   *
   * Va un solo mensaje con los enlaces de las fotos. Nunca revienta por el
   * envío: con `enviado: false` el panel abre wa.me con el mismo mensaje.
   */
  async compartirConCliente(
    comprobanteId: number,
    empresaId: number,
    dto: CompartirEvidenciasDto,
    usuario: UsuarioQueRegistra,
  ): Promise<ResultadoCompartirFotos> {
    const despacho = await this.prisma.envioDespacho.findFirst({
      where: { comprobanteId, comprobante: { empresaId } },
      select: {
        id: true,
        estado: true,
        historial: true,
        celularDest: true,
        nombreDestinatario: true,
        transportista: true,
        agenciaTransporte: true,
        comprobante: {
          select: {
            serie: true,
            correlativo: true,
            cliente: { select: { nombre: true, telefono: true } },
          },
        },
      },
    });
    if (!despacho) {
      throw new NotFoundException(
        'No existe seguimiento de despacho para este comprobante.',
      );
    }
    const noSalio = (motivo: string): ResultadoCompartirFotos => ({
      enviado: false,
      medio: 'TEXTO',
      fotos: 0,
      motivo,
    });

    const fotos = await this.prisma.evidenciaEntrega.findMany({
      where: { despachoId: despacho.id, anuladaEn: null, etapa: ETAPA_DESPACHO },
      orderBy: { tomadaEn: 'asc' },
      take: MAX_POR_ENTREGA,
      select: { url: true },
    });
    const urls = fotos.map((f) => f.url).filter(Boolean);
    if (!urls.length) {
      return noSalio('Este envío todavía no tiene fotos antes del despacho.');
    }
    const telefono =
      String(dto.telefono ?? '').trim() ||
      String(despacho.celularDest ?? '').trim() ||
      String(despacho.comprobante?.cliente?.telefono ?? '').trim();
    if (telefono.replace(/\D/g, '').length < 9) {
      return noSalio('El envío no tiene el celular del cliente.');
    }
    if (!this.whatsapp) {
      return noSalio('El WhatsApp no está disponible.');
    }

    const c = despacho.comprobante;
    const datos = {
      documento: `${c.serie}-${String(c.correlativo).padStart(8, '0')}`,
      cliente: despacho.nombreDestinatario || c.cliente?.nombre,
      transportista: despacho.transportista,
      agenciaTransporte: despacho.agenciaTransporte,
      urls,
    };
    const conEnlaces = mensajeFotosDespacho(datos, true);

    // El WhatsApp del sistema solo manda texto: va un mensaje con los enlaces
    // de las fotos.
    const medio: 'IMAGEN' | 'TEXTO' = 'TEXTO';
    const llegaron = urls.length;
    try {
      const r = await this.whatsapp.enviarTexto(telefono, conEnlaces);
      if (!r.success) {
        return noSalio(r.error || 'No se pudo enviar el WhatsApp.');
      }
    } catch (e) {
      this.logger.warn(
        `Fotos del despacho ${despacho.id} no enviadas: ${e instanceof Error ? e.message : String(e)}`,
      );
      return noSalio('No se pudo enviar el WhatsApp.');
    }

    await this.anotarCompartido(despacho, comprobanteId, empresaId, telefono, {
      texto: conEnlaces,
      fotos: llegaron,
      usuario,
    });
    return { enviado: true, medio, fotos: llegaron };
  }

  /**
   * Deja constancia de que se le mandaron las fotos: una línea en el
   * historial del despacho (quién y cuándo) y el mensaje en el chat del bot.
   * No falla: las fotos ya le llegaron al cliente.
   */
  private async anotarCompartido(
    despacho: { id: number; estado: unknown; historial: unknown },
    comprobanteId: number,
    empresaId: number,
    telefono: string,
    d: { texto: string; fotos: number; usuario: UsuarioQueRegistra },
  ): Promise<void> {
    try {
      const quien = etiquetaDeUsuario(
        d.usuario.nombre ??
          (await nombreDeUsuario(this.prisma, d.usuario.id)),
        d.usuario.id,
      );
      await this.prisma.envioDespacho.update({
        where: { id: despacho.id },
        data: {
          historial: [
            ...(Array.isArray(despacho.historial)
              ? (despacho.historial as any[])
              : []),
            {
              // Mismo estado: es una nota, no un cambio de estado.
              estado: despacho.estado,
              fecha: new Date().toISOString(),
              nota: `Se enviaron al cliente ${d.fotos} foto(s) del pedido antes del despacho (${telefono.replace(/\D/g, '').slice(-9)}).`,
              ...(d.usuario.id && { usuarioId: d.usuario.id }),
              usuarioNombre: quien,
            },
          ],
        },
      });
    } catch (e) {
      this.logger.warn(
        `No se pudo anotar el envío de fotos del despacho ${despacho.id}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Anula una evidencia. No la borra: queda la fila con quién la anuló y
   * cuándo. Una prueba que cualquiera puede hacer desaparecer sin rastro no
   * prueba nada, así que esto es solo para administradores.
   */
  async anular(id: number, empresaId: number, usuario: UsuarioQueRegistra) {
    if (!ROLES_QUE_ANULAN.has(usuario.rol ?? '')) {
      throw new ForbiddenException(
        'Solo un administrador puede anular una evidencia de entrega.',
      );
    }
    const evidencia = await this.prisma.evidenciaEntrega.findFirst({
      where: { id, empresaId },
      select: { id: true, anuladaEn: true },
    });
    if (!evidencia) throw new NotFoundException('Evidencia no encontrada.');
    if (evidencia.anuladaEn) return { anulada: true };

    await this.prisma.evidenciaEntrega.update({
      where: { id },
      data: {
        anuladaEn: new Date(),
        anuladaPor: etiquetaDeUsuario(
          usuario.nombre ?? (await nombreDeUsuario(this.prisma, usuario.id)),
          usuario.id,
        ),
      },
    });
    // El archivo en S3 se deja: es el rastro de lo que se anuló.
    return { anulada: true };
  }

  /**
   * Entregas marcadas como ENTREGADO que no tienen ninguna foto.
   *
   * Es el hueco que importa: son exactamente los pedidos donde, si el cliente
   * reclama, el negocio no tiene nada que mostrar.
   */
  async entregasSinEvidencia(
    empresaId: number,
    q: EntregasSinEvidenciaQueryDto,
  ) {
    const rango =
      q.desde || q.hasta
        ? {
            ...(q.desde && { gte: new Date(`${q.desde}T00:00:00-05:00`) }),
            ...(q.hasta && { lte: new Date(`${q.hasta}T23:59:59-05:00`) }),
          }
        : undefined;

    const filas = await this.prisma.envioDespacho.findMany({
      where: {
        comprobante: { empresaId },
        estado: EstadoDespacho.ENTREGADO as never,
        // Solo cuenta la prueba de entrega: la foto del paquete antes de salir
        // no demuestra que llegó.
        evidencias: { none: { anuladaEn: null, etapa: ETAPA_ENTREGA } },
        ...(rango ? { OR: [{ entregadoEn: rango }, { creadoEn: rango }] } : {}),
      },
      orderBy: [{ entregadoEn: 'desc' }, { creadoEn: 'desc' }],
      take: 200,
      select: {
        id: true,
        comprobanteId: true,
        entregadoEn: true,
        creadoEn: true,
        transportista: true,
        distrito: true,
        montoCOD: true,
        repartidor: { select: { nombre: true } },
        comprobante: {
          select: {
            serie: true,
            correlativo: true,
            mtoImpVenta: true,
            cliente: { select: { nombre: true, telefono: true } },
          },
        },
      },
    });

    return {
      total: filas.length,
      // El monto en juego: lo que el negocio tendría que discutir sin pruebas.
      montoEnRiesgo: filas.reduce(
        (acc, f) => acc + Number(f.comprobante?.mtoImpVenta ?? 0),
        0,
      ),
      entregas: filas.map((f) => ({
        despachoId: f.id,
        comprobanteId: f.comprobanteId,
        comprobante: f.comprobante
          ? `${f.comprobante.serie}-${f.comprobante.correlativo}`
          : null,
        cliente: f.comprobante?.cliente?.nombre ?? null,
        telefono: f.comprobante?.cliente?.telefono ?? null,
        monto: Number(f.comprobante?.mtoImpVenta ?? 0),
        entregadoEn: f.entregadoEn ?? f.creadoEn,
        repartidor: f.repartidor?.nombre ?? f.transportista ?? null,
        distrito: f.distrito ?? null,
        contraentrega: Number(f.montoCOD ?? 0) > 0,
      })),
    };
  }

  /**
   * Con "Fotos del despacho obligatorias" (opción de la empresa): la vendedora
   * de la venta se entera de que el almacén ya subió las fotos del paquete. No
   * se avisa a quien las subió. Un fallo del aviso no tumba la subida.
   */
  private async avisarFotosALaVendedora(
    comprobanteId: number,
    empresaId: number,
    fotos: number,
    subidaPor: number | undefined,
    quien: string,
  ): Promise<void> {
    if (!(comprobanteId > 0)) return;
    try {
      const empresa = await this.prisma.empresa.findUnique({
        where: { id: empresaId },
        select: { fotosDespachoObligatorias: true },
      });
      if (!empresa?.fotosDespachoObligatorias) return;
      const comp = await this.prisma.comprobante.findFirst({
        where: { id: comprobanteId, empresaId },
        select: {
          serie: true,
          correlativo: true,
          usuarioId: true,
          vendedorCampoId: true,
          cliente: { select: { nombre: true } },
          // La nota de venta que salió de un pedido: la vendedora es la del pedido.
          comprobanteOrigen: { select: { usuarioId: true, vendedorCampoId: true } },
        },
      });
      if (!comp) return;
      const destinatarios = [
        ...new Set(
          [comp.vendedorCampoId ?? comp.usuarioId, comp.comprobanteOrigen?.vendedorCampoId ?? comp.comprobanteOrigen?.usuarioId]
            .filter((id): id is number => typeof id === 'number' && id > 0 && id !== subidaPor),
        ),
      ];
      if (!destinatarios.length) return;
      const documento = `${comp.serie}-${String(comp.correlativo).padStart(8, '0')}`;
      const { titulo, mensaje } = avisoFotosParaVendedora({
        documento,
        cliente: comp.cliente?.nombre,
        fotos,
        quien: /^usuario #/.test(quien) ? null : quien,
      });
      const notificaciones = this.moduleRef?.get(NotificacionesService, { strict: false });
      for (const usuarioId of destinatarios) {
        await notificaciones?.crearNotificacion({
          usuarioId,
          empresaId,
          tipo: 'INFO',
          titulo,
          mensaje,
          metaData: { tipo: 'FOTOS_DESPACHO', comprobanteId, fotos } as never,
        });
      }
    } catch (e) {
      this.logger.warn(`No se pudo avisar las fotos del despacho de ${comprobanteId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async despachoDeEmpresa(comprobanteId: number, empresaId: number) {
    const despacho = await this.prisma.envioDespacho.findFirst({
      where: { comprobanteId, comprobante: { empresaId } },
      select: { id: true, estado: true, repartidorId: true },
    });
    if (!despacho) {
      throw new NotFoundException(
        'No existe seguimiento de despacho para este comprobante.',
      );
    }
    return despacho;
  }
}
