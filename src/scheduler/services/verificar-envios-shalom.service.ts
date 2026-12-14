import { Injectable, Logger } from '@nestjs/common';
import { EstadoDespacho } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ShalomService } from '../../shalom/shalom.service';
import { NotificacionesService } from '../../notificaciones/notificaciones.service';
import { EnvioDespachoService } from '../../envio-despacho/envio-despacho.service';
import { etiquetaEtapaShalom, ShalomEstado } from '../../shalom/shalom.util';
import { trackingShalomDesdeMathyu } from '../../common/couriers/mathyu.client';
import { EventoMathyu, eventosEnSnapshot } from '../../common/couriers/mathyu-webhook';

// Couriers Shalom que se rastrean automáticamente.
const SHALOM_COURIERS = ['SHALOM_PRO', 'SHALOM_COD'];
// Máximo de envíos por corrida: el scraper de Shalom es frágil, no conviene
// dispararle decenas de consultas de golpe.
const MAX_POR_CORRIDA = 40;
// Pausa entre consultas. Mathyu da 60 consultas por minuto por clave y esa
// cuota la comparten el modal de rastreo y los demás usos de Shalom: con 350 ms
// la corrida sola pedía ~3 por segundo y las últimas volvían con 429.
// Shalom admite ~20 búsquedas por minuto (Mathyu, 25-11): a 1,1 s las de
// pasada la 30.ª volvían con "Too many requests".
const PAUSA_ENTRE_MS = 3500;
// Con webhook, una guía suscrita igual se revisa una vez al día de respaldo.
const HORAS_RESPALDO_SUSCRITOS = 24;
// Con webhook la suscripción corre cada 5 min con pocas guías: Shalom admite
// ~20 búsquedas por minuto y la cuota la comparten el modal y Mathyu, así que
// 40 de golpe cada 30 min se cortaba a las ~5 (producción, 27-11).
const MAX_SUSCRIBIR = 8;
const MAX_RESPALDO = 2;
// Una guía que Shalom no encuentra vuelve a intentarse recién después de esto.
const HORAS_REINTENTO_SUSCRIPCION = 3;

const SELECT_ENVIO = {
  id: true,
  nroOrden: true,
  claveOrden: true,
  estado: true,
  agenciaDestino: true,
  mathyuSuscritoEn: true,
  mathyuIntentoEn: true,
  comprobante: {
    select: { id: true, serie: true, correlativo: true, empresaId: true },
  },
} as const;
// Un envío de Shalom llega en días. Pasado este plazo Shalom ya no encuentra la
// guía ("No se encontró la guía con esa clave") y la consulta solo gasta cuota.
const DIAS_MAX_RASTREO = 45;

/** ¿El courier dijo que nos pasamos de consultas? Seguir solo empeora. */
export function esLimiteDeConsultas(err: any): boolean {
  const status = err?.mathyuStatus ?? err?.shalomStatus ?? err?.getStatus?.() ?? err?.status;
  // Mathyu avisa "Hay muchos rastreos de Shalom en cola" cuando la fila de
  // Shalom (~20 por minuto) está llena: seguir solo gasta intentos.
  return Number(status) === 429 || /too many requests|muchos rastreos|en cola/i.test(String(err?.message ?? ''));
}

// Mapa etapa Shalom → estado del despacho en el panel. `registrado` es demasiado
// temprano (aún no se movió el paquete) → no cambia el panel.
const ETAPA_A_DESPACHO: Record<ShalomEstado, EstadoDespacho | null> = {
  registrado: null,
  origen: EstadoDespacho.EN_CAMINO,
  transito: EstadoDespacho.EN_CAMINO,
  destino: EstadoDespacho.EN_AGENCIA,
  entregado: EstadoDespacho.ENTREGADO,
};

// Orden de avance: solo se actualiza el panel HACIA ADELANTE (nunca se retrocede
// un estado puesto a mano, ni se toca un DEVUELTO).
const RANK_DESPACHO: Record<string, number> = {
  [EstadoDespacho.PREPARANDO]: 0,
  // Interno (rótulo impreso): el rastreo lo sigue moviendo hacia adelante.
  [EstadoDespacho.CONFIRMADO]: 0,
  [EstadoDespacho.EN_CAMINO]: 1,
  [EstadoDespacho.EN_AGENCIA]: 2,
  [EstadoDespacho.EN_DESTINO]: 2,
  [EstadoDespacho.ENTREGADO]: 3,
  [EstadoDespacho.DEVUELTO]: 99, // no auto-cambiar un devuelto
};

@Injectable()
export class VerificarEnviosShalomService {
  private readonly logger = new Logger(VerificarEnviosShalomService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly shalom: ShalomService,
    private readonly notificaciones: NotificacionesService,
    private readonly envioDespacho: EnvioDespachoService,
  ) {}

  /**
   * Con el webhook de Mathyu configurado los cambios llegan solos
   * (`procesarEventoMathyu`) y esta corrida queda para suscribir las guías
   * nuevas y, de respaldo, revisar una vez al día las ya suscritas: Mathyu deja
   * de vigilar sin avisar a los 60 días o tras 20 errores seguidos.
   */
  private webhookActivo(): boolean {
    return Boolean(process.env.MATHYU_WEBHOOK_SECRET);
  }

  /**
   * Recorre los envíos Shalom NO entregados, refresca su tracking y — cuando el
   * paquete avanza de etapa — actualiza automáticamente el estado del despacho en
   * el panel (EN_CAMINO / EN_AGENCIA / ENTREGADO). Reusa `EnvioDespachoService.update`
   * para heredar el mismo comportamiento del cambio manual: historial, aviso por
   * WhatsApp al cliente y sincronización con el pedido de tienda. Corre cada ~30 min.
   */
  async execute(): Promise<void> {
    // Con webhook, la suscripción va por su cuenta (suscribirPendientes).
    if (this.webhookActivo()) return;
    const envios = await this.prisma.envioDespacho.findMany({
      where: {
        ...this.filtroEnCurso(),
        // Orden y clave tienen que venir CON CONTENIDO. Un despacho de Shalom
        // se crea antes de generar la guía, así que estos campos quedan en
        // cadena vacía hasta que el empresario la emite — y `not: null` las
        // dejaba pasar. Como esas consultas fallan siempre y nunca graban
        // `shalomSyncAt`, el `orderBy` de "nunca sincronizados primero" las
        // devolvía una y otra vez: coparon las plazas de cada corrida y los
        // envíos con datos buenos dejaron de revisarse.
        AND: [
          { nroOrden: { not: null } },
          { nroOrden: { not: '' } },
          { claveOrden: { not: null } },
          { claveOrden: { not: '' } },
        ],
        creadoEn: { gte: new Date(Date.now() - DIAS_MAX_RASTREO * 24 * 3600_000) },
      },
      take: MAX_POR_CORRIDA,
      // Los nunca sincronizados (null) primero, luego los más antiguos.
      orderBy: { shalomSyncAt: { sort: 'asc', nulls: 'first' } },
      select: SELECT_ENVIO,
    });

    if (!envios.length) return;
    this.logger.log(`[Shalom] Verificando ${envios.length} envío(s) en curso…`);

    let cambios = 0;
    for (const envio of envios) {
      try {
        // Refresca los campos shalom* (para la caché del modal de tracking).
        const { derivado } = await this.shalom.sincronizarEnvio(
          envio.id,
          envio.nroOrden!,
          envio.claveOrden!,
          envio.comprobante?.empresaId,
        );
        if (await this.aplicarEtapa(envio, derivado.estado)) cambios++;
      } catch (err: any) {
        if (esLimiteDeConsultas(err)) {
          // Los que faltan siguen primeros en la cola (no grabaron shalomSyncAt).
          this.logger.warn(
            `[Shalom] Cuota de consultas agotada en el envío ${envio.id}: el resto sigue en la próxima corrida.`,
          );
          break;
        }
        this.logger.warn(
          `[Shalom] Envío ${envio.id} (orden ${envio.nroOrden}) no se pudo actualizar: ${err?.message}`,
        );
        // Una guía que Shalom no encuentra (clave mal escrita, guía anulada)
        // falla en cada corrida y, sin `shalomSyncAt`, volvía a quedar primera
        // en la cola: desde que el rastreo va por Mathyu (20-11) esos 4xx
        // coparon las plazas y los envíos buenos dejaron de revisarse, así que
        // el "ya llegó a la agencia" no salía (i-Touch, 25-11). Se manda al
        // final de la cola para que la próxima corrida mire a los demás.
        await this.prisma.envioDespacho
          .update({ where: { id: envio.id }, data: { shalomSyncAt: new Date() } })
          .catch(() => undefined);
      }
      await new Promise((r) => setTimeout(r, PAUSA_ENTRE_MS));
    }

    if (cambios)
      this.logger.log(`[Shalom] ${cambios} pedido(s) actualizados automáticamente.`);
  }

  /**
   * Con el webhook activo (cada 5 min): suscribe en Mathyu las guías que aún
   * no lo están, las más nuevas primero, y revisa de respaldo un par de las ya
   * suscritas que llevan un día sin noticias. Antes el orden era "última
   * consulta" y abrir el modal de rastreo actualizaba esa fecha: la guía que
   * el negocio miraba seguido quedaba siempre al final (i-Touch, 27-11). Una
   * guía que falla espera HORAS_REINTENTO_SUSCRIPCION (mathyuIntentoEn).
   */
  async suscribirPendientes(): Promise<void> {
    if (!this.webhookActivo()) return;
    const ahora = Date.now();
    const base = {
      ...this.filtroEnCurso(),
      creadoEn: { gte: new Date(ahora - DIAS_MAX_RASTREO * 24 * 3600_000) },
    };
    const conDatos = [
      { nroOrden: { not: null } },
      { nroOrden: { not: '' } },
      { claveOrden: { not: null } },
      { claveOrden: { not: '' } },
    ];
    const porSuscribir = await this.prisma.envioDespacho.findMany({
      where: {
        ...base,
        mathyuSuscritoEn: null,
        AND: [
          ...conDatos,
          {
            OR: [
              { mathyuIntentoEn: null },
              { mathyuIntentoEn: { lt: new Date(ahora - HORAS_REINTENTO_SUSCRIPCION * 3600_000) } },
            ],
          },
        ],
      },
      take: MAX_SUSCRIBIR,
      orderBy: { creadoEn: 'desc' },
      select: SELECT_ENVIO,
    });
    const respaldo = await this.prisma.envioDespacho.findMany({
      where: {
        ...base,
        mathyuSuscritoEn: { not: null },
        AND: [
          ...conDatos,
          {
            OR: [
              { shalomSyncAt: null },
              { shalomSyncAt: { lt: new Date(ahora - HORAS_RESPALDO_SUSCRITOS * 3600_000) } },
            ],
          },
        ],
      },
      take: MAX_RESPALDO,
      orderBy: { shalomSyncAt: { sort: 'asc', nulls: 'first' } },
      select: SELECT_ENVIO,
    });
    if (!porSuscribir.length && !respaldo.length) return;

    let suscritos = 0;
    let cambios = 0;
    for (const envio of [...porSuscribir, ...respaldo]) {
      const suscribir = !envio.mathyuSuscritoEn;
      try {
        let estado: ShalomEstado | null = null;
        if (suscribir) {
          await this.prisma.envioDespacho.update({ where: { id: envio.id }, data: { mathyuIntentoEn: new Date() } });
          const sus = await this.shalom.suscribirEnMathyu(envio.nroOrden!, envio.claveOrden!);
          if (!sus) return; // Mathyu apagado
          await this.prisma.envioDespacho.update({ where: { id: envio.id }, data: { mathyuSuscritoEn: new Date() } });
          suscritos++;
          // Un cambio previo a la suscripción llega en la respuesta, no por webhook.
          if (sus.tracking) estado = (await this.shalom.guardarTracking(envio.id, sus.tracking)).estado;
          else estado = sus.estado ?? null;
        } else {
          estado = (await this.shalom.sincronizarEnvio(envio.id, envio.nroOrden!, envio.claveOrden!, envio.comprobante?.empresaId)).derivado.estado;
        }
        if (await this.aplicarEtapa(envio, estado)) cambios++;
      } catch (err: any) {
        if (esLimiteDeConsultas(err)) {
          this.logger.warn(`[Shalom] Cola de Shalom llena en el envío ${envio.id}: sigue en 5 minutos.`);
          // No cuenta como intento fallido: la guía no tiene la culpa.
          if (suscribir) {
            await this.prisma.envioDespacho.update({ where: { id: envio.id }, data: { mathyuIntentoEn: null } }).catch(() => undefined);
          }
          break;
        }
        this.logger.warn(`[Shalom] Envío ${envio.id} (orden ${envio.nroOrden}) no se pudo ${suscribir ? 'suscribir' : 'revisar'}: ${err?.message}`);
        if (!suscribir) {
          await this.prisma.envioDespacho.update({ where: { id: envio.id }, data: { shalomSyncAt: new Date() } }).catch(() => undefined);
        }
      }
      await new Promise((r) => setTimeout(r, PAUSA_ENTRE_MS));
    }
    if (suscritos || cambios) {
      this.logger.log(`[Shalom] ${suscritos} guía(s) suscrita(s) en Mathyu, ${cambios} pedido(s) actualizados.`);
    }
  }

  /**
   * Aviso `tracking.updated` de Mathyu (lo recibe MathyuWebhookController).
   * La guía llega solo por N° de orden: la clave no viene. Un aviso con menos
   * eventos que lo guardado es un reintento viejo y se ignora.
   */
  async procesarEventoMathyu(evento: EventoMathyu): Promise<number> {
    const data = evento?.data;
    if (evento?.type !== 'tracking.updated' || data?.carrier !== 'shalom' || !data.trackingNumber) return 0;
    const envios = await this.prisma.envioDespacho.findMany({
      where: { ...this.filtroEnCurso(), nroOrden: String(data.trackingNumber) },
      select: { ...SELECT_ENVIO, shalomTrackingJson: true },
    });
    const eventos = Array.isArray(data.events) ? data.events.length : 0;
    let cambios = 0;
    for (const envio of envios) {
      if (eventos < eventosEnSnapshot(envio.shalomTrackingJson)) continue;
      const tracking = { ...trackingShalomDesdeMathyu(data as any), eventosMathyu: eventos };
      const derivado = await this.shalom.guardarTracking(envio.id, tracking);
      if (await this.aplicarEtapa(envio, derivado.estado)) cambios++;
    }
    return cambios;
  }

  /** Envíos Shalom de empresas con rastreo automático, aún sin entregar. */
  private filtroEnCurso() {
    return {
      transportista: { in: SHALOM_COURIERS },
      shalomEntregado: false,
      // Opt-in por empresa: solo se auto-rastrea (y auto-notifica por WhatsApp)
      // a los clientes de empresas que activaron el rastreo automático. Evita
      // enviar mensajes a clientes sin que el empresario lo sepa al publicar.
      comprobante: { empresa: { shalomAutoTrackingActivo: true } },
    };
  }

  /**
   * Si la etapa de Shalom implica avanzar el despacho, lo actualiza como el
   * botón manual (WhatsApp + tienda + historial). Nunca retrocede.
   */
  private async aplicarEtapa(
    envio: {
      id: number;
      nroOrden: string | null;
      estado: string;
      agenciaDestino: string | null;
      comprobante: { id: number; serie: string; correlativo: number; empresaId: number } | null;
    },
    etapa: ShalomEstado | null,
  ): Promise<boolean> {
    if (!etapa || !envio.comprobante) return false;
    const destino = ETAPA_A_DESPACHO[etapa];
    if (!destino) return false;
    const rankActual = RANK_DESPACHO[envio.estado] ?? 0;
    const rankNuevo = RANK_DESPACHO[destino] ?? 0;
    if (rankNuevo <= rankActual) return false; // no retroceder ni repetir

    // No se pasa `observaciones`: es un campo persistente y lo sobrescribiría
    // (borraría las notas del usuario). El cambio queda en el historial.
    await this.envioDespacho.update(
      envio.comprobante.id,
      envio.comprobante.empresaId,
      { estado: destino as any } as any,
    );
    this.logger.log(
      `[Shalom] Envío ${envio.id} (empresa ${envio.comprobante.empresaId}, orden ${envio.nroOrden}) pasó a ${destino}.`,
    );
    await this.notificarAdmins(envio, destino, etapa);
    return true;
  }

  /** Notificación in-app a los admins de la empresa cuando el pedido avanza. */
  private async notificarAdmins(
    envio: {
      id: number;
      agenciaDestino: string | null;
      comprobante: { serie: string; correlativo: number; empresaId: number } | null;
    },
    destino: EstadoDespacho,
    etapa: ShalomEstado,
  ): Promise<void> {
    const comp = envio.comprobante;
    if (!comp) return;
    const pedidoRef = `${comp.serie}-${String(comp.correlativo).padStart(8, '0')}`;
    const entregado = destino === EstadoDespacho.ENTREGADO;
    try {
      await this.notificaciones.notificarAdminsEmpresa({
        empresaId: comp.empresaId,
        tipo: 'INFO',
        titulo: entregado
          ? `Pedido entregado · ${pedidoRef}`
          : `Envío Shalom: ${etiquetaEtapaShalom(etapa)} · ${pedidoRef}`,
        mensaje: entregado
          ? `El pedido ${pedidoRef} fue entregado por Shalom y se marcó como ENTREGADO automáticamente.`
          : `El pedido ${pedidoRef} avanzó a "${etiquetaEtapaShalom(etapa)}"${
              envio.agenciaDestino ? ` (${envio.agenciaDestino})` : ''
            }. Se actualizó el panel automáticamente.`,
        metaData: {
          modulo: 'shalom-tracking',
          envioDespachoId: envio.id,
          estadoDespacho: destino,
          etapaShalom: etapa,
        },
      });
    } catch (e: any) {
      this.logger.warn(`[Shalom] Notif in-app envío ${envio.id}: ${e?.message}`);
    }
  }
}
