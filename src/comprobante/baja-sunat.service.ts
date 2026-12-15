import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { BajaSunat } from '@prisma/client';
import { Cron } from '@nestjs/schedule';
import { ConCandado } from '../common/utils/candado-job';
import { PrismaService } from '../prisma/prisma.service';
import { EnviarSunatService } from './enviar-sunat.service';
import { ComprobanteService } from './comprobante.service';
import {
  cuerpoComunicacionBaja,
  cuerpoResumenAnulacion,
  dentroDePlazoBaja,
  diaLima,
  identificadorBaja,
  motivoBaja,
  tipoDeBaja,
  ultimoDiaBaja,
} from './baja-sunat';

const ACTIVAS = ['ENVIANDO', 'ENVIADA', 'ACEPTADA'];
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Baja de boletas y facturas en SUNAT sin nota de crédito (ver baja-sunat.ts).
 * El comprobante recién se anula en el sistema (stock, cobros) cuando SUNAT
 * acepta la baja; mientras tanto queda "baja en trámite".
 */
@Injectable()
export class BajaSunatService {
  private readonly logger = new Logger(BajaSunatService.name);
  /** Consultas del ticket en la misma solicitud (luego sigue el cron o "Consultar"). */
  private readonly consultasInmediatas = Number(process.env.BAJA_SUNAT_CONSULTAS ?? 4);
  private readonly esperaConsultaMs = Number(process.env.BAJA_SUNAT_ESPERA_MS ?? 3000);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sunat: EnviarSunatService,
    private readonly comprobantes: ComprobanteService,
  ) {}

  /** Lo que la pantalla necesita para ofrecer (o no) la baja. */
  async estado(empresaId: number, comprobanteId: number) {
    const comp = await this.prisma.comprobante.findFirst({
      where: { id: comprobanteId, empresaId },
      select: { id: true, tipoDoc: true, estadoEnvioSunat: true, fechaEmision: true },
    });
    if (!comp) throw new NotFoundException('Comprobante no encontrado');
    const baja = await this.prisma.bajaSunat.findFirst({ where: { comprobanteId }, orderBy: { id: 'desc' } });
    if (baja && ['ENVIANDO', 'ENVIADA'].includes(baja.estado) && baja.ticket) await this.revisar(baja.id);
    const actual = baja ? await this.prisma.bajaSunat.findUnique({ where: { id: baja.id } }) : null;
    return {
      tipo: tipoDeBaja(comp.tipoDoc),
      ultimoDia: ultimoDiaBaja(comp.fechaEmision),
      enPlazo: dentroDePlazoBaja(comp.fechaEmision),
      baja: actual && {
        id: actual.id,
        estado: actual.estado,
        identificador: actual.identificador,
        mensaje: actual.mensaje,
        creadoEn: actual.creadoEn,
      },
    };
  }

  async solicitar(
    empresaId: number,
    usuario: { id?: number; nombre?: string },
    comprobanteId: number,
    datos: { motivo?: string; noEntregado?: boolean },
  ) {
    const motivo = motivoBaja(datos?.motivo);
    if (motivo.length < 3) throw new BadRequestException('Escribe el motivo de la baja.');
    if (datos?.noEntregado !== true) {
      throw new BadRequestException(
        'Solo se puede dar de baja un comprobante que NO se entregó al cliente. Si ya lo recibió, anúlalo con una nota de crédito.',
      );
    }
    const comp = await this.prisma.comprobante.findFirst({
      where: { id: comprobanteId, empresaId },
      include: {
        cliente: { select: { nroDoc: true, tipoDocumento: { select: { codigo: true } } } },
        empresa: { select: { ruc: true, razonSocial: true } },
      },
    });
    if (!comp) throw new NotFoundException('Comprobante no encontrado');
    const tipo = tipoDeBaja(comp.tipoDoc);
    if (!tipo) throw new BadRequestException('Solo se pueden dar de baja boletas y facturas.');
    if (comp.estadoEnvioSunat !== 'EMITIDO') {
      throw new BadRequestException(
        comp.estadoEnvioSunat === 'ANULADO'
          ? 'Este comprobante ya está anulado.'
          : 'Solo se da de baja un comprobante aceptado por SUNAT. Si no llegó a SUNAT, anúlalo desde el sistema.',
      );
    }
    if (!dentroDePlazoBaja(comp.fechaEmision)) {
      throw new BadRequestException(
        `El plazo para darlo de baja venció el ${ultimoDiaBaja(comp.fechaEmision).split('-').reverse().join('/')}. Anúlalo con una nota de crédito.`,
      );
    }
    const refs = [`${comp.serie}-${comp.correlativo}`, `${comp.serie}-${String(comp.correlativo).padStart(8, '0')}`];
    const nota = await this.prisma.comprobante.findFirst({
      where: { empresaId, tipoDoc: '07', numDocAfectado: { in: refs }, estadoEnvioSunat: { not: 'ANULADO' as any } },
      select: { serie: true, correlativo: true },
    });
    if (nota) {
      throw new BadRequestException(`Ya tiene la nota de crédito ${nota.serie}-${nota.correlativo}: no se puede dar de baja.`);
    }
    const activa = await this.prisma.bajaSunat.findFirst({ where: { comprobanteId, estado: { in: ACTIVAS } } });
    if (activa) {
      throw new BadRequestException(
        activa.estado === 'ACEPTADA' ? 'SUNAT ya aceptó la baja de este comprobante.' : 'La baja de este comprobante ya está en trámite.',
      );
    }

    // Correlativo del día por empresa y tipo; el índice único evita repetir si dos piden a la vez.
    const fechaGeneracion = diaLima(new Date());
    let baja: BajaSunat | null = null;
    for (let intento = 0; !baja && intento < 5; intento++) {
      const previas = await this.prisma.bajaSunat.count({ where: { empresaId, tipo, fechaGeneracion } });
      const correlativo = previas + 1 + intento;
      try {
        baja = await this.prisma.bajaSunat.create({
          data: {
            empresaId,
            comprobanteId,
            tipo,
            fechaGeneracion,
            correlativo,
            identificador: identificadorBaja(tipo, fechaGeneracion, correlativo),
            motivo,
            usuarioId: usuario?.id ?? null,
            usuarioNombre: usuario?.nombre ?? null,
          },
        });
      } catch (e: any) {
        if (e?.code !== 'P2002') throw e;
      }
    }
    if (!baja) throw new BadRequestException('No se pudo reservar el número de la baja. Intenta de nuevo.');

    const emisor = { ruc: comp.empresa.ruc, razonSocial: comp.empresa.razonSocial };
    const fechaReferencia = diaLima(comp.fechaEmision);
    const cuerpo =
      tipo === 'RA'
        ? cuerpoComunicacionBaja({
            emisor,
            id: baja.identificador,
            fechaReferencia,
            fechaGeneracion,
            linea: { tipoDoc: comp.tipoDoc, serie: comp.serie, correlativo: comp.correlativo, motivo },
          })
        : cuerpoResumenAnulacion({
            emisor,
            id: baja.identificador,
            fechaReferencia,
            fechaGeneracion,
            linea: {
              tipoDoc: comp.tipoDoc,
              serie: comp.serie,
              correlativo: comp.correlativo,
              clienteTipoDoc: comp.cliente?.tipoDocumento?.codigo,
              clienteNroDoc: comp.cliente?.nroDoc,
              moneda: comp.tipoMoneda,
              total: comp.mtoImpVenta,
              gravadas: comp.mtoOperGravadas,
              exoneradas: comp.mtoOperExoneradas,
              inafectas: comp.mtoOperInafectas,
              exportacion: comp.mtoOperExportacion,
              igv: comp.mtoIGV,
            },
          });

    try {
      const envio = await this.sunat.enviarResumenBaja({
        empresaId,
        xmlFilename: `${comp.empresa.ruc}-${baja.identificador}`,
        raiz: tipo === 'RA' ? 'VoidedDocuments' : 'SummaryDocuments',
        cuerpo,
      });
      if (envio.estado === 'RECHAZADO' || (!envio.ticket && envio.estado !== 'ACEPTADO')) {
        await this.prisma.bajaSunat.update({
          where: { id: baja.id },
          data: { estado: 'RECHAZADA', mensaje: this.mensaje(envio.respuesta) || 'SUNAT no recibió la baja.', respuesta: (envio.respuesta ?? undefined) as any },
        });
      } else {
        await this.prisma.bajaSunat.update({
          where: { id: baja.id },
          data: { estado: 'ENVIADA', ticket: envio.ticket, respuesta: (envio.respuesta ?? undefined) as any },
        });
        if (envio.estado === 'ACEPTADO') await this.aplicarAceptada(baja.id, envio.respuesta);
        else
          for (let i = 0; i < this.consultasInmediatas; i++) {
            await espera(this.esperaConsultaMs);
            if ((await this.revisar(baja.id)) !== 'ENVIADA') break;
          }
      }
    } catch (e: any) {
      await this.prisma.bajaSunat.update({
        where: { id: baja.id },
        data: { estado: 'ERROR', mensaje: String(e?.response?.data?.message || e?.message || e).slice(0, 500) },
      });
      throw new BadRequestException(`No se pudo enviar la baja: ${e?.message || 'error del proveedor'}. El comprobante sigue vigente.`);
    }
    return this.estado(empresaId, comprobanteId);
  }

  /** Consulta el resultado de una baja enviada. Devuelve su estado. */
  async revisar(bajaId: number): Promise<string> {
    const baja = await this.prisma.bajaSunat.findUnique({ where: { id: bajaId } });
    if (!baja || baja.estado !== 'ENVIADA' || !baja.ticket) return baja?.estado ?? 'ERROR';
    try {
      // QPSE consulta el resumen por su nombre de archivo (RUC-RC-AAAAMMDD-n), no por el ticket.
      const empresa = await this.prisma.empresa.findUnique({ where: { id: baja.empresaId }, select: { ruc: true } });
      const r = await this.sunat.consultarTicketBaja(baja.empresaId, `${empresa?.ruc}-${baja.identificador}`);
      this.logger.log(`Baja ${baja.identificador} · ticket ${baja.ticket}: ${r.estado} (${JSON.stringify({ code: r.respuesta?.code, state: r.respuesta?.state_label, msg: r.respuesta?.message ?? r.respuesta?.mensaje }).slice(0, 300)})`);
      if (r.estado === 'ACEPTADO') return await this.aplicarAceptada(baja.id, r.respuesta);
      if (r.estado === 'RECHAZADO') {
        await this.prisma.bajaSunat.update({
          where: { id: baja.id },
          data: { estado: 'RECHAZADA', mensaje: this.mensaje(r.respuesta) || 'SUNAT rechazó la baja.', respuesta: (r.respuesta ?? undefined) as any },
        });
        return 'RECHAZADA';
      }
    } catch (e: any) {
      this.logger.warn(`Baja ${baja.identificador}: no se pudo consultar el ticket (${e?.message}).`);
    }
    return 'ENVIADA';
  }

  /** SUNAT aceptó: el comprobante se anula en el sistema con la anulación de siempre. */
  private async aplicarAceptada(bajaId: number, respuesta: any): Promise<string> {
    const baja = await this.prisma.bajaSunat.update({
      where: { id: bajaId },
      data: { estado: 'ACEPTADA', mensaje: null, respuesta: (respuesta ?? undefined) as any },
    });
    try {
      await this.comprobantes.anularComprobante(baja.comprobanteId, `Baja SUNAT ${baja.identificador}: ${baja.motivo}`, baja.empresaId, {
        porBajaSunat: true,
      });
    } catch (e: any) {
      // Ya anulado (por ejemplo, dos consultas a la vez): no es un error.
      if (!/ya está anulado/i.test(String(e?.message))) throw e;
    }
    return 'ACEPTADA';
  }

  private mensaje(respuesta: any): string {
    const partes = [
      respuesta?.message,
      respuesta?.mensaje,
      ...(Array.isArray(respuesta?.errors) ? respuesta.errors : []),
      ...(Array.isArray(respuesta?.errores) ? respuesta.errores : []),
    ].filter(Boolean);
    return partes.join(' · ').slice(0, 500);
  }

  /** Las bajas que quedaron esperando a SUNAT se terminan solas. */
  @Cron('*/10 * * * *')
  @ConCandado('baja-sunat-pendientes')
  async revisarPendientes() {
    if (process.env.SUNAT_JOBS_ENABLED === 'false') return;
    const pendientes = await this.prisma.bajaSunat.findMany({
      where: { estado: 'ENVIADA', ticket: { not: null } },
      select: { id: true },
      take: 50,
    });
    for (const b of pendientes) await this.revisar(b.id);
  }
}
