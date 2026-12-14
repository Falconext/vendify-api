import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ShalomService } from '../../shalom/shalom.service';
import { OlvaService } from '../../olva/olva.service';
import { NotificacionesService } from '../../notificaciones/notificaciones.service';
import { esCaidaDelCourier, NOMBRE_COURIER, type Courier } from '../../common/couriers/disponibilidad-courier';
import { MAX_INTENTOS_GUIA, trasReintento, type ResultadoReintento } from '../../common/couriers/guia-pendiente';

/**
 * Reintenta las guías Shalom/Olva que quedaron pendientes porque el courier no
 * respondió (guia-pendiente.ts). Cada despacho pendiente se intenta una vez por
 * vuelta; si ya tiene N° de orden (alguien lo pegó a mano) se da por resuelto.
 */
@Injectable()
export class VerificarGuiasPendientesService {
  private readonly logger = new Logger(VerificarGuiasPendientesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly shalom: ShalomService,
    private readonly olva: OlvaService,
    private readonly notificaciones: NotificacionesService,
  ) {}

  async execute(couriers: Courier[], ahora = new Date()): Promise<{ revisadas: number; generadas: number }> {
    if (couriers.length === 0) return { revisadas: 0, generadas: 0 };
    const pendientes = await this.prisma.envioDespacho.findMany({
      where: {
        guiaPendiente: true,
        guiaPendienteCourier: { in: couriers },
        guiaProximoIntento: { lte: ahora },
      },
      orderBy: { guiaProximoIntento: 'asc' },
      take: 20,
      select: {
        id: true, comprobanteId: true, nroOrden: true, guiaIntentos: true,
        guiaPendienteCourier: true, guiaPendienteDatos: true,
        comprobante: { select: { empresaId: true, serie: true, correlativo: true } },
      },
    });
    let generadas = 0;
    for (const e of pendientes) {
      const courier = e.guiaPendienteCourier as Courier;
      const comp = e.comprobante;
      if (!comp || !e.comprobanteId) continue;
      // Ya tiene número (lo pegaron a mano): no hay nada que reintentar.
      if (String(e.nroOrden ?? '').trim()) {
        await this.prisma.envioDespacho.update({ where: { id: e.id }, data: trasReintento('generada', e.guiaIntentos).data });
        continue;
      }
      let resultado: ResultadoReintento = 'generada';
      let error = '';
      try {
        const servicio: any = courier === 'SHALOM' ? this.shalom : this.olva;
        await servicio.crearGuiaDesdeDespacho(e.comprobanteId, comp.empresaId, (e.guiaPendienteDatos ?? {}) as any, { desdeReintento: true });
      } catch (err: any) {
        error = String(err?.getResponse?.()?.message ?? err?.message ?? '');
        const caido = err?.getResponse?.()?.codigo === 'COURIER_CAIDO' ||
          esCaidaDelCourier(err, courier === 'SHALOM' ? 'shalomStatus' : 'olvaStatus');
        resultado = caido ? 'caido' : 'rechazada';
      }
      const r = trasReintento(resultado, e.guiaIntentos, error, ahora);
      // crearGuiaDesdeDespacho ya limpió el pendiente si salió; aquí se registra el intento.
      await this.prisma.envioDespacho.update({ where: { id: e.id }, data: r.data });
      if (resultado === 'generada') generadas++;
      if (r.aviso) await this.avisar(courier, comp, e.id, r.aviso, error);
    }
    if (pendientes.length) this.logger.log(`Guías pendientes: ${pendientes.length} revisadas, ${generadas} generadas.`);
    return { revisadas: pendientes.length, generadas };
  }

  private async avisar(
    courier: Courier,
    comp: { empresaId: number; serie: string; correlativo: number },
    envioId: number,
    aviso: 'generada' | 'agotada' | 'rechazada',
    error: string,
  ) {
    const n = NOMBRE_COURIER[courier];
    const ref = `${comp.serie}-${String(comp.correlativo).padStart(8, '0')}`;
    const texto = {
      generada: { tipo: 'INFO', titulo: `Guía ${n} generada · ${ref}`, mensaje: `${n} volvió y la guía del pedido ${ref} ya se generó sola.` },
      agotada: { tipo: 'WARNING', titulo: `No se pudo generar la guía ${n} · ${ref}`, mensaje: `${n} siguió sin responder por ${MAX_INTENTOS_GUIA * 10 / 60} horas. Genera la guía en la web de ${n} y pega el N° de orden en el despacho de ${ref}.` },
      rechazada: { tipo: 'WARNING', titulo: `${n} rechazó la guía · ${ref}`, mensaje: `Al reintentar, ${n} respondió: ${error || 'datos inválidos'}. Corrige el despacho de ${ref} y vuelve a generarla.` },
    }[aviso];
    try {
      await this.notificaciones.notificarAdminsEmpresa({
        empresaId: comp.empresaId,
        tipo: texto.tipo as any,
        titulo: texto.titulo,
        mensaje: texto.mensaje,
        metaData: { modulo: 'guia-pendiente', courier, envioDespachoId: envioId, aviso },
      });
    } catch (e: any) {
      this.logger.warn(`Aviso de guía pendiente ${envioId}: ${e?.message}`);
    }
  }
}
