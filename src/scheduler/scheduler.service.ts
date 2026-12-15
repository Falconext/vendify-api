import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ConCandado } from '../common/utils/candado-job';
import { VerificarPendientesSunatService } from './services/verificar-pendientes-sunat.service';
import { VerificarEnviosShalomService } from './services/verificar-envios-shalom.service';
import { VerificarEnviosOlvaService } from './services/verificar-envios-olva.service';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { InventarioNotificacionesService } from '../notificaciones/inventario-notificaciones.service';
import { AlertaStockService } from '../notificaciones/alerta-stock.service';
import { ResellerService } from '../reseller/reseller.service';
import { PrismaService } from '../prisma/prisma.service';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { VerificarGuiasPendientesService } from './services/verificar-guias-pendientes.service';
import { LibroReclamacionesService } from '../libro-reclamaciones/libro-reclamaciones.service';
import { EnvioDespachoService } from '../envio-despacho/envio-despacho.service';

@Injectable()
export class SchedulerService {
  private readonly logger = new Logger(SchedulerService.name);
  private sunatJobsDisabledLogged = false;

  private shalomJobsDisabledLogged = false;

  private olvaJobsDisabledLogged = false;

  constructor(
    private readonly verificarSunat: VerificarPendientesSunatService,
    private readonly verificarEnviosShalom: VerificarEnviosShalomService,
    private readonly verificarGuiasPendientes: VerificarGuiasPendientesService,
    private readonly verificarEnviosOlva: VerificarEnviosOlvaService,
    private readonly notificacionesService: NotificacionesService,
    private readonly inventarioNotificacionesService: InventarioNotificacionesService,
    private readonly resellerService: ResellerService,
    private readonly prisma: PrismaService,
    private readonly whatsappService: WhatsAppService,
    private readonly alertaStock: AlertaStockService,
    private readonly libroReclamaciones: LibroReclamacionesService,
    private readonly envioDespacho: EnvioDespachoService,
  ) {}

  /**
   * El rastreo automático de Shalom se puede apagar por entorno con
   * SHALOM_JOBS_ENABLED=false. Igual que los jobs de SUNAT: cuando un backend
   * de desarrollo apunta a una BD compartida, evita que su corrida pise la del
   * backend desplegado y golpee el frágil upstream de Shalom por duplicado.
   */
  private shalomJobsEnabled(): boolean {
    const enabled = process.env.SHALOM_JOBS_ENABLED !== 'false';
    if (!enabled && !this.shalomJobsDisabledLogged) {
      this.shalomJobsDisabledLogged = true;
      this.logger.warn(
        '⏸️ Rastreo automático de Shalom deshabilitado (SHALOM_JOBS_ENABLED=false).',
      );
    }
    return enabled;
  }

  // Guías Shalom/Olva pendientes porque el courier no respondía (cada 10 min).
  // Mismos interruptores que el rastreo de cada courier.
  @Cron('*/10 * * * *', {
    name: 'verificar-guias-pendientes',
    timeZone: 'America/Lima',
  })
  @ConCandado('verificar-guias-pendientes')
  async verificarGuiasPendientesCron(): Promise<void> {
    const couriers = [
      ...(this.shalomJobsEnabled() ? (['SHALOM'] as const) : []),
      ...(this.olvaJobsEnabled() ? (['OLVA'] as const) : []),
    ];
    try {
      await this.verificarGuiasPendientes.execute([...couriers]);
    } catch (error: any) {
      this.logger.error(`[Guías pendientes] ${error?.message || 'Error desconocido'}`);
    }
  }

  // Rastreo automático de envíos Shalom no entregados (cada 30 min).
  @Cron('*/30 * * * *', {
    name: 'verificar-envios-shalom',
    timeZone: 'America/Lima',
  })
  @ConCandado('verificar-envios-shalom')
  async verificarEnviosShalomCron(): Promise<void> {
    if (!this.shalomJobsEnabled()) return;
    try {
      await this.verificarEnviosShalom.execute();
    } catch (error: any) {
      this.logger.error(
        `[Shalom] Error al verificar envíos: ${error?.message || 'Error desconocido'}`,
      );
    }
  }

  // Con el webhook de Mathyu: suscribe guías nuevas cada 5 min (pocas por
  // vez, al ritmo que admite Shalom). Sin webhook no hace nada.
  @Cron('*/5 * * * *', {
    name: 'suscribir-envios-shalom',
    timeZone: 'America/Lima',
  })
  @ConCandado('suscribir-envios-shalom')
  async suscribirEnviosShalomCron(): Promise<void> {
    if (!this.shalomJobsEnabled()) return;
    try {
      await this.verificarEnviosShalom.suscribirPendientes();
    } catch (error: any) {
      this.logger.error(`[Shalom] Error al suscribir envíos: ${error?.message || 'Error desconocido'}`);
    }
  }

  // Avisos automáticos que cayeron de noche (rastreo de Shalom/Olva): salen
  // desde las 8 a. m. Cada 15 min dentro del horario por si el servidor se
  // reinicia justo a las 8. Mismo interruptor que el rastreo.
  @Cron('*/15 8-20 * * *', {
    name: 'avisos-despacho-diferidos',
    timeZone: 'America/Lima',
  })
  @ConCandado('avisos-despacho-diferidos')
  async enviarAvisosDiferidosCron(): Promise<void> {
    if (!this.shalomJobsEnabled()) return;
    try {
      const r = await this.envioDespacho.enviarAvisosDiferidos();
      if (r.pendientes) this.logger.log(`🌙 Avisos guardados de la noche: ${r.enviados} enviados de ${r.pendientes}.`);
    } catch (error: any) {
      this.logger.error(`[Avisos] Error al mandar los avisos guardados: ${error?.message || 'Error desconocido'}`);
    }
  }

  /**
   * El rastreo automático de Olva se puede apagar por entorno con
   * OLVA_JOBS_ENABLED=false, por el mismo motivo que los jobs de SUNAT: cuando
   * un backend de desarrollo apunta a una BD compartida, evita que su corrida
   * pise la del backend desplegado y golpee el upstream por duplicado.
   */
  private olvaJobsEnabled(): boolean {
    const enabled = process.env.OLVA_JOBS_ENABLED !== 'false';
    if (!enabled && !this.olvaJobsDisabledLogged) {
      this.olvaJobsDisabledLogged = true;
      this.logger.warn(
        '⏸️ Rastreo automático de Olva deshabilitado (OLVA_JOBS_ENABLED=false).',
      );
    }
    return enabled;
  }

  // Rastreo automático de envíos Olva no entregados (cada 30 min, en los
  // minutos 15 y 45 para no competir con el resto de las corridas).
  @Cron('15,45 * * * *', {
    name: 'verificar-envios-olva',
    timeZone: 'America/Lima',
  })
  @ConCandado('verificar-envios-olva')
  async verificarEnviosOlvaCron(): Promise<void> {
    if (!this.olvaJobsEnabled()) return;
    try {
      await this.verificarEnviosOlva.execute();
    } catch (error: any) {
      this.logger.error(
        `[Olva] Error al verificar envíos: ${error?.message || 'Error desconocido'}`,
      );
    }
  }

  /**
   * Los jobs de SUNAT (verificación y reintentos) se pueden apagar por entorno con
   * SUNAT_JOBS_ENABLED=false. Imprescindible cuando un backend de desarrollo apunta
   * a una base de datos compartida: sus reintentos saldrían por el entorno QPSE
   * equivocado (demo vs producción) y pisarían los estados del backend desplegado.
   */
  private sunatJobsEnabled(): boolean {
    const enabled = process.env.SUNAT_JOBS_ENABLED !== 'false';
    if (!enabled && !this.sunatJobsDisabledLogged) {
      this.sunatJobsDisabledLogged = true;
      this.logger.warn(
        '⏸️ Jobs de SUNAT deshabilitados (SUNAT_JOBS_ENABLED=false): no se verificarán ni reintentarán comprobantes/guías desde esta instancia.',
      );
    }
    return enabled;
  }

  // Job 1: Check status of PENDIENTE invoices with documentoId (every 5 min)
  @Cron(CronExpression.EVERY_5_MINUTES)
  @ConCandado('sunat-verificar-pendientes')
  async verificarComprobantesPendientes(): Promise<void> {
    if (!this.sunatJobsEnabled()) return;
    try {
      await this.verificarSunat.execute();
    } catch (error: any) {
      this.logger.error(
        `[Job 1] Error al verificar comprobantes pendientes: ${error?.message || 'Error desconocido'}`,
      );
    }
  }

  // Job 2: Retry FALLIDO_ENVIO invoices and guías that are ready for retry (every 5 min)
  @Cron(CronExpression.EVERY_5_MINUTES)
  @ConCandado('sunat-reintentar-fallidos')
  async reintentarEnviosFallidos(): Promise<void> {
    if (!this.sunatJobsEnabled()) return;
    try {
      // Reintentar Comprobantes
      await this.verificarSunat.reintentarEnviosFallidos();

      // Reintentar Guías de Remisión
      await this.verificarSunat.reintentarGuiasFallidas();
    } catch (error: any) {
      this.logger.error(
        `[Job 2] Error al reintentar envíos fallidos: ${error?.message || 'Error desconocido'}`,
      );
    }
  }

  // Job 4: Notificar comprobantes PENDIENTE estancados más de 2h (cada hora)
  @Cron('0 * * * *', {
    name: 'notificar-pendientes-estancados',
    timeZone: 'America/Lima',
  })
  @ConCandado('notificar-pendientes-estancados')
  async notificarPendientesEstancados(): Promise<void> {
    if (!this.sunatJobsEnabled()) return;
    try {
      await this.verificarSunat.notificarPendientesEstancados();
    } catch (error: any) {
      this.logger.error(
        `[Job 4] Error al notificar pendientes estancados: ${error?.message}`,
      );
    }
  }

  /**
   * Job 5: avisar de anulaciones que el sistema dio por hechas pero SUNAT no
   * aceptó (nota de crédito 01/06 RECHAZADA con su documento ya marcado
   * ANULADO). Cada hora; la notificación se deduplica por comprobante.
   */
  @Cron('30 * * * *', {
    name: 'notificar-anulaciones-no-confirmadas',
    timeZone: 'America/Lima',
  })
  @ConCandado('notificar-anulaciones-no-confirmadas')
  async notificarAnulacionesNoConfirmadas(): Promise<void> {
    if (!this.sunatJobsEnabled()) return;
    try {
      await this.verificarSunat.notificarAnulacionesNoConfirmadas();
    } catch (error: any) {
      this.logger.error(
        `[Job 5] Error al notificar anulaciones no confirmadas: ${error?.message}`,
      );
    }
  }

  // Verificar suscripciones todos los días a las 9 AM
  @Cron('0 9 * * *', {
    name: 'verificar-suscripciones',
    timeZone: 'America/Lima',
  })
  @ConCandado('verificar-suscripciones')
  async verificarSuscripciones(): Promise<void> {
    this.logger.log('🔔 Iniciando verificación de suscripciones...');
    try {
      const resultado =
        await this.notificacionesService.verificarSuscripcionesProximasVencer();
      this.logger.log(
        `✅ Verificación completada. ${resultado.total} notificaciones creadas.`,
      );
    } catch (error) {
      this.logger.error('❌ Error al verificar suscripciones:', error);
    }
  }

  // Libro de Reclamaciones: aviso al dueño de hojas vencidas o que vencen en
  // ≤ 3 días hábiles. Se apaga con LIBRO_RECLAMACIONES_JOBS_ENABLED=false (un
  // backend de desarrollo contra la base compartida mandaría los mismos avisos).
  @Cron('30 8 * * *', {
    name: 'avisar-libro-reclamaciones',
    timeZone: 'America/Lima',
  })
  @ConCandado('avisar-libro-reclamaciones')
  async avisarLibroReclamaciones(): Promise<void> {
    if (process.env.LIBRO_RECLAMACIONES_JOBS_ENABLED === 'false') return;
    try {
      const resumenes = await this.libroReclamaciones.avisarVencimientos();
      this.logger.log(`📕 Libro de reclamaciones: ${resumenes.length} empresa(s) avisadas.`);
    } catch (error) {
      this.logger.error('❌ Error en el aviso del libro de reclamaciones:', error);
    }
  }

  // Verificar inventario todos los días a las 8 AM
  @Cron('0 8 * * *', {
    name: 'verificar-inventario',
    timeZone: 'America/Lima',
  })
  @ConCandado('verificar-inventario')
  async verificarInventario(): Promise<void> {
    this.logger.log('📦 Iniciando verificación de inventario...');
    try {
      await this.inventarioNotificacionesService.verificarInventarioTodasEmpresas();
      this.logger.log('✅ Verificación de inventario completada');
    } catch (error) {
      this.logger.error('❌ Error al verificar inventario:', error);
    }
  }

  // Resumen de stock bajo por correo/WhatsApp a las empresas que lo encendieron
  // (Perfil → Configuración). Va después del aviso de la campana de las 8:00.
  @Cron('5 8 * * *', {
    name: 'resumen-stock-bajo',
    timeZone: 'America/Lima',
  })
  @ConCandado('resumen-stock-bajo')
  async resumenStockBajo(): Promise<void> {
    // Un backend de desarrollo apuntando a la base compartida mandaría los
    // mismos correos: se apaga con STOCK_ALERTAS_JOBS_ENABLED=false.
    if (process.env.STOCK_ALERTAS_JOBS_ENABLED === 'false') return;
    try {
      await this.alertaStock.enviarResumenTodas();
    } catch (error) {
      this.logger.error('❌ Error en el resumen de stock bajo:', error);
    }
  }

  // Alertas de vencimiento de lotes farmacéuticos — todos los días a las 8:15 AM
  @Cron('15 8 * * *', {
    name: 'alertar-lotes-vencimiento',
    timeZone: 'America/Lima',
  })
  @ConCandado('alertar-lotes-vencimiento')
  async alertarLotesVencimiento(): Promise<void> {
    this.logger.log('💊 Iniciando alertas de vencimiento de lotes...');
    try {
      const resultado =
        await this.inventarioNotificacionesService.alertarLotesVencimientoProximo();
      this.logger.log(
        `✅ Alertas de vencimiento completadas. ${resultado.total} notificaciones enviadas.`,
      );
    } catch (error) {
      this.logger.error('❌ Error al alertar vencimientos de lotes:', error);
    }
  }

  // Este cron NO cobra: la renovación es manual (botón "Renovar" del panel).
  // Solo recuerda renovar durante la gracia y suspende al agotarse.
  @Cron('20 9 * * *', {
    name: 'cobros-marca-blanca',
    timeZone: 'America/Lima',
  })
  @ConCandado('cobros-marca-blanca')
  async cobrosMarcaBlanca(): Promise<void> {
    this.logger.log('🏷️  Procesando cuotas de marca blanca...');
    try {
      const resultado = await this.resellerService.procesarCobrosMarcaBlanca();
      this.logger.log(
        `✅ Marca blanca procesada. Evaluados: ${resultado.totalEvaluados}, cobrados: ${resultado.cobrados} (S/${resultado.montoCobrado}), pendientes: ${resultado.pendientes}`,
      );
    } catch (error) {
      this.logger.error(
        `❌ Error procesando cuotas de marca blanca: ${(error as Error).message}`,
      );
    }
  }

  @Cron('10 9 * * *', {
    name: 'vencimientos-clientes-reseller',
    timeZone: 'America/Lima',
  })
  @ConCandado('vencimientos-clientes-reseller')
  async vencimientosClientesReseller(): Promise<void> {
    this.logger.log('💼 Procesando vencimientos de clientes reseller...');
    try {
      const resultado =
        await this.resellerService.procesarVencimientosClientes();
      this.logger.log(
        `✅ Vencimientos procesados. Evaluadas: ${resultado.totalEvaluadas}, avisadas: ${resultado.avisadas}, suspendidas: ${resultado.suspendidas}`,
      );
    } catch (error) {
      this.logger.error(
        '❌ Error en vencimientos de clientes reseller:',
        error,
      );
    }
  }

  // Aviso previo al cobro de renovación (7 y 1 día antes) — antes del cron de
  // cobro de las 9:10 para que el reseller alcance a recargar el mismo día.
  @Cron('0 9 * * *', {
    name: 'avisar-renovaciones-reseller',
    timeZone: 'America/Lima',
  })
  @ConCandado('avisar-renovaciones-reseller')
  async avisarRenovacionesReseller(): Promise<void> {
    this.logger.log('🔔 Enviando avisos de próximas renovaciones reseller...');
    try {
      const resultado =
        await this.resellerService.notificarProximasRenovaciones();
      this.logger.log(`✅ Avisos de renovación enviados: ${resultado.avisos}`);
    } catch (error) {
      this.logger.error('❌ Error en avisos de renovación reseller:', error);
    }
  }

  // Conciliación de saldos reseller: saldo == suma de movimientos APLICADOS.
  @Cron('30 9 * * *', {
    name: 'conciliar-saldos-reseller',
    timeZone: 'America/Lima',
  })
  @ConCandado('conciliar-saldos-reseller')
  async conciliarSaldosReseller(): Promise<void> {
    this.logger.log('🧮 Conciliando saldos de resellers...');
    try {
      const resultado = await this.resellerService.conciliarSaldosResellers();
      if (resultado.discrepancias.length > 0) {
        this.logger.error(
          `❌ CONCILIACIÓN: ${resultado.discrepancias.length} reseller(s) con drift de saldo: ${resultado.discrepancias
            .map(
              (d) =>
                `${d.nombre} (saldo S/${d.saldo.toFixed(2)} vs ledger S/${d.ledger.toFixed(2)})`,
            )
            .join(', ')}`,
        );
      } else {
        this.logger.log(
          `✅ Conciliación OK: ${resultado.revisados} resellers, sin discrepancias.`,
        );
      }
    } catch (error) {
      this.logger.error('❌ Error en conciliación de saldos reseller:', error);
    }
  }

  // Actualizar estados de contratos vehiculares — todos los días a las 7 AM
  @Cron('0 7 * * *', {
    name: 'actualizar-contratos-vehiculares',
    timeZone: 'America/Lima',
  })
  @ConCandado('actualizar-contratos-vehiculares')
  async actualizarContratosVehiculares(): Promise<void> {
    this.logger.log('🚗 Actualizando estados de contratos vehiculares...');
    try {
      const hoy = new Date();
      const en30dias = new Date();
      en30dias.setDate(en30dias.getDate() + 30);

      // 1) Contratos que pasan a VENCIDO: capturarlos ANTES de actualizar para poder notificar.
      const porVencerAhoraVencidos =
        await this.prisma.contratoVehicular.findMany({
          where: {
            fechaFin: { lt: hoy },
            estado: { in: ['VIGENTE', 'POR_VENCER'] },
          },
          select: {
            id: true,
            empresaId: true,
            fechaFin: true,
            vehiculo: { select: { placa: true } },
          },
        });
      const vencidos = await this.prisma.contratoVehicular.updateMany({
        where: {
          fechaFin: { lt: hoy },
          estado: { in: ['VIGENTE', 'POR_VENCER'] },
        },
        data: { estado: 'VENCIDO' },
      });

      // 2) Contratos que pasan a POR_VENCER (vencen dentro de 30 días).
      const nuevosPorVencer = await this.prisma.contratoVehicular.findMany({
        where: { fechaFin: { gte: hoy, lte: en30dias }, estado: 'VIGENTE' },
        select: {
          id: true,
          empresaId: true,
          fechaFin: true,
          vehiculo: { select: { placa: true } },
        },
      });
      const porVencer = await this.prisma.contratoVehicular.updateMany({
        where: { fechaFin: { gte: hoy, lte: en30dias }, estado: 'VIGENTE' },
        data: { estado: 'POR_VENCER' },
      });

      // 3) Notificar a los admins de cada empresa (agrupado por empresa).
      await this.notificarContratos(porVencerAhoraVencidos, 'VENCIDO');
      await this.notificarContratos(nuevosPorVencer, 'POR_VENCER');

      // 4) Recordatorios (correo + WhatsApp) a 15, 5, 1 y 0 días del vencimiento.
      await this.enviarRecordatoriosVencimientoContratos();

      this.logger.log(
        `✅ Contratos: ${vencidos.count} marcados VENCIDO, ${porVencer.count} marcados POR_VENCER`,
      );
    } catch (error) {
      this.logger.error('❌ Error al actualizar contratos vehiculares:', error);
    }
  }

  // Agrupa los contratos por empresa y envía una notificación in-app a los admins.
  private async notificarContratos(
    contratos: {
      id: number;
      empresaId: number;
      fechaFin: Date;
      vehiculo?: { placa: string } | null;
    }[],
    tipo: 'VENCIDO' | 'POR_VENCER',
  ): Promise<void> {
    if (!contratos.length) return;
    const porEmpresa = new Map<number, { placas: string[]; ids: number[] }>();
    for (const c of contratos) {
      if (!c.empresaId) continue;
      const entry = porEmpresa.get(c.empresaId) || { placas: [], ids: [] };
      if (c.vehiculo?.placa) entry.placas.push(c.vehiculo.placa);
      entry.ids.push(c.id);
      porEmpresa.set(c.empresaId, entry);
    }

    for (const [empresaId, { placas, ids }] of porEmpresa.entries()) {
      const cantidad = ids.length;
      const listaPlacas =
        placas.slice(0, 5).join(', ') + (placas.length > 5 ? '…' : '');
      const esVencido = tipo === 'VENCIDO';
      try {
        await this.notificacionesService.notificarAdminsEmpresa({
          empresaId,
          tipo: esVencido ? 'CRITICAL' : 'WARNING',
          titulo: esVencido
            ? `${cantidad} contrato(s) de monitoreo vencido(s)`
            : `${cantidad} contrato(s) por vencer (30 días)`,
          mensaje: esVencido
            ? `Los siguientes vehículos tienen su suscripción de monitoreo VENCIDA: ${listaPlacas}. Renuévalos para no interrumpir el servicio.`
            : `Los siguientes vehículos vencen su suscripción en los próximos 30 días: ${listaPlacas}. Considera renovarlos.`,
          metaData: {
            modulo: 'contratos-vehiculares',
            estado: tipo,
            contratoIds: ids,
            placas,
          },
        });
      } catch (e: any) {
        this.logger.error(
          `No se pudo notificar contratos (${tipo}) empresa ${empresaId}: ${e?.message || e}`,
        );
      }
    }
  }

  // ── Recordatorios de vencimiento de contrato vehicular (correo + WhatsApp) ──
  // Empresa (admins) por correo; cliente por correo y WhatsApp, a 15, 5, 1 o 0 días.
  private async enviarRecordatoriosVencimientoContratos(): Promise<void> {
    const emailOn = !!process.env.RESEND_API_KEY;
    let waOn = false;
    try {
      waOn = this.whatsappService.isEnabled();
    } catch {
      /* WhatsApp no configurado */
    }
    if (!emailOn && !waOn) return; // ningún canal configurado

    const hoy = new Date();
    const desde = new Date(hoy);
    desde.setDate(desde.getDate() - 1);
    const hasta = new Date(hoy);
    hasta.setDate(hasta.getDate() + 16);

    const contratos = await this.prisma.contratoVehicular.findMany({
      where: {
        estado: { in: ['VIGENTE', 'POR_VENCER'] },
        fechaFin: { gte: desde, lte: hasta },
      },
      include: {
        vehiculo: {
          select: {
            placa: true,
            marca: true,
            modelo: true,
            cliente: { select: { nombre: true, email: true, telefono: true } },
          },
        },
        producto: { select: { descripcion: true } },
        empresa: {
          select: {
            id: true,
            nombreComercial: true,
            razonSocial: true,
          },
        },
      },
    });
    if (!contratos.length) return;

    // Comparación por fecha de calendario (UTC) para no depender de la zona horaria.
    const UMBRALES = [15, 5, 1, 0];
    const utcStr = (base: Date, addDays: number) =>
      new Date(
        Date.UTC(
          base.getUTCFullYear(),
          base.getUTCMonth(),
          base.getUTCDate() + addDays,
        ),
      )
        .toISOString()
        .slice(0, 10);
    const targets = new Map<string, number>();
    for (const n of UMBRALES) targets.set(utcStr(hoy, n), n);

    // Cache de emails de administradores por empresa.
    const adminsCache = new Map<number, { email: string; nombre: string }[]>();
    const getAdmins = async (empresaId: number) => {
      if (adminsCache.has(empresaId)) return adminsCache.get(empresaId)!;
      const admins = await this.prisma.usuario.findMany({
        where: { empresaId, rol: 'ADMIN_EMPRESA', estado: 'ACTIVO' },
        select: { email: true, nombre: true },
      });
      adminsCache.set(empresaId, admins as any);
      return admins as any;
    };

    const appUrl = (
      process.env.FRONTEND_URL || 'https://app.vendify.pe'
    ).replace(/\/$/, '');
    let enviados = 0;

    for (const c of contratos) {
      const fechaFinStr = new Date(c.fechaFin).toISOString().slice(0, 10);
      const dias = targets.get(fechaFinStr);
      if (dias === undefined) continue; // no cae en ningún umbral hoy

      const placa = c.vehiculo?.placa || '—';
      const vehiculoDesc =
        [c.vehiculo?.marca, c.vehiculo?.modelo].filter(Boolean).join(' ') ||
        undefined;
      const servicio = c.producto?.descripcion || undefined;
      const appName = process.env.APP_BRAND_NAME || 'Vendify';
      const negocioNombre =
        c.empresa?.nombreComercial || c.empresa?.razonSocial || undefined;
      const fechaVencimiento = new Intl.DateTimeFormat('es-PE', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }).format(new Date(c.fechaFin));

      // 1) Cliente dueño del vehículo — correo (si tiene) y WhatsApp (si tiene teléfono).
      const clienteNombre = c.vehiculo?.cliente?.nombre || 'Estimado cliente';
      const clienteEmail = c.vehiculo?.cliente?.email;
      if (emailOn && clienteEmail) {
        try {
          await this.enviarCorreoVencimiento(clienteEmail, {
            destinatarioNombre: clienteNombre,
            esCliente: true,
            placa,
            vehiculoDesc,
            servicio,
            diasRestantes: dias,
            fechaVencimiento,
            negocioNombre,
            appName,
          });
          enviados++;
        } catch (e: any) {
          this.logger.error(
            `Correo cliente contrato ${c.id}: ${e?.message || e}`,
          );
        }
      }

      const clienteTelefono = c.vehiculo?.cliente?.telefono;
      if (waOn && clienteTelefono) {
        try {
          const msg = this.mensajeWhatsappVencimiento({
            nombre: clienteNombre,
            placa,
            servicio,
            dias,
            fechaVencimiento,
            negocioNombre,
          });
          const r = await this.whatsappService.enviarTexto(
            clienteTelefono,
            msg,
          );
          if (r.success) enviados++;
          else
            this.logger.warn(`WhatsApp cliente contrato ${c.id}: ${r.error}`);
        } catch (e: any) {
          this.logger.error(
            `WhatsApp cliente contrato ${c.id}: ${e?.message || e}`,
          );
        }
      }

      // 2) Administradores de la empresa.
      const admins = await getAdmins(c.empresa?.id ?? c.empresaId);
      for (const a of admins) {
        if (!a.email) continue;
        try {
          await this.enviarCorreoVencimiento(a.email, {
            destinatarioNombre: a.nombre || 'Administrador',
            esCliente: false,
            placa,
            vehiculoDesc,
            servicio,
            diasRestantes: dias,
            fechaVencimiento,
            negocioNombre,
            appName,
            ctaUrl: `${appUrl}/administrador/vehiculos/contratos`,
          });
          enviados++;
        } catch (e: any) {
          this.logger.error(
            `Correo empresa contrato ${c.id}: ${e?.message || e}`,
          );
        }
      }
    }

    if (enviados)
      this.logger.log(
        `🔔 Recordatorios de vencimiento enviados (correo + WhatsApp): ${enviados}`,
      );
  }

  // Mensaje de WhatsApp (texto) para el cliente sobre el vencimiento de su contrato.
  private mensajeWhatsappVencimiento(p: {
    nombre: string;
    placa: string;
    servicio?: string;
    dias: number;
    fechaVencimiento: string;
    negocioNombre?: string;
  }): string {
    const cuando =
      p.dias === 0
        ? 'vence HOY'
        : p.dias === 1
          ? 'vence MAÑANA'
          : `vence en ${p.dias} días`;
    const servicioTxt = p.servicio ? ` (${p.servicio})` : '';
    const firma = p.negocioNombre ? `\n\n— ${p.negocioNombre}` : '';
    return (
      `Hola ${p.nombre} 👋\n\n` +
      `Te recordamos que el servicio de tu vehículo *${p.placa}*${servicioTxt} ${cuando}.\n` +
      `📅 Vencimiento: ${p.fechaVencimiento}.\n\n` +
      `Renuévalo a tiempo para no perder el servicio.` +
      firma
    );
  }

  // Renderiza y envía el correo de vencimiento con Resend (mismo patrón del proyecto).
  private async enviarCorreoVencimiento(to: string, props: any): Promise<void> {
    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey) return;
    const { Resend } = await import('resend');
    const { render } = await import('@react-email/render');
    const { VencimientoContratoEmail } = await import(
      '../empresa/emails/VencimientoContratoEmail.js'
    );
    const resend = new Resend(resendKey);
    const fromEmail =
      process.env.RESEND_FROM_EMAIL ||
      process.env.MAIL_FROM ||
      'noreply@vendify.pe';
    const html = await render((VencimientoContratoEmail as any)(props));
    const asunto =
      props.diasRestantes === 0
        ? `Vence hoy: contrato del vehículo ${props.placa}`
        : props.diasRestantes === 1
          ? `Vence mañana: contrato del vehículo ${props.placa}`
          : `Vence en ${props.diasRestantes} días: contrato del vehículo ${props.placa}`;
    const { error } = await resend.emails.send({
      // Remitente = nombre del negocio del cliente (ej. "TECSI PERU"), igual que
      // el correo de "contrato generado"; cae a Krezka/Falconext solo si la
      // empresa no tiene nombre comercial/razón social configurado.
      from: `${props.negocioNombre || props.appName} <${fromEmail}>`,
      to,
      subject: asunto,
      html,
    });
    if (error) throw new Error(error.message);
  }
}
