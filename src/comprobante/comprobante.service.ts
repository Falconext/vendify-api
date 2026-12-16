import { esGratuita } from './historial-ventas-producto';
import { normalizarCanalVenta } from './canal-venta';
import { esEnvioContraentrega } from '../envio-despacho/saldo-contraentrega';
import { codigoMedioExtra } from '../common/utils/medios-pago';
import { ventanaTurnoAbierto } from '../caja/turno-abierto';
import { resolverDespachoAgrupado, selectDespachoAgrupado } from '../envio-despacho/despacho-agrupado';
import { num, round3 } from '../common/utils/stock';
import {
  disponibleParaVenta,
  filtroReservaActiva,
} from '../common/utils/stock-disponible-sede';
import { mensajeSedeDistinta } from '../tienda/stock-tienda';
import { ventasDelUsuario } from '../common/utils/alcance-lectura';
import {
  PEDIDOS_SIN_CONVERTIR,
  alternativasBusquedaComprobante,
  idsDeExport,
  limpiarDescripcionFiltros,
  pideSinConvertir,
} from './filtros-listado';
import {
  MAX_FILAS_PDF,
  exportarTabla,
  type ArchivoExportado,
  type FormatoExport,
} from '../common/export/exportar-tabla';
import { tablaCuentasPorCobrar } from './exporte-cuentas-por-cobrar';
import { conCandadoDeConversion, idsDeOrigen } from './candado-conversion';
import { PreventasService } from '../preventas/preventas.service';
import {
  cargarAsignadoPreventa,
  claveProductoSede,
  empresaConPreventa,
  leerInterruptorPreventa,
} from '../preventas/preventa-stock';
import {
  lineasQuePidenPreventa,
  mensajePreventaIncompleta,
  resumenPreventaDeNota,
} from '../preventas/preventa-asignacion';
import { exigirOperacionLibre, operacionesDelDetalle } from '../pago/nro-operacion-unico';
import { lineasPagoMixto } from '../common/utils/pago-mixto';
import { stockEnEdicion } from './stock-edicion-informal';
import {
  cobroDeEdicion,
  fecharPagosEdicion,
  type PagoAnterior,
} from './pagos-edicion';
import {
  cobradoEnOrigenOT,
  descontarDeLineas,
  ORIGENES_DE_NOTA_DE_VENTA,
} from './cobrado-en-origen';
import {
  mudarDespachoDelPedido,
  vendedorHeredadoDelPedido,
} from './pedido-a-nota-venta';
import {
  MEDIOS_CON_CUENTA,
  MEDIOS_CORREGIBLES,
  comprobanteCorregido,
  etiquetaCuenta,
  normalizarMedio,
  referenciaReal,
  turnoQueContiene,
} from './corregir-medio-pago';
import {
  lineasDetalleAdicional,
  normalizarDetalleAdicional,
} from './detalle-adicional';
import { fechaLima, vencimientoCobro } from './utils/vencimiento-cobro';
import {
  FORMAL_VIVO,
  NOTA_SIN_CONVERTIR,
  SELECT_CONVERSION,
  filtroEstadoPagoNota,
  formalDeNota,
  formalSigueVivo,
} from './convertidos';
import {
  SIN_NOTAS_CONVERTIDAS,
  cuantoSumanLasConvertidas,
} from './convertidas-en-exportes';
import { notasEnParteDe } from './notas-en-parte';
import { saldoPorDevolver } from '../kardex/stock-no-descontado';
import { repartirPago } from './cobro-varias';
import { excesosSobreSaldo, lineasPorConvertir, totalDeLineas } from './saldo-por-convertir';
import {
  SunatValidezClient,
  SunatValidezResult,
} from '../common/utils/sunat-validez.client';
import { consultarCpeApiperu } from '../common/utils/apiperu-cpe.client';
import { resolverCuentaVinculada } from '../common/utils/cuenta-vinculada.util';
import { DEMO_MAX_COMPROBANTES } from '../common/demo-limits';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Inject,
  forwardRef,
  Logger,
  Optional,
} from '@nestjs/common';
import {
  Prisma,
  EstadoPago,
  EstadoProductoSerie,
  EstadoSunat,
  EstadoType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { KardexService } from '../kardex/kardex.service';
import { InventarioNotificacionesService } from '../notificaciones/inventario-notificaciones.service';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { ModuleRef } from '@nestjs/core';
import { avisoExcedenteDeAdelanto, excedenteDeAdelanto } from './excedente-adelanto';
import { S3Service } from '../s3/s3.service';
import {
  PdfGeneratorService,
  buildFiscalFormatoFc,
  buildTicketPx,
  TIPOS_INFORMALES,
  type FormatoPdf,
} from './pdf-generator.service';
import { generarQrSunatDataUrl } from './qr-sunat.util';
import { diaDeEnvio } from './dia-de-envio';
import { leerSecreto } from '../common/utils/secreto.util';
import {
  baseRetencion,
  esRetencion,
  importeNetoACobrar,
  montoRetenido,
  porcentajeRetenido,
} from './retencion';
import { numeroALetras } from './utils/numero-a-letras';
import { construirDescripcionVehiculo } from '../producto/ficha-tecnica-vehiculo';
import { ProductoLoteService } from '../producto/producto-lote.service';
import { EnviarSunatService } from './enviar-sunat.service';
import {
  isJambleProvider,
  resolveBillingProvider,
} from '../common/utils/billing-provider';
import { ComisionesService } from '../comisiones/comisiones.service';
import archiver = require('archiver');
import { PDFDocument } from 'pdf-lib';
import * as XLSX from 'xlsx';
// Fork drop-in de SheetJS 0.18.5 que SÍ escribe estilos de celda (la edición
// community de `xlsx` los ignora al escribir). Se usa solo en el export del
// panel de ventas, para que la columna Productos salga con salto de línea
// dentro de una sola celda (wrapText).
import * as XLSXStyle from 'xlsx-js-style';
import { XMLParser } from 'fast-xml-parser';

import { aplicarDescuentoGlobal } from './descuento-global';
import {
  agregarVentasPorProducto,
  totalesVentasPorProducto,
} from './ventas-por-producto';
import { debeRevisarDobleSubmit } from '../integraciones/idempotencia/anti-doble-submit';
import { afectacionDeLinea } from '../producto/afectacion-igv';
import { exigirDeLaEmpresa } from '../common/utils/pertenece-a-empresa';
import { generarTokenPdf, validarTokenPdf } from './token-pdf-publico';
import {
  leerAdjuntosSunat,
  pideSinAdjuntos,
  SIN_ADJUNTOS_SUNAT,
} from './adjuntos-sunat-listado';

const CAMPOS_DESPACHO_LISTA = {
  id: true,
  comprobanteId: true,
  estado: true,
  transportista: true,
  agenciaTransporte: true,
  tipoEnvio: true,
  agenciaDestino: true,
  direccionDestino: true,
  distrito: true,
  provincia: true,
  referencia: true,
  celularDest: true,
  nroPaquetes: true,
  turnoEnvio: true,
  creadoEn: true,
  // Para imprimir "Saldo contraentrega" en vez de crédito al reimprimir.
  montoCOD: true,
  tipoVentaReparto: true,
} as const;

import { ESTADOS_OT, esEstadoOT, filtroEstadoOT } from './utils/estado-ot';
import { problemasNotaCredito, problemasNotaDebito } from './reglas-nota';
import { contactoNegocio } from '../common/utils/contacto-negocio';
import {
  gratuitasSinValor,
  lineasACero,
  mensajeGratuitasSinValor,
  mensajeLineasACero,
  valorReferencialGratuito,
} from './linea-a-cero';
import {
  MAX_NOTAS_POR_LOTE,
  boletaDeNota,
  documentoCorto as documentoCortoNota,
  motivoNoEmitir,
  type EstadoConversion,
  type NotaParaBoleta,
} from './boleta-por-nota';

/** Notas que ya cuentan sobre el comprobante (emitidas o en camino a SUNAT). */
const ESTADOS_NOTA_VIGENTE: EstadoSunat[] = [
  EstadoSunat.EMITIDO,
  EstadoSunat.PENDIENTE,
  EstadoSunat.ENVIADO,
  EstadoSunat.FALLIDO_ENVIO,
  EstadoSunat.PENDIENTE_CONCILIACION,
];
/** DD/MM/AAAA HH:mm:ss en la hora del proceso (America/Lima), como FECHA/HORA del ticket. */
const fechaHoraDelTicket = (d: Date) => {
  const dos = (n: number) => String(n).padStart(2, '0');
  return `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()} ${dos(d.getHours())}:${dos(d.getMinutes())}:${dos(d.getSeconds())}`;
};

/** Tope de documentos del resumen en Excel (`exportar-resumen`). */
const MAX_EXPORT_RESUMEN = 20000;

@Injectable()
export class ComprobanteService {
  private readonly logger = new Logger(ComprobanteService.name);

  private readonly adminSistemaRole = 'ADMIN_SISTEMA';

  private esProductoServicio(atributosTecnicos?: Record<string, any> | null) {
    return (
      String(atributosTecnicos?.tipoProducto || '').toUpperCase() === 'SERVICIO'
    );
  }

  private getJambleCorrelativoFloor(
    empresaId: number,
    serie: string,
  ): number | null {
    // Format:
    // JAMBLE_CORRELATIVO_FLOOR="43:B001:60,43:F001:16,50:B001:120"
    const raw = String(process.env.JAMBLE_CORRELATIVO_FLOOR || '').trim();
    if (!raw) return null;

    const entries = raw
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
    for (const entry of entries) {
      const [empresa, serieCfg, floor] = entry
        .split(':')
        .map((v) => String(v || '').trim());
      if (!empresa || !serieCfg || !floor) continue;
      if (Number(empresa) !== empresaId) continue;
      if (serieCfg.toUpperCase() !== String(serie || '').toUpperCase())
        continue;
      const value = Number(floor);
      if (!Number.isNaN(value) && value > 0) return value;
    }
    return null;
  }

  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => KardexService))
    private readonly kardexService: KardexService,
    private readonly inventarioNotificaciones: InventarioNotificacionesService,
    private readonly s3Service: S3Service,
    private readonly pdfGenerator: PdfGeneratorService,
    private readonly loteService: ProductoLoteService,
    @Inject(forwardRef(() => EnviarSunatService))
    private readonly enviarSunatService: EnviarSunatService,
    @Optional() private readonly comisionesService: ComisionesService,
    // Solo para avisos al administrador (sobrante de adelanto); las specs no lo pasan.
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /**
   * `vendedorCampoId` y `listaPrecioId` llegan en el cuerpo y se guardan sin FK:
   * sin esto la venta (y su comisión) se podía atribuir a un usuario de otra
   * empresa, o quedar apuntando a la lista de precios de otra.
   */
  private async exigirVendedorYListaDeLaEmpresa(
    empresaId: number,
    input: { vendedorCampoId?: unknown; listaPrecioId?: unknown },
  ): Promise<void> {
    await exigirDeLaEmpresa(
      this.prisma,
      'usuario',
      [input?.vendedorCampoId as any],
      empresaId,
      'El vendedor seleccionado no pertenece a esta empresa',
    );
    try {
      await exigirDeLaEmpresa(
        this.prisma,
        'listaPrecio',
        [input?.listaPrecioId as any],
        empresaId,
        'La lista de precios no pertenece a esta empresa',
      );
    } catch (e) {
      // Una lista ya eliminada no es de nadie: la nota o el pedido que se está
      // convirtiendo la sigue nombrando (el comprobante guarda id y nombre sin
      // FK justamente para sobrevivir al borrado) y no debe bloquear la venta.
      const existe = await this.prisma.listaPrecio.count({
        where: { id: Number(input?.listaPrecioId) },
      });
      if (existe > 0) throw e;
    }
  }

  private normalizarMedioPago(value?: string) {
    return String(value || 'EFECTIVO')
      .trim()
      .toUpperCase();
  }

  private normalizarDetallePago(
    input: any,
    medioPago: string,
    montoObjetivo: number,
  ) {
    const objetivo = Math.max(0, this.round2(Number(montoObjetivo || 0)));
    const source = input && typeof input === 'object' ? input : {};
    const rawLines = Array.isArray(source.splitPayments)
      ? source.splitPayments
      : Array.isArray(source.pagos)
        ? source.pagos
        : [];

    const lines =
      rawLines.length > 0
        ? rawLines
        : [
            {
              method: source.method || medioPago,
              amount: source.amount || objetivo,
              referencia: source.referencia,
              cuentaBancariaId: source.cuentaBancariaId,
              tarjetaMarca: source.tarjetaMarca,
              tarjetaTipo: source.tarjetaTipo,
              tarjetaUltimos4: source.tarjetaUltimos4,
            },
          ];

    let restante = objetivo;
    return lines
      .map((line: any) => {
        const requestedAmount = this.round2(Number(line?.amount || 0));
        const amount =
          rawLines.length > 0 ? Math.min(requestedAmount, restante) : objetivo;
        restante = this.round2(restante - amount);
        return {
          method: this.normalizarMedioPago(line?.method),
          amount,
          referencia: String(line?.referencia || '').trim() || null,
          cuentaBancariaId: line?.cuentaBancariaId
            ? Number(line.cuentaBancariaId)
            : null,
          tarjetaMarca: String(line?.tarjetaMarca || '').trim() || null,
          tarjetaTipo: String(line?.tarjetaTipo || '').trim() || null,
          tarjetaUltimos4:
            String(line?.tarjetaUltimos4 || '')
              .replace(/\D/g, '')
              .slice(-4) || null,
        };
      })
      .filter((line: any) => line.amount > 0);
  }

  private async validarDetallePago(
    input: any,
    medioPago: string,
    montoObjetivo: number,
    empresaId: number,
  ) {
    const lines = this.normalizarDetallePago(input, medioPago, montoObjetivo);
    // La cuenta destino solo se exige si la empresa registró alguna cuenta
    // bancaria: si no lleva ese control (no quiere registrar ninguna), no la
    // bloqueamos — no hay nada que seleccionar y el frontend tampoco lo pide.
    const tieneCuentasBancarias =
      lines.some((l) => l.method === 'TRANSFERENCIA') &&
      (await this.prisma.cuentaBancaria.count({
        where: { empresaId, activo: true },
      })) > 0;
    for (const line of lines) {
      // Yape/Plin abonan directo a la cuenta bancaria vinculada de la empresa:
      // si el pago no trae cuenta, se asigna automáticamente la configurada.
      if (!line.cuentaBancariaId) {
        line.cuentaBancariaId = await resolverCuentaVinculada(
          this.prisma,
          empresaId,
          line.method,
        );
      }
      // El N° de operación/voucher es opcional: se puede emitir sin él y
      // registrarlo después (algunos clientes emiten la factura antes de pagar).
      if (line.method === 'TRANSFERENCIA') {
        if (!line.cuentaBancariaId && tieneCuentasBancarias) {
          throw new BadRequestException(
            'El pago por transferencia requiere cuenta bancaria destino',
          );
        }
        if (line.cuentaBancariaId) {
          const cuenta = await this.prisma.cuentaBancaria.findFirst({
            where: { id: line.cuentaBancariaId, empresaId, activo: true },
            select: { id: true },
          });
          if (!cuenta) {
            throw new BadRequestException(
              'La cuenta bancaria destino no pertenece a la empresa o está inactiva',
            );
          }
        }
      }
    }
    return lines;
  }

  private async registrarPagosDeEmision(params: {
    comprobanteId: number;
    empresaId: number;
    usuarioId?: number;
    medioPago: string;
    paymentDetails?: any;
    splitPayments?: any[];
    montoPagado: number;
    documento: string;
    fecha?: Date;
    /** Solo al editar: los pagos que la nota tenía, para conservar sus fechas. */
    pagosAnteriores?: PagoAnterior[];
    /** Parte de `montoPagado` que ya se cobró en otro documento (la OT de origen): no se registra. */
    yaCobradoFuera?: number;
  }) {
    const montoPagado = this.round2(Number(params.montoPagado || 0));
    if (montoPagado <= 0) return;
    // El desglose de pago (split) puede venir como campo top-level `splitPayments` del DTO
    // o anidado en `paymentDetails`. Fusionar el top-level cuando no venga anidado, para no
    // perderlo y registrar un pago único por `medioPago` en lugar del desglose real.
    const source =
      params.splitPayments?.length && !params.paymentDetails?.splitPayments
        ? { ...(params.paymentDetails || {}), splitPayments: params.splitPayments }
        : params.paymentDetails;
    const lines = await this.validarDetallePago(
      source,
      params.medioPago,
      montoPagado,
      params.empresaId,
    );
    if (lines.length === 0) return;
    const nuevas = params.yaCobradoFuera
      ? descontarDeLineas(lines, params.yaCobradoFuera)
      : lines;
    if (nuevas.length === 0) return;

    const fechaNueva = params.fecha ?? new Date();
    const filas = params.pagosAnteriores
      ? fecharPagosEdicion(params.pagosAnteriores, nuevas, fechaNueva)
      : nuevas.map((line: any) => ({ ...line, fecha: fechaNueva, usuarioId: null }));

    // Al editar, la línea que viene de un cobro anterior conserva lo que ese
    // cobro tenía (ver pagos-edicion.ts). Lo que la pantalla sí manda —un N° de
    // operación o una cuenta corregidos— manda sobre lo guardado.
    await this.prisma.pago.createMany({
      data: filas.map((line: any) => {
        const original = line.original ?? {};
        return {
          comprobanteId: params.comprobanteId,
          empresaId: params.empresaId,
          usuarioId: line.usuarioId ?? params.usuarioId ?? null,
          fecha: line.fecha,
          monto: line.amount,
          medioPago: line.method,
          observacion:
            original.observacion || `Pago registrado al emitir ${params.documento}`,
          referencia: line.referencia || original.referencia || params.documento,
          cuentaBancariaId: line.cuentaBancariaId ?? original.cuentaBancariaId ?? undefined,
          comprobanteUrl: original.comprobanteUrl ?? undefined,
          dirigidoA: original.dirigidoA ?? undefined,
          vendedorId: original.vendedorId ?? undefined,
          vendedorNombre: original.vendedorNombre ?? undefined,
        };
      }),
    });
  }

  async listarTipoOperacion() {
    return this.prisma.tipoOperacion.findMany({ orderBy: { codigo: 'asc' } });
  }

  async listarTiposDetraccion() {
    return this.prisma.tipoDetraccion.findMany({
      where: { activo: true },
      orderBy: { codigo: 'asc' },
    });
  }

  async listarMediosPagoDetraccion() {
    return this.prisma.medioPagoDetraccion.findMany({
      where: { activo: true },
      orderBy: { codigo: 'asc' },
    });
  }

  async listar(params: {
    empresaId: number;
    sedeId?: number;
    usuarioId?: number;
    tipoComprobante: 'FORMAL' | 'INFORMAL' | 'COTIZACION' | 'TODOS';
    search?: string;
    page?: number;
    limit?: number;
    sort?: string;
    order?: 'asc' | 'desc';
    fechaInicio?: string;
    fechaFin?: string;
    estado?: string;
    tipoDoc?: string;
    estadoPago?: string;
    estadoOT?: string;
    soloPendientesSunat?: string | boolean;
    /** Filtro rápido "Pedidos sin convertir" (ver filtros-listado.ts). */
    sinConvertir?: string | boolean;
    /**
     * Sin XML/CDR en cada fila (ver adjuntos-sunat-listado.ts). Lo pide la web;
     * la app móvil todavía baja el XML y el CDR desde el listado, por eso no es
     * el comportamiento por defecto.
     */
    sinAdjuntos?: string | boolean;
    /** Solo los que llevan este producto (o una de sus variantes). */
    productoId?: number;
    clienteId?: number;
  }) {
    const {
      empresaId,
      usuarioId,
      tipoComprobante,
      search,
      page = 1,
      limit = 10,
      sort = 'id',
      order = 'desc',
      fechaInicio,
      fechaFin,
      estado,
      tipoDoc,
      estadoPago,
    } = params;

    try {
      const skip = (page - 1) * limit;
      const normalizedEstado =
        typeof estado === 'string' && estado.trim().length > 0
          ? estado.trim().toUpperCase()
          : undefined;
      const validEstadosSunat = new Set(Object.values(EstadoSunat));
      const estadoSunatFilter =
        normalizedEstado &&
        validEstadosSunat.has(normalizedEstado as EstadoSunat)
          ? (normalizedEstado as EstadoSunat)
          : undefined;

      if (
        tipoComprobante === 'FORMAL' &&
        normalizedEstado &&
        !estadoSunatFilter
      ) {
        this.logger.warn(
          `Filtro estado inválido recibido en listar: "${estado}". Se ignorará el filtro estadoEnvioSunat.`,
        );
      }

      const tiposFormales = ['01', '03', '07', '08'];
      const tiposInformales = ['TICKET', 'NV', 'RH', 'CP', 'NP', 'OT'];
      const tiposCotizacion = ['COT'];

      let tiposPermitidos: string[];
      if (tipoComprobante === 'FORMAL') {
        tiposPermitidos = tiposFormales;
      } else if (tipoComprobante === 'COTIZACION') {
        tiposPermitidos = tiposCotizacion;
      } else if (tipoComprobante === 'TODOS') {
        tiposPermitidos = [...tiposFormales, ...tiposInformales];
      } else {
        tiposPermitidos = tiposInformales;
      }

      // Validar tipoDoc si viene
      if (tipoDoc && !tiposPermitidos.includes(tipoDoc)) {
        throw new BadRequestException(
          `El tipo de documento debe ser uno de: ${tiposPermitidos.join(', ')}`,
        );
      }

      let adjustedFechaInicio: string | undefined;
      let adjustedFechaFin: string | undefined;
      if (fechaInicio) {
        adjustedFechaInicio = new Date(
          `${fechaInicio}T00:00:00.000-05:00`,
        ).toISOString();
      }
      if (fechaFin) {
        adjustedFechaFin = new Date(
          `${fechaFin}T23:59:59.999-05:00`,
        ).toISOString();
      }

      // Build sedeId filter — for the principal sede also include legacy records (sedeId=null)
      let sedeFilter: any = {};
      if (params.sedeId) {
        const esPrincipal = await this.prisma.sede.findFirst({
          where: { empresaId, id: params.sedeId, esPrincipal: true },
          select: { id: true },
        });
        if (esPrincipal) {
          // Legacy comprobantes were created with sedeId=null before the JWT fix
          sedeFilter = {
            AND: [{ OR: [{ sedeId: params.sedeId }, { sedeId: null }] }],
          };
        } else {
          sedeFilter = { sedeId: params.sedeId };
        }
      }

      const where: any = {
        empresaId,
        ...sedeFilter,
        ...ventasDelUsuario(usuarioId),
        tipoDoc: { in: tipoDoc ? [tipoDoc] : tiposPermitidos },
        // Misma búsqueda que el exporte (filtros-listado.ts).
        ...(search ? { OR: alternativasBusquedaComprobante(search) } : {}),
        ...(fechaInicio || fechaFin
          ? {
              fechaEmision: {
                ...(adjustedFechaInicio
                  ? { gte: adjustedFechaInicio as any }
                  : {}),
                ...(adjustedFechaFin ? { lte: adjustedFechaFin as any } : {}),
              },
            }
          : {}),
        ...(tipoComprobante === 'FORMAL' && estadoSunatFilter
          ? { estadoEnvioSunat: estadoSunatFilter }
          : {}),
        ...(['INFORMAL', 'TODOS'].includes(tipoComprobante) && estadoPago
          ? filtroEstadoPagoNota(estadoPago)
          : {}),
        ...(String(params.soloPendientesSunat) === 'true'
          ? {
              // Debe coincidir con el conteo del dashboard (dashboard.service):
              // pendientes = PENDIENTE + FALLIDO_ENVIO + RECHAZADO.
              estadoEnvioSunat: {
                in: [
                  EstadoSunat.PENDIENTE,
                  EstadoSunat.FALLIDO_ENVIO,
                  EstadoSunat.RECHAZADO,
                ],
              },
            }
          : {}),
      };
      // Filtro "Fabricación": solo órdenes de trabajo en ese estado.
      const condicionOT = filtroEstadoOT(params.estadoOT);
      if (condicionOT && tiposPermitidos.includes('OT')) {
        where.tipoDoc = 'OT';
        where.AND = [...(where.AND ?? []), condicionOT];
      }
      // Filtro rápido "Pedidos sin convertir".
      if (pideSinConvertir(params.sinConvertir) && tiposPermitidos.includes('NP')) {
        where.AND = [...(where.AND ?? []), PEDIDOS_SIN_CONVERTIR];
      }
      // Filtro por cliente y por producto (historial de precios: "¿a cuánto
      // le dejé esto a este cliente?").
      const { condiciones: condProductoCliente, idsProducto: idsProductoFiltro } =
        await this.filtroProductoCliente(empresaId, params.productoId, params.clienteId);
      if (condProductoCliente.length) {
        where.AND = [...(where.AND ?? []), ...condProductoCliente];
      }

      const sinAdjuntos = pideSinAdjuntos(params.sinAdjuntos);
      const [rawItems, totalDb] = await Promise.all([
        this.prisma.comprobante.findMany({
          where,
          skip,
          take: limit,
          orderBy: [{ [sort]: order }, { id: 'desc' }] as any,
          ...(sinAdjuntos ? { omit: SIN_ADJUNTOS_SUNAT } : {}),
          include: {
            cliente: {
              select: {
                id: true,
                nombre: true,
                nroDoc: true,
                persona: true,
                telefono: true,
              },
            },
            detalles: {
              select: {
                // Sin la afectación de la línea el POS convertía con la de la
                // empresa: con Ley de Amazonía lo gravado salía exonerado, y
                // sin ella lo exonerado salía con IGV (FRUTA PURA, 30-10).
                tipAfeIgv: true,
                // productoId: al convertir una Nota de Venta el POS rearma las
                // líneas desde aquí.
                productoId: true,
                producto: {
                  // codigo/codigoBarras: el PDF e impresión que salen desde la
                  // lista los ponen en la columna CÓDIGO (sin ellos, "-").
                  select: { id: true, descripcion: true, imagenUrl: true, tipoAfectacionIGV: true, codigo: true, codigoBarras: true },
                },
                unidad: true,
                descripcion: true,
                detalleAdicional: true,
                cantidad: true,
                mtoValorUnitario: true,
                mtoValorVenta: true,
                mtoBaseIgv: true,
                porcentajeIgv: true,
                igv: true,
                totalImpuestos: true,
                mtoPrecioUnitario: true,
                // Preventas: etiqueta "Preventa"/"Lista" del listado.
                esPreventa: true,
                cantidadAsignada: true,
              },
            },
            leyendas: { select: { code: true, value: true } },
            motivo: { select: { codigo: true, descripcion: true } },
            tipoOperacion: { select: { codigo: true, descripcion: true } },
            usuario: { select: { id: true, nombre: true } },
            sede: { select: { id: true, nombre: true, direccion: true } },
            envioDespacho: { select: CAMPOS_DESPACHO_LISTA },
            // Va en el envío de otra nota (un solo paquete): ver despacho-agrupado.ts.
            despachoAgrupado: selectDespachoAgrupado(CAMPOS_DESPACHO_LISTA),
            // Notas ya pedidas al proveedor (Notas de venta → Orden de compra).
            ordenesCompra: {
              where: { ordenCompra: { estado: { not: 'ANULADA' } } },
              select: { ordenCompra: { select: { id: true, numero: true, estado: true } } },
            },
          },
        }),
        this.prisma.comprobante.count({ where }),
      ]);

      const tipoLabels: Record<string, string> = {
        '01': 'FACTURA',
        '03': 'BOLETA',
        '07': 'NOTA DE CREDITO',
        '08': 'NOTA DE DEBITO',
        COT: 'COTIZACIÓN',
        TICKET: 'TICKET',
        NV: 'NOTA DE VENTA',
        RH: 'RECIBO POR HONORARIOS',
        CP: 'COMPROBANTE DE PAGO',
        NP: 'NOTA DE PEDIDO',
        OT: 'ORDEN DE TRABAJO',
      };

      // Detalles sin productoId (líneas guardadas sin vínculo, muy común en
      // cotizaciones re-versionadas o ítems agregados a mano con el mismo
      // nombre del producto): re-vincular por descripción exacta contra el
      // catálogo de la empresa, para recuperar el producto y su imagen.
      const descsSinVinculo = new Set<string>();
      for (const it of rawItems as any[]) {
        for (const det of it.detalles || []) {
          if (!det.producto && det.descripcion) {
            descsSinVinculo.add(String(det.descripcion).trim());
          }
        }
      }
      const productoPorDesc = new Map<string, any>();
      if (descsSinVinculo.size > 0) {
        const candidatos = await this.prisma.producto.findMany({
          where: {
            empresaId,
            estado: { in: ['ACTIVO', 'INACTIVO'] as any },
            descripcion: { in: [...descsSinVinculo], mode: 'insensitive' },
          },
          select: { id: true, descripcion: true, imagenUrl: true },
        });
        for (const p of candidatos) {
          productoPorDesc.set(String(p.descripcion).trim().toUpperCase(), p);
        }
      }

      // Firmar las imágenes de producto de los detalles (bucket S3 privado):
      // sin firma, la URL cruda da 403 y el carrito/precarga de cotizaciones
      // muestra las líneas sin imagen. Cache por key para no firmar la misma
      // imagen repetida en varios comprobantes.
      const firmaCache = new Map<string, string>();
      const firmarImagen = async (raw?: string | null): Promise<string | null> => {
        try {
          if (!raw) return null;
          const idx = raw.indexOf('amazonaws.com/');
          if (idx === -1) return raw;
          const cacheada = firmaCache.get(raw);
          if (cacheada) return cacheada;
          const key = raw.substring(idx + 'amazonaws.com/'.length).split('?')[0];
          const signed = (await this.s3Service.getSignedGetUrl(key, 3600)) || raw;
          firmaCache.set(raw, signed);
          return signed;
        } catch {
          return raw ?? null;
        }
      };

      // Conversión: para las notas informales (NV/NP/TICKET/OT), detectar si ya
      // fueron convertidas a un comprobante formal (boleta/factura). Se resuelve en
      // UNA sola consulta para evitar N+1.
      const informalIds = (rawItems as any[])
        .filter((it) =>
          ['NV', 'NP', 'TICKET', 'OT', 'CP', 'RH'].includes(it.tipoDoc),
        )
        .map((it) => it.id);
      const convertidoMap = new Map<number, string>();
      // Formales de cada nota, para saber si quedó algo sin convertir.
      const derivadosPorNota = new Map<number, { mtoImpVenta: number; detalles: any[] }[]>();
      const consolidadas = new Set<number>();
      // Notas con una venta VIVA (la anulada no cuenta): para la preventa.
      const conVentaViva = new Set<number>();
      if (informalIds.length > 0) {
        const derivados = await this.prisma.comprobante.findMany({
          where: { comprobanteOrigenId: { in: informalIds } },
          orderBy: { id: 'asc' },
          select: {
            comprobanteOrigenId: true,
            serie: true,
            correlativo: true,
            mtoImpVenta: true,
            estadoEnvioSunat: true,
            detalles: { select: { productoId: true, descripcion: true, cantidad: true } },
          },
        });
        for (const d of derivados) {
          if (d.comprobanteOrigenId == null) continue;
          // Preventa: la venta rechazada sigue cerrando el pedido, como en
          // PEDIDO_PREVENTA_ABIERTO; su stock no volvió (solo la anulada lo devuelve).
          if (String(d.estadoEnvioSunat) !== 'ANULADO') conVentaViva.add(d.comprobanteOrigenId);
          // Un formal anulado o RECHAZADO por SUNAT ya no es la venta de la
          // nota: no la marca convertida ni cuenta como parte emitida, igual
          // que en `formalQueContieneNota` (ver convertidos.ts).
          if (!formalSigueVivo(d.estadoEnvioSunat)) continue;
          const lista = derivadosPorNota.get(d.comprobanteOrigenId) ?? [];
          lista.push({ mtoImpVenta: Number(d.mtoImpVenta || 0), detalles: d.detalles });
          derivadosPorNota.set(d.comprobanteOrigenId, lista);
          if (!convertidoMap.has(d.comprobanteOrigenId)) {
            convertidoMap.set(
              d.comprobanteOrigenId,
              `${d.serie}-${String(d.correlativo).padStart(8, '0')}`,
            );
          }
        }
        // Notas facturadas junto con otras (ComprobanteOrigenExtra).
        const extras = await this.prisma.comprobanteOrigenExtra.findMany({
          where: { origenId: { in: informalIds } },
          select: {
            origenId: true,
            formal: { select: { serie: true, correlativo: true, estadoEnvioSunat: true } },
          },
        });
        for (const x of extras) {
          conVentaViva.add(x.origenId);
          if (!formalSigueVivo(x.formal.estadoEnvioSunat)) continue;
          consolidadas.add(x.origenId);
          if (!convertidoMap.has(x.origenId)) {
            convertidoMap.set(x.origenId, `${x.formal.serie}-${String(x.formal.correlativo).padStart(8, '0')}`);
          }
        }
      }

      // Anulaciones aún no confirmadas por SUNAT.
      //
      // Una factura/boleta se marca ANULADO en cuanto se emite su nota de crédito
      // de anulación (motivo 01/06), sin esperar el CDR: así deja de contar en
      // caja, reportes y cobranzas de inmediato. Pero mientras esa nota no sea
      // aceptada, la anulación NO existe ante SUNAT — y la pantalla mostraba
      // "Anulado" a secas, que es afirmar algo que todavía no es cierto.
      // Este flag deja que la UI lo diga con precisión ("Anulación en trámite").
      const anulacionEnTramite = new Set<number>();
      // Distingue "SUNAT todavía no responde" de "el envío falló y nadie lo está
      // procesando": la primera se resuelve sola, la segunda necesita a alguien.
      const anulacionNoConfirmada = new Set<number>();
      try {
        const anulados = (rawItems as any[]).filter(
          (it) =>
            String(it.estadoEnvioSunat) === 'ANULADO' &&
            ['01', '03'].includes(it.tipoDoc),
        );
        if (anulados.length > 0) {
          // `numDocAfectado` se guarda tal cual lo manda el emisor, con el
          // correlativo con o sin ceros a la izquierda: se buscan ambas formas.
          const refs = new Map<string, number>();
          for (const it of anulados) {
            for (const corr of [
              String(it.correlativo),
              String(it.correlativo).padStart(8, '0'),
            ]) {
              refs.set(`${it.serie}-${corr}`.toUpperCase(), it.id);
            }
          }
          const notasSinAceptar = await this.prisma.comprobante.findMany({
            where: {
              empresaId,
              tipoDoc: '07',
              numDocAfectado: { in: [...refs.keys()] },
              estadoEnvioSunat: {
                in: [
                  EstadoSunat.PENDIENTE,
                  EstadoSunat.FALLIDO_ENVIO,
                  EstadoSunat.RECHAZADO,
                  EstadoSunat.PENDIENTE_CONCILIACION,
                ],
              },
              motivo: { codigo: { in: ['01', '06'] } },
            },
            select: { numDocAfectado: true, estadoEnvioSunat: true },
          });
          for (const nota of notasSinAceptar) {
            const id = refs.get(String(nota.numDocAfectado).toUpperCase());
            if (id == null) continue;
            anulacionEnTramite.add(id);
            // RECHAZADO / FALLIDO_ENVIO: la nota ni siquiera está en manos de
            // SUNAT. Llamar a eso "en trámite" sugiere que algo avanza cuando en
            // realidad está detenido esperando que alguien intervenga.
            if (
              nota.estadoEnvioSunat === EstadoSunat.RECHAZADO ||
              nota.estadoEnvioSunat === EstadoSunat.FALLIDO_ENVIO
            ) {
              anulacionNoConfirmada.add(id);
            }
          }
        }
      } catch (e: any) {
        // Es solo un matiz de presentación: si falla, la lista sigue igual que antes.
        this.logger.warn(
          `No se pudo calcular anulaciones en trámite: ${e?.message}`,
        );
      }

      // En vez del XML y el CDR: si existen y qué respondió SUNAT.
      const adjuntos = sinAdjuntos
        ? await leerAdjuntosSunat(
            this.prisma as any,
            rawItems.filter((it) => tiposFormales.includes(it.tipoDoc)).map((it) => it.id),
          )
        : null;

      // Mapear etiqueta de comprobante (estadoPago/saldo ya vienen de DB si existen)
      const mapped = await Promise.all(
        rawItems.map(async (it) => {
          const comprobante = tipoLabels[it.tipoDoc] || it.tipoDoc;
          const detalles = await Promise.all(
            ((it as any).detalles || []).map(async (det: any) => {
              // Producto del detalle, o el re-vinculado por descripción exacta.
              const producto =
                det.producto ??
                (det.descripcion
                  ? productoPorDesc.get(
                      String(det.descripcion).trim().toUpperCase(),
                    ) ?? null
                  : null);
              return {
                ...det,
                producto: producto
                  ? {
                      ...producto,
                      imagenUrlDisplay: await firmarImagen(producto.imagenUrl),
                    }
                  : null,
              };
            }),
          );
          resolverDespachoAgrupado(it as any);
          // Convertida solo en parte: lo que falta, para ofrecer "Convertir
          // saldo" (ver saldo-por-convertir.ts). Misma regla que valida la
          // conversión.
          let porConvertir: { detalles: any[]; total: number; yaCobrado: number } | null = null;
          const formales = derivadosPorNota.get(it.id);
          if (formales?.length && !consolidadas.has(it.id)) {
            const pendientes = lineasPorConvertir(detalles, formales.flatMap((f) => f.detalles));
            if (pendientes.length > 0) {
              const cobrado = Math.max(
                0,
                Number(it.mtoImpVenta || 0) - Number((it as any).saldo || 0),
              );
              const yaEmitido = formales.reduce((a, f) => a + f.mtoImpVenta, 0);
              const total = totalDeLineas(pendientes);
              // Nota cobrada entera: el saldo también (mismo criterio que la conversión).
              const notaPagada = Number((it as any).saldo || 0) <= 0.01;
              porConvertir = {
                detalles: pendientes,
                total,
                yaCobrado: notaPagada ? total : this.round2(Math.max(0, cobrado - yaEmitido)),
              };
            }
          }
          return {
            ...it,
            ...(adjuntos
              ? (adjuntos.get(it.id) ?? {
                  tieneXml: false,
                  tieneCdr: false,
                  sunatCode: null,
                  sunatCdrEstado: null,
                })
              : {}),
            detalles,
            comprobante,
            convertidoA: convertidoMap.get(it.id) ?? null,
            porConvertir,
            // Preventa del pedido (solo mientras sigue abierto): cuántas líneas
            // son preventa y cuántas esperan mercadería. Null si no tiene.
            preventa:
              it.tipoDoc === 'NP' &&
              String(it.estadoEnvioSunat) !== 'ANULADO' &&
              !conVentaViva.has(it.id)
                ? resumenPreventaDeNota(detalles as any[])
                : null,
            // Con el filtro de producto: a cuánto salió ese producto en este
            // comprobante (precio por unidad con IGV, ya con su descuento).
            ...(idsProductoFiltro
              ? {
                  lineasDelProducto: ((it as any).detalles || [])
                    .filter((d: any) => idsProductoFiltro!.includes(Number(d.productoId)))
                    .map((d: any) => ({
                      productoId: d.productoId,
                      descripcion: d.descripcion,
                      cantidad: Number(d.cantidad) || 0,
                      // En la gratuita el campo guarda el valor referencial: no se cobró.
                      gratuito: esGratuita(d.tipAfeIgv),
                      precioUnitario: esGratuita(d.tipAfeIgv) ? 0 : Number(d.mtoPrecioUnitario) || 0,
                    })),
                }
              : {}),
            anulacionEnTramite: anulacionEnTramite.has(it.id),
            anulacionEstado: anulacionNoConfirmada.has(it.id)
              ? 'NO_CONFIRMADA'
              : anulacionEnTramite.has(it.id)
                ? 'EN_TRAMITE'
                : null,
          } as any;
        }),
      );

      return { comprobantes: mapped, total: totalDb, page, limit };
    } catch (error: any) {
      this.logger.error(
        `Error al listar comprobantes: ${error?.message || 'Error desconocido'}`,
      );
      throw error;
    }
  }

  /**
   * Cuentas por Cobrar: devuelve TODOS los comprobantes con saldo pendiente
   * de la empresa (sin paginar), aplicando el MISMO criterio que el
   * indicador "Por Cobrar" del dashboard para que ambos coincidan.
   *
   * El módulo anterior consumía `comprobante/listar` (paginado por id desc,
   * limit 50) y filtraba `saldo > 0` en el cliente; los receivables más
   * antiguos que caían fuera de la primera página desaparecían del total.
   * Aquí se filtra en la base de datos, por lo que el conteo y el total son
   * exactos.
   */
  async cuentasPorCobrar(params: {
    empresaId: number;
    sedeId?: number | null;
    usuarioId?: number;
    search?: string;
    fechaInicio?: string;
    fechaFin?: string;
    estadoPago?: string;
  }) {
    const { empresaId, usuarioId, search, fechaInicio, fechaFin, estadoPago } =
      params;

    // Filtro de sede: para la sede principal se incluyen también los
    // comprobantes legacy con sedeId=null (mismo criterio que `listar`).
    let sedeFilter: any = {};
    if (params.sedeId) {
      const esPrincipal = await this.prisma.sede.findFirst({
        where: { empresaId, id: params.sedeId, esPrincipal: true },
        select: { id: true },
      });
      sedeFilter = esPrincipal
        ? { OR: [{ sedeId: params.sedeId }, { sedeId: null }] }
        : { sedeId: params.sedeId };
    }

    let adjustedFechaInicio: string | undefined;
    let adjustedFechaFin: string | undefined;
    if (fechaInicio) {
      adjustedFechaInicio = new Date(
        `${fechaInicio}T00:00:00.000-05:00`,
      ).toISOString();
    }
    if (fechaFin) {
      adjustedFechaFin = new Date(
        `${fechaFin}T23:59:59.999-05:00`,
      ).toISOString();
    }

    // Permite acotar por estadoPago desde el filtro del módulo, pero siempre
    // dentro de los estados que representan una cuenta por cobrar.
    const estadosCobrables: EstadoPago[] = [
      EstadoPago.PENDIENTE_PAGO,
      EstadoPago.PAGO_PARCIAL,
    ];
    const estadoPagoFilter =
      estadoPago && estadosCobrables.includes(estadoPago as EstadoPago)
        ? { estadoPago: estadoPago as EstadoPago }
        : { estadoPago: { in: estadosCobrables } };

    const where: any = {
      empresaId,
      ...sedeFilter,
      ...ventasDelUsuario(usuarioId),
      ...estadoPagoFilter,
      // Excluye pedidos preliminares (NP), cotizaciones (COT) y notas de
      // crédito (07); mismo criterio que el dashboard.
      tipoDoc: { notIn: ['NP', 'COT', '07'] },
      estadoEnvioSunat: { not: EstadoSunat.ANULADO },
      saldo: { gt: 0 },
      // Ya convertido: la deuda viva es la del documento que salió de él, no la
      // suya. Una Orden de Trabajo con adelanto queda en PAGO_PARCIAL para
      // siempre —su saldo se cobra al emitir la nota, no en la orden—, así que
      // sin esto el cliente aparecía debiendo dos veces lo mismo: una en la OT
      // y otra en la nota. Vale para cualquier conversión, no solo la de OT.
      ...NOTA_SIN_CONVERTIR,
      ...(search
        ? {
            OR: [
              { serie: { contains: search, mode: 'insensitive' } },
              ...(Number.isNaN(+search)
                ? []
                : [{ correlativo: parseInt(search, 10) }]),
              { cliente: { nroDoc: { contains: search, mode: 'insensitive' } } },
              { cliente: { nombre: { contains: search, mode: 'insensitive' } } },
              // Empresas que registran clientes solo con celular (WhatsApp).
              { cliente: { telefono: { contains: search } } },
            ],
          }
        : {}),
      ...(adjustedFechaInicio || adjustedFechaFin
        ? {
            fechaEmision: {
              ...(adjustedFechaInicio ? { gte: adjustedFechaInicio } : {}),
              ...(adjustedFechaFin ? { lte: adjustedFechaFin } : {}),
            },
          }
        : {}),
    };

    const rawItems = await this.prisma.comprobante.findMany({
      where,
      orderBy: { fechaEmision: 'desc' },
      include: {
        cliente: {
          select: {
            id: true,
            nombre: true,
            nroDoc: true,
            persona: true,
            telefono: true,
          },
        },
        detalles: {
          select: {
            tipAfeIgv: true,
            producto: {
              // codigo/codigoBarras: el PDF e impresión que salen desde la
              // lista los ponen en la columna CÓDIGO (sin ellos, "-").
              select: { id: true, descripcion: true, imagenUrl: true, tipoAfectacionIGV: true, codigo: true, codigoBarras: true },
            },
            unidad: true,
            descripcion: true,
            detalleAdicional: true,
            cantidad: true,
            mtoValorUnitario: true,
            mtoValorVenta: true,
            mtoBaseIgv: true,
            porcentajeIgv: true,
            igv: true,
            totalImpuestos: true,
            mtoPrecioUnitario: true,
          },
        },
        leyendas: { select: { code: true, value: true } },
        motivo: { select: { codigo: true, descripcion: true } },
        tipoOperacion: { select: { codigo: true, descripcion: true } },
        usuario: { select: { id: true, nombre: true } },
        sede: { select: { id: true, nombre: true, direccion: true } },
      },
    });

    const tipoLabels: Record<string, string> = {
      '01': 'FACTURA',
      '03': 'BOLETA',
      '07': 'NOTA DE CREDITO',
      '08': 'NOTA DE DEBITO',
      COT: 'COTIZACIÓN',
      TICKET: 'TICKET',
      NV: 'NOTA DE VENTA',
      RH: 'RECIBO POR HONORARIOS',
      CP: 'COMPROBANTE DE PAGO',
      NP: 'NOTA DE PEDIDO',
      OT: 'ORDEN DE TRABAJO',
    };

    const hoy = fechaLima(new Date());
    let totalPorCobrar = 0;
    let vencidos = 0;
    let porVencer = 0;

    const comprobantes = rawItems.map((it) => {
      const saldo = Number(it.saldo ?? 0);
      totalPorCobrar += saldo;
      // Por la fecha real de la cuota o del crédito: ver vencimiento-cobro.ts.
      const vencimiento = vencimientoCobro(it, hoy);
      if (vencimiento.situacion === 'VENCIDO') vencidos += 1;
      if (vencimiento.situacion === 'POR_VENCER') porVencer += 1;
      return {
        ...it,
        comprobante: tipoLabels[it.tipoDoc] || it.tipoDoc,
        vencimiento,
      } as any;
    });

    return {
      comprobantes,
      resumen: {
        cantidad: comprobantes.length,
        totalPorCobrar: Number(totalPorCobrar.toFixed(2)),
        vencidos,
        porVencer,
      },
    };
  }

  /**
   * Excel / PDF de las cuentas por cobrar. Sale del MISMO listado (mismo
   * alcance de sede y vendedor), con los dos filtros que la pantalla aplica en
   * el navegador (cliente y vencimiento).
   */
  async exportarCuentasPorCobrar(
    params: Parameters<ComprobanteService['cuentasPorCobrar']>[0],
    pantalla: { clienteId?: number; vencimiento?: string },
    formato: FormatoExport,
  ): Promise<ArchivoExportado> {
    const [{ comprobantes }, empresa] = await Promise.all([
      this.cuentasPorCobrar(params),
      this.prisma.empresa.findUnique({
        where: { id: params.empresaId },
        select: { razonSocial: true, nombreComercial: true, ruc: true },
      }),
    ]);
    return exportarTabla(
      {
        ...tablaCuentasPorCobrar(comprobantes, { ...params, ...pantalla }),
        formato,
        empresa: empresa
          ? { nombre: empresa.nombreComercial || empresa.razonSocial, ruc: empresa.ruc }
          : null,
      },
      this.pdfGenerator,
    );
  }

  /**
   * Los correlativos que faltan en cada serie de la empresa.
   *
   * Un número que falta hay que poder EXPLICARLO ante SUNAT. Los huecos se
   * abren cuando SUNAT rechaza un comprobante por datos y la persona rehace la
   * venta antes de que el rechazado se borre: la nueva ya se llevó el número
   * siguiente. Desde que la emisión rellena huecos eso casi no vuelve a pasar,
   * pero los que ya existen quedan, y el contador necesita la lista con las
   * fechas entre las que se abrió cada uno para justificarlos.
   *
   * Solo mira Factura y Boleta: son las series que SUNAT fiscaliza.
   */
  async huecosDeCorrelativo(empresaId: number) {
    const filas = await this.prisma.$queryRaw<
      {
        serie: string;
        tipoDoc: string;
        desde: number;
        hasta: number;
        fecha_antes: Date;
        fecha_despues: Date;
      }[]
    >`
      WITH s AS (
        SELECT "tipoDoc", serie, correlativo, "fechaEmision",
               lead(correlativo)    OVER (PARTITION BY "tipoDoc", serie ORDER BY correlativo) AS sig,
               lead("fechaEmision") OVER (PARTITION BY "tipoDoc", serie ORDER BY correlativo) AS fecha_sig
        FROM "Comprobante"
        WHERE "empresaId" = ${empresaId} AND "tipoDoc" IN ('01', '03')
      )
      SELECT serie, "tipoDoc" AS "tipoDoc",
             (correlativo + 1)::int AS desde,
             (sig - 1)::int         AS hasta,
             "fechaEmision"         AS fecha_antes,
             fecha_sig              AS fecha_despues
      FROM s
      WHERE sig IS NOT NULL AND sig - correlativo > 1
      ORDER BY serie, desde`;

    return filas.map((f) => ({
      serie: f.serie,
      tipoDoc: f.tipoDoc,
      // Un rechazo seguido de varios reintentos puede dejar más de un número
      // junto, por eso es un rango y no un número suelto.
      desde: Number(f.desde),
      hasta: Number(f.hasta),
      cuantos: Number(f.hasta) - Number(f.desde) + 1,
      entre: [this.diaDe(f.fecha_antes), this.diaDe(f.fecha_despues)],
    }));
  }

  async siguienteCorrelativo(
    empresaId: number,
    tipoDoc: string,
    tipDocAfectado?: string,
  ) {
    console.log(
      '[ComprobanteService.siguienteCorrelativo] empresaId:',
      empresaId,
      'tipoDoc:',
      tipoDoc,
      'tipDocAfectado:',
      tipDocAfectado,
    );

    try {
      const tiposValidos = [
        '01',
        '03',
        '07',
        '08',
        'COT', // Cotización
        'TICKET',
        'NV',
        'RH',
        'CP',
        'NP',
        'OT',
      ];
      if (!tiposValidos.includes(tipoDoc)) {
        throw new BadRequestException('tipoDoc inválido');
      }
      if ((tipoDoc === '07' || tipoDoc === '08') && !tipDocAfectado) {
        throw new BadRequestException('tipDocAfectado requerido para notas');
      }
      // Reusar la misma lógica centralizada para serie y correlativo
      const { serie, correlativo } = await this.obtenerSerieYCorrelativo(
        tipoDoc,
        tipDocAfectado ?? null,
        empresaId,
        // La pantalla pide el número ANTES de emitir: se asume hoy, que es la
        // fecha con la que se va a emitir salvo que la cambien a mano.
        new Date(),
      );
      console.log(
        '[ComprobanteService.siguienteCorrelativo] Success - serie:',
        serie,
        'correlativo:',
        correlativo,
      );
      return { serie, correlativo };
    } catch (error: any) {
      console.error(
        '[ComprobanteService.siguienteCorrelativo] ❌ ERROR:',
        error.message,
      );
      console.error(
        '[ComprobanteService.siguienteCorrelativo] Error code:',
        error.code,
      );
      console.error(
        '[ComprobanteService.siguienteCorrelativo] Full error:',
        JSON.stringify(error, null, 2),
      );
      throw error;
    }
  }

  async detalle(
    empresaId: number,
    serie: string,
    correlativo: number,
    sedeId?: number,
  ) {
    const comp = await this.prisma.comprobante.findFirst({
      where: { empresaId, serie, correlativo, ...(sedeId ? { sedeId } : {}) },
      include: {
        cliente: true,
        detalles: {
          include: {
            producto: true,
            lote: { select: { lote: true, fechaVencimiento: true } },
          },
        },
        pagos: true,
      },
    });
    if (!comp) throw new NotFoundException('Comprobante no encontrado');
    return comp;
  }

  /**
   * De quién es un comprobante: lo justo para decidir si un vendedor puede
   * abrirlo o editarlo (ver restricciones-vendedor.ts). Null si no existe.
   */
  async duenoDelComprobante(id: number, empresaId: number) {
    return this.prisma.comprobante.findFirst({
      where: { id, empresaId },
      select: {
        tipoDoc: true,
        usuarioId: true,
        vendedorCampoId: true,
        comprobanteOrigen: { select: { usuarioId: true, vendedorCampoId: true } },
      },
    });
  }

  async obtenerPorId(empresaId: number, id: number, sedeId?: number) {
    let sedeFilter: any = {};
    if (sedeId) {
      const esPrincipal = await this.prisma.sede.findFirst({
        where: { empresaId, id: sedeId, esPrincipal: true },
        select: { id: true },
      });
      if (esPrincipal) {
        sedeFilter = { AND: [{ OR: [{ sedeId: sedeId }, { sedeId: null }] }] };
      } else {
        sedeFilter = { sedeId };
      }
    }

    const comp = await this.prisma.comprobante.findFirst({
      where: { empresaId, id, ...sedeFilter },
      include: {
        cliente: true,
        detalles: {
          include: {
            producto: {
              select: {
                id: true,
                descripcion: true,
                imagenUrl: true,
                // Código/código de barras para mostrarlo en el formato de cotización
                codigo: true,
                codigoBarras: true,
              },
            },
            lote: { select: { lote: true, fechaVencimiento: true } },
          },
        },
        usuario: {
          select: {
            id: true,
            nombre: true,
          },
        },
        tipoDetraccion: true,
        medioPagoDetraccion: true,
        pagos: true,
        // Respaldo del celular del cliente al reimprimir (web y móvil), y lo
        // que dice si el saldo se cobra contraentrega.
        envioDespacho: { select: { celularDest: true, transportista: true, montoCOD: true, tipoVentaReparto: true } },
      },
    });

    if (!comp) throw new NotFoundException('Comprobante no encontrado');

    // Obtener información de lotes desde el Kardex (Soporte Dual: Campos Planos y Relación KardexLote)
    const movimientos = await this.prisma.movimientoKardex.findMany({
      where: {
        comprobanteId: id,
        empresaId,
        tipoMovimiento: 'SALIDA',
      },
      select: {
        productoId: true,
        lote: true, // Legacy / Simple
        fechaVencimiento: true, // Legacy / Simple
        movimientoLotes: {
          // Sistema de Lotes Complejo
          select: {
            lote: {
              select: {
                lote: true,
                fechaVencimiento: true,
              },
            },
          },
        },
      },
    });

    // Enriquecer detalles con información de lotes
    const detallesConLotes = comp.detalles.map((detalle) => {
      const lotesEncontrados = movimientos
        .filter((m) => m.productoId === detalle.productoId)
        .map((m) => {
          // Prioridad: Relación > Campo Plano
          if (m.movimientoLotes.length > 0) {
            const primerLote = m.movimientoLotes[0]?.lote;
            if (!primerLote) return null;
            return {
              lote: primerLote.lote,
              fechaVencimiento: primerLote.fechaVencimiento,
            };
          } else if (m.lote) {
            return {
              lote: m.lote,
              fechaVencimiento: m.fechaVencimiento,
            };
          }
          return null;
        })
        .filter((l) => l !== null); // Filtrar nulos

      // Eliminar duplicados si hubiera breakdown por mismo lote
      const uniqueLotes = lotesEncontrados.filter(
        (v, i, a) => a.findIndex((t) => t?.lote === v?.lote) === i,
      );

      return {
        ...detalle,
        lotes: uniqueLotes,
      };
    });

    // ¿La comisión de este comprobante ya fue liquidada (PAGADO)? Si es así, el
    // frontend deshabilita la reasignación de vendedor (no se puede mover una
    // comisión ya pagada al vendedor).
    const comisionLiquidada =
      (await this.prisma.comisionVendedor.count({
        where: { comprobanteId: id, estado: 'PAGADO' },
      })) > 0;

    // Si esta nota ya fue convertida a un comprobante formal, exponer cuál (para
    // que la app avise al usuario y bloquee la edición proactivamente).
    const derivadoConv = await this.formalQueContieneNota(id);
    const convertidoA = derivadoConv
      ? `${derivadoConv.serie}-${String(derivadoConv.correlativo).padStart(8, '0')}`
      : null;

    return {
      ...comp,
      detalles: detallesConLotes,
      comisionLiquidada,
      convertidoA,
    };
  }

  async anularComprobante(
    comprobanteId: number,
    motivo?: string,
    empresaId?: number,
    /** SUNAT ya aceptó la baja (baja-sunat.service): se anula aunque esté EMITIDO. */
    opts: { porBajaSunat?: boolean } = {},
  ) {
    const comp = await this.prisma.comprobante.findUnique({
      where: { id: comprobanteId },
      include: { detalles: true },
    });
    if (!comp) throw new NotFoundException('Comprobante no encontrado');
    if (empresaId !== undefined && comp.empresaId !== empresaId)
      throw new NotFoundException('Comprobante no encontrado');
    const isInformal = ['TICKET', 'NV', 'RH', 'CP', 'NP', 'OT'].includes(
      comp.tipoDoc,
    );
    const isFormal = ['01', '03', '08'].includes(comp.tipoDoc);

    // Anular dos veces devolvía el stock dos veces: revertirStock encuentra la
    // SALIDA original de nuevo y vuelve a sumar (NV de 5 unidades anulada dos
    // veces = +10). Un comprobante ya anulado no tiene nada más que revertir.
    if (
      comp.estadoEnvioSunat === EstadoSunat.ANULADO ||
      (comp as any).estadoPago === 'ANULADO'
    ) {
      throw new BadRequestException('Este comprobante ya está anulado.');
    }
    await this.exigirSinGuiaConStock(comp.id, comp.tipoDoc, comp.empresaId);

    // Documentos SUNAT formales: Boleta y Factura ya aceptadas NO pueden darse de baja directamente.
    // - Boleta (03): comunicación de baja SUNAT — use Nota de Crédito (botón "Generar NC")
    // - Factura (01): SUNAT exige Nota de Crédito, nunca baja directa
    // - Nota de Débito (08): ídem, use Nota de Crédito
    if (isFormal && comp.estadoEnvioSunat === 'EMITIDO' && !opts.porBajaSunat) {
      const tipoNombre =
        comp.tipoDoc === '01'
          ? 'Factura'
          : comp.tipoDoc === '03'
            ? 'Boleta'
            : 'Nota de Débito';
      throw new BadRequestException(
        `Una ${tipoNombre} ya aceptada por SUNAT debe anularse emitiendo una Nota de Crédito. Use el botón "Generar NC (Anular)".`,
      );
    }

    // Se reclama la anulación de forma atómica ANTES de devolver stock: dos
    // pedidos simultáneos (doble clic, dos pestañas) pasaban los dos el chequeo
    // de arriba y devolvían el stock dos veces.
    const reclamo = await this.prisma.comprobante.updateMany({
      where: {
        id: comprobanteId,
        estadoEnvioSunat: { not: EstadoSunat.ANULADO },
      },
      data: { estadoEnvioSunat: EstadoSunat.ANULADO },
    });
    if (reclamo.count === 0) {
      throw new BadRequestException('Este comprobante ya está anulado.');
    }

    // Revertir stock para todos los tipos de comprobantes que afectan inventario
    // (tanto formales como informales, excluyendo notas de crédito que ya manejan su propio stock)
    if ((isInformal || isFormal) && comp.detalles && comp.tipoDoc !== '07') {
      await this.revertirStock(comp.detalles, {
        empresaId: comp.empresaId,
        comprobanteId: comp.id,
        concepto: `Anulación ${comp.tipoDoc} ${comp.serie}-${comp.correlativo}`,
      });
    }

    // Eliminar pagos registrados — la venta queda anulada, no hubo cobro válido.
    // La caja ya excluye comprobantes ANULADO al calcular totales de cierre,
    // pero los pagos individuales deben borrarse para no inflar reportes de ingresos.
    await this.prisma.pago.deleteMany({
      where: { comprobanteId: comp.id },
    });

    const anulado = await this.prisma.comprobante.update({
      where: { id: comprobanteId },
      data: {
        estadoEnvioSunat: EstadoSunat.ANULADO,
        ...(isInformal ? { estadoPago: 'ANULADO' as any, saldo: 0 } : {}),
      },
    });
    // Preventas: un pedido anulado suelta lo que tenía apartado, y la venta
    // anulada devuelve su pedido a la cola. Ya está confirmado; no lanza.
    await this.preventas?.trasCambioDePedidos(comp.empresaId, [
      comp.id,
      comp.comprobanteOrigenId,
    ]);
    return anulado;
  }

  /**
   * Reglas para facturar varias notas en una sola boleta/factura (además de las
   * de una conversión simple, que ya pasó la nota principal). Devuelve lo ya
   * cobrado en las notas extra y si alguna ya generó comisión.
   */
  private async validarNotasParaFacturarJuntas(
    empresaId: number,
    principalId: number,
    extraIds: number[],
    principalYaDescontoStock: boolean,
  ): Promise<{ cobrado: number; generoComision: boolean }> {
    const TIPOS = ['NV', 'NP', 'TICKET'];
    const notas = await this.prisma.comprobante.findMany({
      where: { id: { in: [principalId, ...extraIds] }, empresaId },
      select: {
        id: true, tipoDoc: true, serie: true, correlativo: true, clienteId: true,
        tipoMoneda: true, estadoEnvioSunat: true, estadoPago: true, mtoImpVenta: true,
      },
    });
    const doc = (n: { serie: string; correlativo: number }) => `${n.serie}-${n.correlativo}`;
    if (notas.length !== extraIds.length + 1) {
      throw new BadRequestException('Alguna de las notas no existe o no pertenece a esta empresa');
    }
    const principal = notas.find((n) => n.id === principalId)!;
    for (const n of notas) {
      if (!TIPOS.includes(n.tipoDoc)) {
        throw new BadRequestException(`${doc(n)}: solo se facturan juntas notas de venta, de pedido o tickets`);
      }
      if (n.estadoEnvioSunat === 'ANULADO') {
        throw new BadRequestException(`${doc(n)} está anulada y no puede facturarse.`);
      }
      if (n.clienteId !== principal.clienteId) {
        throw new BadRequestException('Las notas son de clientes distintos: una boleta o factura es para un solo cliente.');
      }
      if (String(n.tipoMoneda || 'PEN').toUpperCase() !== String(principal.tipoMoneda || 'PEN').toUpperCase()) {
        throw new BadRequestException('Hay notas en soles y en dólares: factúralas por separado.');
      }
    }
    let cobrado = 0;
    let generoComision = false;
    for (const n of notas.filter((x) => x.id !== principalId)) {
      const ya = await this.formalQueContieneNota(n.id);
      if (ya) {
        throw new BadRequestException(
          `${doc(n)} ya fue convertida a ${ya.serie}-${String(ya.correlativo).padStart(8, '0')}. ` +
            'Emitir otro comprobante duplicaría la venta.',
        );
      }
      // Ya se facturó junto con otras en un formal anulado o rechazado: ese
      // vínculo sigue (es lo que impide reemitir el rechazado si la nota ya
      // salió en otro) y una nota solo puede tener uno. Como principal o sola
      // sí se puede volver a convertir.
      const juntaAntes = await this.prisma.comprobanteOrigenExtra.findUnique({
        where: { origenId: n.id },
        select: { formal: { select: { serie: true, correlativo: true } } },
      });
      if (juntaAntes) {
        throw new BadRequestException(
          `${doc(n)} ya se facturó junto con otras en ${juntaAntes.formal.serie}-${juntaAntes.formal.correlativo}, ` +
            'que no quedó vigente. Conviértela sola o elígela como la nota principal.',
        );
      }
      const salidas = await this.prisma.movimientoKardex.count({
        where: { comprobanteId: n.id, tipoMovimiento: 'SALIDA' },
      });
      const arrastre = await this.arrastreDelOrigen(n.id, empresaId);
      if ((salidas > 0 || arrastre.stockFuera > 0) !== principalYaDescontoStock) {
        throw new BadRequestException(
          'Hay notas que ya descontaron stock y notas de pedido que no: factúralas por separado.',
        );
      }
      const pagos = await this.prisma.pago.aggregate({
        where: { comprobanteId: n.id },
        _sum: { monto: true },
      });
      // Mismo criterio que la nota principal: las antiguas COMPLETADO sin filas de Pago.
      cobrado += Math.max(
        this.round2(Number(pagos._sum.monto || 0) + arrastre.cobrado),
        n.estadoPago === 'COMPLETADO' ? this.round2(Number(n.mtoImpVenta || 0)) : 0,
      );
      if (!generoComision) {
        generoComision = (await this.prisma.comisionVendedor.count({ where: { comprobanteId: n.id } })) > 0;
      }
    }
    return { cobrado: this.round2(cobrado), generoComision };
  }

  /**
   * El formal (boleta/factura) en que terminó una nota: el que la apunta en
   * `comprobanteOrigenId`, o el que la facturó junto con otras.
   */
  private async formalQueContieneNota(
    notaId: number,
  ): Promise<{ serie: string; correlativo: number } | null> {
    // Un formal anulado (nota de crédito por anulación) ya no contiene la
    // venta: la nota se puede volver a convertir. Sin esto no había cómo
    // corregir una boleta emitida con un dato errado (FRUTA PURA, 30-10).
    // Uno RECHAZADO por SUNAT tampoco: su número se quemó y la venta quedó
    // sin documento (IRBA, NV01-69 → B0A1-20, 12-12). Ver convertidos.ts.
    const directo = await this.prisma.comprobante.findFirst({
      where: { comprobanteOrigenId: notaId, ...FORMAL_VIVO },
      orderBy: { id: 'desc' },
      select: { serie: true, correlativo: true },
    });
    if (directo) return directo;
    const extra = await this.prisma.comprobanteOrigenExtra.findUnique({
      where: { origenId: notaId },
      select: { formal: { select: { serie: true, correlativo: true, estadoEnvioSunat: true } } },
    });
    return extra?.formal && formalSigueVivo(extra.formal.estadoEnvioSunat)
      ? { serie: extra.formal.serie, correlativo: extra.formal.correlativo }
      : null;
  }

  /**
   * Lo que falta convertir de una nota que ya tiene formales (ver
   * saldo-por-convertir.ts). Null si no hay nada pendiente o si la nota se
   * facturó junto con otras: esa vía siempre lleva la nota completa.
   * `yaEmitido` es lo que suman los formales que ya salieron de ella, para que
   * la conversión del saldo use solo lo cobrado que todavía no se aplicó.
   */
  private async saldoPorConvertir(notaId: number): Promise<{
    pendientes: any[];
    total: number;
    yaEmitido: number;
    formales: string[];
  } | null> {
    const consolidada = await this.prisma.comprobanteOrigenExtra.findUnique({
      where: { origenId: notaId },
      select: { formal: { select: { estadoEnvioSunat: true } } },
    });
    if (consolidada && formalSigueVivo(consolidada.formal?.estadoEnvioSunat)) return null;
    const [nota, formales] = await Promise.all([
      this.prisma.detalleComprobante.findMany({
        where: { comprobanteId: notaId },
        orderBy: { id: 'asc' },
      }),
      // Los anulados y rechazados no cuentan: lo que llevaban vuelve a faltar.
      this.prisma.comprobante.findMany({
        where: { comprobanteOrigenId: notaId, ...FORMAL_VIVO },
        orderBy: { id: 'asc' },
        select: {
          serie: true,
          correlativo: true,
          mtoImpVenta: true,
          detalles: { select: { productoId: true, descripcion: true, cantidad: true } },
        },
      }),
    ]);
    if (formales.length === 0) return null;
    const pendientes = lineasPorConvertir(
      nota,
      formales.flatMap((f) => f.detalles),
    );
    if (pendientes.length === 0) return null;
    return {
      pendientes,
      total: totalDeLineas(pendientes),
      yaEmitido: this.round2(formales.reduce((a, f) => a + Number(f.mtoImpVenta || 0), 0)),
      formales: formales.map((f) => `${f.serie}-${String(f.correlativo).padStart(8, '0')}`),
    };
  }

  /**
   * Las notas tal como las necesita `boleta-por-nota.ts`, con su estado de
   * conversión. Solo las de la empresa; las ajenas no aparecen.
   */
  private async notasParaBoleta(
    empresaId: number,
    ids: number[],
  ): Promise<{ nota: NotaParaBoleta & { sedeId: number | null }; estado: EstadoConversion }[]> {
    const filas = await this.prisma.comprobante.findMany({
      where: { id: { in: ids }, empresaId },
      select: {
        id: true,
        tipoDoc: true,
        serie: true,
        correlativo: true,
        estadoEnvioSunat: true,
        mtoImpVenta: true,
        saldo: true,
        formaPagoTipo: true,
        formaPagoMoneda: true,
        medioPago: true,
        paymentDetails: true,
        tipoMoneda: true,
        tipoCambio: true,
        tipoOperacionId: true,
        mtoDescuentoGlobal: true,
        observaciones: true,
        fechaVencimientoCredito: true,
        cuotas: true,
        vendedorCampoId: true,
        vendedorCampoNombre: true,
        sedeId: true,
        clienteId: true,
        cliente: { select: { nombre: true, nroDoc: true, estado: true } },
        detalles: {
          orderBy: { id: 'asc' },
          include: { producto: { select: { tipoAfectacionIGV: true } } },
        },
      },
    });
    const resultado: { nota: NotaParaBoleta & { sedeId: number | null }; estado: EstadoConversion }[] = [];
    for (const f of filas) {
      const formal = await this.formalQueContieneNota(f.id);
      const enParte = formal ? (await this.saldoPorConvertir(f.id)) != null : false;
      const nota: NotaParaBoleta & { sedeId: number | null } = {
        ...(f as any),
        mtoImpVenta: Number(f.mtoImpVenta),
        saldo: f.saldo == null ? null : Number(f.saldo),
        cliente: f.cliente ? { ...f.cliente, estado: String(f.cliente.estado) } : null,
        detalles: f.detalles.map(({ producto, ...d }) => ({
          ...(d as any),
          afectacionProducto: producto?.tipoAfectacionIGV == null ? null : Number(producto.tipoAfectacionIGV),
        })),
      };
      resultado.push({
        nota,
        estado: {
          convertidoA: formal ? `${formal.serie}-${formal.correlativo}` : null,
          enParte,
          // Vendify no tiene pedidos del chat: no hay delivery que separar.
          delivery: 0,
        },
      });
    }
    return resultado;
  }

  /**
   * "Emitir una boleta por cada nota": qué sale y qué se salta, antes de
   * emitir nada. En el orden en que se eligieron.
   */
  async revisarBoletasPorNota(empresaId: number, ids: unknown) {
    const limpios = [...new Set(((Array.isArray(ids) ? ids : []) as unknown[]).map(Number))].filter(
      (n) => Number.isInteger(n) && n > 0,
    );
    if (!limpios.length) throw new BadRequestException('Elige al menos una nota');
    if (limpios.length > MAX_NOTAS_POR_LOTE) {
      throw new BadRequestException(`Elige hasta ${MAX_NOTAS_POR_LOTE} notas por vez`);
    }
    const porId = new Map((await this.notasParaBoleta(empresaId, limpios)).map((r) => [r.nota.id, r]));
    return limpios.map((id) => {
      const r = porId.get(id);
      if (!r) return { id, documento: null, cliente: '', total: 0, moneda: 'PEN', motivo: 'No se encontró la nota' };
      return {
        id,
        documento: documentoCortoNota(r.nota),
        cliente: String(r.nota.cliente?.nombre ?? '').trim(),
        total: this.round2(Number(r.nota.mtoImpVenta) - r.estado.delivery),
        moneda: String(r.nota.tipoMoneda || 'PEN').toUpperCase() === 'USD' ? 'USD' : 'PEN',
        motivo: motivoNoEmitir(r.nota, r.estado),
      };
    });
  }

  /**
   * El cuerpo de la boleta de una nota, si puede salir; si no, el motivo
   * como error. Se vuelve a revisar justo antes de emitir: entre la revisión
   * y la emisión alguien pudo convertirla o cobrarla.
   */
  async boletaDeNotaParaEmitir(empresaId: number, notaId: number) {
    const [r] = await this.notasParaBoleta(empresaId, [notaId]);
    if (!r) throw new NotFoundException('No se encontró la nota');
    const motivo = motivoNoEmitir(r.nota, r.estado);
    if (motivo) throw new BadRequestException(`${documentoCortoNota(r.nota)}: ${motivo}`);
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { leyAmazonia: true },
    });
    const dto: any = boletaDeNota(r.nota, { leyAmazonia: !!empresa?.leyAmazonia });
    // Una boleta es venta interna (0101) salvo que la nota diga otra cosa, como en el POS.
    if (dto.tipoOperacionId == null) {
      const ventaInterna = await this.prisma.tipoOperacion.findFirst({
        where: { codigo: '0101' },
        select: { id: true },
      });
      if (ventaInterna) dto.tipoOperacionId = ventaInterna.id;
    }
    return { dto, documento: documentoCortoNota(r.nota), sedeId: r.nota.sedeId };
  }

  /**
   * ¿Hay otro formal de la misma nota además de este? Dos pestañas que
   * emiten a la vez pasan las dos la revisión de "ya convertida". Cada una
   * mira después de crear la suya: la que termina segunda siempre ve a la
   * otra y se descarta antes de ir a SUNAT. Si se ven las dos, se descartan
   * las dos: mejor reintentar que duplicar una venta en SUNAT.
   */
  async hayOtraConversion(notaId: number, formalId: number): Promise<boolean> {
    // La boleta rechazada que motivó volver a convertir no es "otra": sin
    // esto la nueva se descartaba sola (ver convertidos.ts).
    const otra = await this.prisma.comprobante.findFirst({
      where: {
        comprobanteOrigenId: notaId,
        id: { not: formalId },
        ...FORMAL_VIVO,
      },
      select: { id: true },
    });
    return otra != null;
  }

  async estadoSunatDe(id: number): Promise<string | null> {
    const c = await this.prisma.comprobante.findUnique({ where: { id }, select: { estadoEnvioSunat: true } });
    return c?.estadoEnvioSunat ?? null;
  }

  /**
   * Cobrar varias notas de un mismo cliente de una vez (Notas de venta →
   * elegir → Cobrar). El monto se reparte de la más antigua a la más nueva y
   * cada parte se registra con el mismo `completarPagoOT` de un cobro suelto:
   * caja, cuentas y estados quedan exactamente igual que si se cobraran una
   * por una. Todo se valida antes del primer pago.
   */
  async cobrarVarias(
    empresaId: number,
    usuarioId: number,
    input: {
      ids: number[];
      monto: number;
      medioPago?: string;
      referencia?: string;
      observacion?: string;
      cuentaBancariaId?: number | null;
    },
  ) {
    const ids = [...new Set((input?.ids ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (!ids.length) throw new BadRequestException('Elige al menos una nota');
    const notas = await this.prisma.comprobante.findMany({
      where: { id: { in: ids }, empresaId },
      select: {
        id: true, tipoDoc: true, serie: true, correlativo: true, clienteId: true,
        tipoMoneda: true, saldo: true, fechaEmision: true, estadoEnvioSunat: true,
      },
    });
    if (notas.length !== ids.length) throw new NotFoundException('Alguna de las notas no existe');
    const informales = ['TICKET', 'NV', 'RH', 'CP', 'NP', 'OT'];
    const doc = (n: { serie: string; correlativo: number }) => `${n.serie}-${n.correlativo}`;
    const invalida = notas.find((n) => !informales.includes(n.tipoDoc) || n.estadoEnvioSunat === 'ANULADO');
    if (invalida) throw new BadRequestException(`${doc(invalida)} no se puede cobrar (anulada o no es nota)`);
    // Una sola transferencia puede pagar varias notas: se compara contra las demás ventas.
    await exigirOperacionLibre(this.prisma, { empresaId, referencias: [input?.referencia], comprobanteIds: ids });
    if (new Set(notas.map((n) => n.clienteId)).size > 1) {
      throw new BadRequestException('Las notas son de clientes distintos: cobra las de un cliente a la vez');
    }
    if (new Set(notas.map((n) => String(n.tipoMoneda || 'PEN').toUpperCase())).size > 1) {
      throw new BadRequestException('Hay notas en soles y en dólares: cóbralas por separado');
    }
    let reparto: { id: number; monto: number }[];
    try {
      reparto = repartirPago(
        notas.map((n) => ({ id: n.id, saldo: Number(n.saldo ?? 0), fechaEmision: n.fechaEmision })),
        Number(input?.monto),
      );
    } catch (e: any) {
      throw new BadRequestException(e?.message || 'Monto inválido');
    }

    // Antes del primer pago: una cuenta de otra empresa cortaría el cobro a medias.
    await exigirDeLaEmpresa(
      this.prisma,
      'cuentaBancaria',
      [input?.cuentaBancariaId],
      empresaId,
      'La cuenta bancaria destino no pertenece a la empresa',
    );

    const aplicados: { id: number; documento: string; monto: number }[] = [];
    for (const parte of reparto) {
      const nota = notas.find((n) => n.id === parte.id)!;
      try {
        await this.completarPagoOT(
          parte.id,
          {
            montoPagado: parte.monto,
            medioPago: input?.medioPago,
            referencia: input?.referencia,
            observacion: input?.observacion,
            cuentaBancariaId: input?.cuentaBancariaId ?? undefined,
            cobradasJuntas: ids,
          },
          usuarioId,
          empresaId,
        );
        aplicados.push({ id: parte.id, documento: doc(nota), monto: parte.monto });
      } catch (e: any) {
        // Lo ya cobrado queda cobrado: se informa dónde se cortó.
        throw new BadRequestException(
          `Se cobró ${aplicados.map((a) => a.documento).join(', ') || 'nada'}; ` +
            `falló ${doc(nota)}: ${e?.message || 'error'}`,
        );
      }
    }
    const total = Number(notas.reduce((s, n) => s + Number(n.saldo ?? 0), 0).toFixed(2));
    return {
      aplicados,
      cobrado: Number(aplicados.reduce((s, a) => s + a.monto, 0).toFixed(2)),
      saldoRestante: Number((total - Number(input.monto)).toFixed(2)),
    };
  }

  async completarPagoOT(
    comprobanteId: number,
    input: any,
    usuarioId?: number,
    empresaId?: number,
  ) {
    const comp = await this.prisma.comprobante.findUnique({
      where: { id: comprobanteId },
    });
    if (!comp) throw new NotFoundException('Comprobante no encontrado');

    if (empresaId && comp.empresaId !== empresaId) {
      throw new BadRequestException('El comprobante no pertenece a tu empresa');
    }
    const isInformal = ['TICKET', 'NV', 'RH', 'CP', 'NP', 'OT'].includes(
      comp.tipoDoc,
    );
    if (!isInformal)
      throw new BadRequestException(
        'Completar pago aplica solo para comprobantes informales',
      );
    if (comp.estadoEnvioSunat === 'ANULADO')
      throw new BadRequestException(
        'No se puede completar pago de un comprobante anulado',
      );
    await exigirOperacionLibre(this.prisma, {
      empresaId: comp.empresaId,
      referencias: [input?.referencia],
      // Si viene de cobrar varias notas juntas, las otras ya llevan este número.
      comprobanteIds: [comprobanteId, ...(input?.cobradasJuntas ?? [])],
    });
    // Una OT convertida tiene el saldo en su nota: cobrarlo también acá sería
    // cobrar dos veces la misma venta.
    if (comp.tipoDoc === 'OT') {
      const nota = await this.notaDeLaOT(comp.id);
      if (nota)
        throw new BadRequestException(
          `${comp.serie}-${comp.correlativo} ya se convirtió en ${nota.serie}-${nota.correlativo}: cobra el saldo en esa nota.`,
        );
    }

    // Al céntimo, como en PagoService: un saldo de 499.9999999999 no puede
    // rechazar el cobro de los S/ 500 que se ven.
    const redondear = (n: number) => Math.round(Number(n) * 100) / 100;
    const saldoActual = redondear(comp.saldo ?? 0);
    const montoPagado = redondear(input?.montoPagado ?? saldoActual);

    if (montoPagado <= 0) {
      throw new BadRequestException('El monto debe ser mayor a 0');
    }
    if (montoPagado > saldoActual) {
      throw new BadRequestException(
        `El monto no puede exceder el saldo pendiente (${saldoActual.toFixed(2)})`,
      );
    }

    // La cuenta destino la elige quien cobra: no puede ser la de otra empresa.
    await exigirDeLaEmpresa(
      this.prisma,
      'cuentaBancaria',
      [input?.cuentaBancariaId],
      comp.empresaId,
      'La cuenta bancaria destino no pertenece a la empresa',
    );

    // Create payment record
    const medioPagoNormalizado = (input?.medioPago ?? 'EFECTIVO').toUpperCase();
    const pago = await this.prisma.pago.create({
      data: {
        comprobanteId,
        usuarioId,
        empresaId: comp.empresaId,
        monto: montoPagado,
        medioPago: medioPagoNormalizado,
        observacion: input?.observacion || null,
        referencia: input?.referencia || null,
        cuentaBancariaId:
          input?.cuentaBancariaId ??
          // Yape/Plin abonan directo a la cuenta vinculada de la empresa.
          (await resolverCuentaVinculada(
            this.prisma,
            comp.empresaId,
            medioPagoNormalizado,
          )),
      },
    });

    const nuevoSaldo = redondear(saldoActual - montoPagado);
    let nuevoEstado = 'PAGO_PARCIAL';
    if (nuevoSaldo <= 0) {
      nuevoEstado = 'COMPLETADO';
    }

    const comprobanteActualizado = await this.prisma.comprobante.update({
      where: { id: comprobanteId },
      data: {
        estadoPago: nuevoEstado as any,
        saldo: Math.max(0, nuevoSaldo),
        ...(input?.medioPago
          ? { medioPago: (input.medioPago as string).toUpperCase() }
          : {}),
      },
    });

    return { pago, comprobanteActualizado };
  }

  /** "F0A1-105" se guarda a veces con ceros ("F0A1-00000105"). */
  private variantesNumDoc(serie: string, correlativo: string | number): string[] {
    const n = Number(correlativo);
    return [`${serie}-${correlativo}`, `${serie}-${n}`, `${serie}-${String(n).padStart(8, '0')}`];
  }

  /**
   * Nota de débito: antes solo se guardaban el motivo y el documento afectado,
   * sin mirarlos. SUNAT no los cruza y aceptó una ND sobre una factura que no
   * existe y otra con un motivo de nota de crédito.
   */
  private async validarNotaDebito(input: any, empresaId: number, clienteId: number | null) {
    const motivo = input.motivoId
      ? await this.prisma.motivoNota.findUnique({ where: { id: Number(input.motivoId) } })
      : null;
    const [serie, corr] = String(input.numDocAfectado || '').trim().toUpperCase().split('-');
    const tipoAfectado = serie?.startsWith('B') ? '03' : serie?.startsWith('F') ? '01' : null;
    const afectado =
      tipoAfectado && corr && Number(corr) > 0
        ? await this.prisma.comprobante.findFirst({
            where: { empresaId, tipoDoc: tipoAfectado, serie, correlativo: Number(corr) },
            select: {
              estadoEnvioSunat: true,
              clienteId: true,
              mtoImpVenta: true,
              detalles: { select: { tipAfeIgv: true } },
            },
          })
        : null;
    const problemas = problemasNotaDebito({
      motivoCodigo: motivo?.codigo ?? null,
      motivoTipo: motivo?.tipo ?? null,
      afectado: afectado
        ? {
            estadoEnvioSunat: String(afectado.estadoEnvioSunat),
            clienteId: afectado.clienteId,
            mtoImpVenta: Number(afectado.mtoImpVenta),
            detalles: afectado.detalles.map((d) => ({
              productoId: null,
              cantidad: 0,
              mtoPrecioUnitario: 0,
              tipAfeIgv: Number(d.tipAfeIgv),
            })),
          }
        : null,
      clienteId,
      detalles: Array.isArray(input.detalles) ? input.detalles : [],
    });
    if (problemas.length) {
      throw new BadRequestException(`No se emitió la nota de débito: ${problemas.join(' ')}`);
    }
    return tipoAfectado;
  }

  private round2(n: number): number {
    return parseFloat(n.toFixed(2));
  }

  private normalizarNumerosSerie(value: unknown): string[] {
    const raw = Array.isArray(value)
      ? value
      : typeof value === 'string'
        ? value.split(/[\n,;]+/)
        : [];
    return Array.from(
      new Set(
        raw
          .map((serie) =>
            String(serie ?? '')
              .trim()
              .toUpperCase(),
          )
          .filter(Boolean),
      ),
    );
  }

  private atributosProducto(producto: any): Record<string, any> {
    const attrs = producto?.atributosTecnicos;
    if (!attrs) return {};
    if (typeof attrs === 'string') {
      try {
        return JSON.parse(attrs);
      } catch {
        return {};
      }
    }
    return typeof attrs === 'object' ? attrs : {};
  }

  private productoRequiereSerie(producto: any): boolean {
    const attrs = this.atributosProducto(producto);
    const control = String(
      attrs.controlSeries ?? attrs.requiereSerie ?? '',
    ).toLowerCase();
    return (
      attrs.controlSeries === true ||
      attrs.requiereSerie === true ||
      ['true', 'si', 'sí', '1'].includes(control)
    );
  }

  private garantiaMesesProducto(producto: any): number | undefined {
    const attrs = this.atributosProducto(producto);
    const meses = Number(attrs.garantiaMeses ?? attrs.garantia ?? 0);
    return Number.isFinite(meses) && meses > 0 ? Math.trunc(meses) : undefined;
  }

  private async validarSeriesComprobante(
    detalles: any[],
    empresaId: number,
    esVenta = true,
  ) {
    if (!esVenta) return;

    const seriesSolicitadas = detalles.flatMap(
      (detalle) => detalle.numerosSerie ?? [],
    );
    const duplicadas = seriesSolicitadas.filter(
      (serie, index) => seriesSolicitadas.indexOf(serie) !== index,
    );
    if (duplicadas.length > 0) {
      throw new BadRequestException(
        `Series duplicadas en el comprobante: ${Array.from(new Set(duplicadas)).join(', ')}`,
      );
    }

    for (const detalle of detalles) {
      if (!detalle.productoId) continue;
      const cantidad = Number(detalle.cantidad);
      const numerosSerie = this.normalizarNumerosSerie(detalle.numerosSerie);
      const requiereSerie = Boolean(detalle.requiereSerie);

      if (
        (requiereSerie || numerosSerie.length > 0) &&
        (!Number.isInteger(cantidad) || cantidad <= 0)
      ) {
        throw new BadRequestException(
          `El producto "${detalle.descripcion}" requiere cantidad entera para controlar series.`,
        );
      }

      if (requiereSerie && numerosSerie.length !== cantidad) {
        throw new BadRequestException(
          `El producto "${detalle.descripcion}" requiere ${cantidad} serie(s). Recibidas: ${numerosSerie.length}.`,
        );
      }

      if (numerosSerie.length > 0 && numerosSerie.length !== cantidad) {
        throw new BadRequestException(
          `La cantidad de series de "${detalle.descripcion}" debe coincidir con la cantidad vendida.`,
        );
      }
    }

    if (seriesSolicitadas.length === 0) return;

    const existentes = await this.prisma.productoSerie.findMany({
      where: {
        empresaId,
        numeroSerie: { in: seriesSolicitadas },
      },
      select: { numeroSerie: true, productoId: true, estado: true },
    });

    for (const existente of existentes) {
      const detalle = detalles.find((d) =>
        (d.numerosSerie ?? []).includes(existente.numeroSerie),
      );
      if (!detalle) continue;
      if (existente.productoId !== Number(detalle.productoId)) {
        throw new BadRequestException(
          `La serie ${existente.numeroSerie} pertenece a otro producto.`,
        );
      }
      if (
        existente.estado === EstadoProductoSerie.VENDIDO ||
        existente.estado === EstadoProductoSerie.BAJA
      ) {
        throw new BadRequestException(
          `La serie ${existente.numeroSerie} no está disponible.`,
        );
      }
    }
  }

  private async registrarSeriesVendidas(
    comprobanteId: number,
    empresaId: number,
    sedeId?: number | null,
  ) {
    const detalles = await this.prisma.detalleComprobante.findMany({
      where: { comprobanteId, numerosSerie: { not: Prisma.JsonNull } },
      select: {
        id: true,
        productoId: true,
        numerosSerie: true,
        producto: { select: { atributosTecnicos: true } },
      },
    });

    for (const detalle of detalles) {
      if (!detalle.productoId) continue;
      const numerosSerie = this.normalizarNumerosSerie(detalle.numerosSerie);
      if (numerosSerie.length === 0) continue;
      const garantiaMeses = this.garantiaMesesProducto(detalle.producto);
      const garantiaHasta = garantiaMeses
        ? new Date(new Date().setMonth(new Date().getMonth() + garantiaMeses))
        : undefined;

      for (const numeroSerie of numerosSerie) {
        await this.prisma.productoSerie.upsert({
          where: { empresaId_numeroSerie: { empresaId, numeroSerie } },
          create: {
            empresaId,
            productoId: detalle.productoId,
            sedeId: sedeId ?? undefined,
            numeroSerie,
            estado: EstadoProductoSerie.VENDIDO,
            garantiaMeses,
            garantiaHasta,
            comprobanteId,
            detalleComprobanteId: detalle.id,
          },
          update: {
            estado: EstadoProductoSerie.VENDIDO,
            garantiaMeses,
            garantiaHasta,
            comprobanteId,
            detalleComprobanteId: detalle.id,
            sedeId: sedeId ?? undefined,
          },
        });
      }
    }
  }

  private limpiarDetalleParaPersistencia(detalles: any[]) {
    return detalles.map(({ requiereSerie, ...detalle }) => detalle);
  }

  // Crea el comprobante con reintentos automáticos en caso de colisión de correlativo (race condition)
  // Bloquea la emisión de más comprobantes en cuentas DEMO al alcanzar el tope.
  private async assertLimiteComprobantesDemo(empresaId: number) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { usaDemo: true },
    });
    if (!empresa?.usaDemo) return; // producción: sin tope
    const total = await this.prisma.comprobante.count({ where: { empresaId } });
    if (total >= DEMO_MAX_COMPROBANTES) {
      throw new BadRequestException(
        `Las cuentas demo permiten emitir hasta ${DEMO_MAX_COMPROBANTES} comprobantes. ` +
          `Pasa la empresa a producción para seguir emitiendo.`,
      );
    }
  }

  // Ventana en la que dos emisiones idénticas se consideran un doble-submit.
  // Corta para no bloquear ventas legítimas repetidas, amplia para cubrir el
  // doble-clic y el reintento de red.
  private static readonly DOBLE_SUBMIT_VENTANA_MS = 8000;

  /**
   * Rechaza una emisión si acaba de registrarse otro comprobante idéntico
   * (misma empresa, tipo, cliente, sede, usuario y monto total) dentro de la
   * ventana anti-doble-submit. Complementa al índice único: el índice evita
   * correlativos duplicados, esto evita duplicar la MISMA venta con números
   * distintos por un doble-clic. Sin clienteId no compara (evita falsos positivos).
   */
  private async assertNoDobleSubmitReciente(
    data: any,
    empresaId: number,
    tipoDoc: string,
  ) {
    // El heurístico corre solo cuando no hay una garantía mejor: el sync
    // offline es idempotente por uuid, y el panel por `Idempotency-Key`. En los
    // dos casos adivinar al lado de una certeza solo puede equivocarse.
    if (
      !debeRevisarDobleSubmit({
        origenSyncUuid: data?.origenSyncUuid,
        claveIdempotencia: data?.claveIdempotencia,
        clienteId: Number(data?.clienteId),
      })
    ) {
      return;
    }
    const clienteId = Number(data?.clienteId);
    const totalNuevo =
      Number(data?.subTotal ?? 0) + Number(data?.totalImpuestos ?? 0);
    const desde = new Date(
      Date.now() - ComprobanteService.DOBLE_SUBMIT_VENTANA_MS,
    );
    const reciente = await this.prisma.comprobante.findFirst({
      where: {
        empresaId,
        tipoDoc,
        clienteId,
        ...(data?.sedeId != null ? { sedeId: Number(data.sedeId) } : {}),
        ...(data?.usuarioId != null ? { usuarioId: Number(data.usuarioId) } : {}),
        creadoEn: { gte: desde },
      },
      orderBy: { creadoEn: 'desc' },
      select: {
        serie: true,
        correlativo: true,
        subTotal: true,
        totalImpuestos: true,
      },
    });
    if (
      reciente &&
      Math.abs(
        Number(reciente.subTotal) +
          Number(reciente.totalImpuestos) -
          totalNuevo,
      ) < 0.005
    ) {
      throw new BadRequestException(
        `Parece un doble envío: ya se registró ${reciente.serie}-${reciente.correlativo} ` +
          `por el mismo cliente y monto hace unos segundos. ` +
          `Si es a propósito, espera unos segundos y vuelve a intentar.`,
      );
    }
  }

  private async crearComprobanteConReintento(
    data: any,
    tipoDoc: string,
    tipDocAfectado: string | null,
    empresaId: number,
    maxIntentos = 20,
    claveIdempotencia?: string,
  ) {
    // Tope anti-abuso para cuentas DEMO: no exceder el máximo de comprobantes
    // (de cualquier tipo). En producción no aplica.
    await this.assertLimiteComprobantesDemo(empresaId);

    // Anti-doble-submit: si en los últimos segundos ya se registró un comprobante
    // idéntico (mismo cliente, sede, usuario, tipo y monto), es casi seguro un
    // doble-clic / reintento de red. Bloqueamos antes de duplicar la venta.
    // Con Idempotency-Key (panel) no hace falta adivinar: el interceptor ya
    // garantiza que la misma venta entra una sola vez.
    await this.assertNoDobleSubmitReciente({ ...data, claveIdempotencia }, empresaId, tipoDoc);

    let intento = 0;
    while (intento < maxIntentos) {
      const { serie, correlativo } = await this.obtenerSerieYCorrelativo(
        tipoDoc,
        tipDocAfectado,
        empresaId,
        data?.fechaEmision ?? null,
      );
      await this.validarOrdenCronologico(
        empresaId,
        tipoDoc,
        serie,
        correlativo,
        data?.fechaEmision,
      );
      try {
        return await this.prisma.comprobante.create({
          data: { ...data, serie, correlativo },
        });
      } catch (err: any) {
        // P2002 = otro proceso tomó este mismo (serie, correlativo) primero.
        // El índice único @@unique([empresaId, tipoDoc, serie, correlativo]) es
        // lo que hace que esta colisión sea detectable; reintentamos releyendo
        // el último correlativo. Backoff aleatorio corto para no reintentar
        // todos a la vez cuando varias sedes emiten en el mismo instante.
        if (err?.code === 'P2002' && intento < maxIntentos - 1) {
          intento++;
          await new Promise((r) => setTimeout(r, 15 + Math.floor(Math.random() * 60)));
          continue;
        }
        throw err;
      }
    }
    throw new BadRequestException(
      'No se pudo generar el correlativo. Intente de nuevo.',
    );
  }

  /**
   * Dentro de una serie, a número mayor le toca fecha igual o posterior.
   *
   * Lo levantó la contadora de un cliente: encontró boletas con un correlativo
   * mayor fechado ANTES que el anterior —hasta 4 días— porque el número se
   * asigna por orden de creación pero la fecha la elige quien factura, y la
   * estaban poniendo para atrás para calzar con el día de la venta real. En
   * esa empresa pasó 11 veces.
   *
   * SUNAT las aceptó igual (su validación no cruza la fecha contra el
   * correlativo anterior), pero el desorden aparece en una fiscalización o al
   * cuadrar el registro de ventas. Se corta al emitir, que es el único momento
   * en que todavía se puede.
   *
   * Solo Factura y Boleta: son las series que SUNAT fiscaliza por este lado, y
   * acotarlo deja fuera del cambio a las notas y los documentos internos.
   *
   * Como SUNAT no lo rechaza, la empresa puede desactivar el bloqueo bajo su
   * responsabilidad (`Empresa.permitirFechaAnteriorEnSerie`, Configuración →
   * Comprobantes e impresión). La opción se lee solo cuando el bloqueo aplicaría.
   */
  private async validarOrdenCronologico(
    empresaId: number,
    tipoDoc: string,
    serie: string,
    correlativo: number,
    fechaEmision?: Date | string | null,
  ): Promise<void> {
    if (!['01', '03'].includes(tipoDoc) || !fechaEmision) return;

    const previo = await this.prisma.comprobante.findFirst({
      where: { empresaId, tipoDoc, serie, correlativo: { lt: correlativo } },
      orderBy: { correlativo: 'desc' },
      select: { correlativo: true, fechaEmision: true },
    });
    if (!previo?.fechaEmision) return;

    const dia = this.diaDe(fechaEmision);
    const diaPrevio = this.diaDe(previo.fechaEmision);
    if (dia >= diaPrevio) return;

    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { permitirFechaAnteriorEnSerie: true },
    });
    if (empresa?.permitirFechaAnteriorEnSerie) return;

    throw new BadRequestException(
      `La fecha ${dia} es anterior a la de ${serie}-${previo.correlativo} (${diaPrevio}). ` +
        `Para mantener la serie en orden, usa una fecha desde ${diaPrevio} en adelante. ` +
        `Si necesitas emitirla igual, el administrador puede activar "Permitir fechas anteriores dentro de una serie" en Configuración → Comprobantes e impresión.`,
    );
  }


  /**
   * Crea un comprobante IMPORTADO (ya emitido a SUNAT) respetando la serie y el
   * correlativo del documento original en vez de autogenerarlos.
   *
   * Se valida el duplicado en código (findFirst) para devolver un error claro al
   * usuario. Además la BD tiene @@unique([empresaId, tipoDoc, serie, correlativo])
   * como red de seguridad: si dos importaciones coinciden, la segunda recibe P2002.
   */
  private async crearComprobanteImportado(
    data: any,
    serie: string,
    correlativo: number,
    empresaId: number,
    tipoDoc: string,
  ) {
    const serieNorm = String(serie || '').trim().toUpperCase();
    if (!serieNorm) {
      throw new BadRequestException('La serie del comprobante es requerida.');
    }
    if (!Number.isInteger(correlativo) || correlativo < 1) {
      throw new BadRequestException(
        'El correlativo del comprobante debe ser un entero mayor o igual a 1.',
      );
    }
    const existente = await this.prisma.comprobante.findFirst({
      where: { empresaId, tipoDoc, serie: serieNorm, correlativo },
      select: { id: true },
    });
    if (existente) {
      const nombre = tipoDoc === '01' ? 'Factura' : 'Boleta';
      throw new BadRequestException(
        `Ya existe ${nombre} ${serieNorm}-${correlativo} registrada en el sistema.`,
      );
    }
    return this.prisma.comprobante.create({
      data: { ...data, serie: serieNorm, correlativo },
    });
  }

  /**
   * Parsea el XML UBL de una Factura/Boleta YA emitida y devuelve un objeto
   * listo para prellenar el formulario de importación (no persiste nada).
   *
   * A diferencia del parser de compras (que lee el proveedor), aquí se lee el
   * CLIENTE (AccountingCustomerParty) porque es un documento que la propia
   * empresa emitió. `nuevoValorUnitario` se entrega como precio de venta CON
   * IGV por unidad, que es lo que espera `cargarProductosYDetalles`.
   */
  async parseXmlVenta(empresaId: number, buffer: Buffer) {
    const sniff = buffer
      .toString('ascii', 0, Math.min(buffer.length, 300))
      .toLowerCase();
    const isLatin1 =
      sniff.includes('encoding="iso-8859-1"') ||
      sniff.includes("encoding='iso-8859-1'");
    const xmlText = isLatin1
      ? buffer.toString('latin1')
      : buffer.toString('utf-8');

    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      removeNSPrefix: true,
      // parseTagValue:false ⇒ NO coercionar texto a número. Es clave para no perder
      // ceros a la izquierda en códigos ('01'→1) ni en documentos ('00000000'→0);
      // los importes se convierten explícitamente con tn().
      parseTagValue: false,
      parseAttributeValue: false,
      isArray: (tagName: string) =>
        [
          'InvoiceLine',
          'CreditNoteLine',
          'DebitNoteLine',
          'TaxTotal',
          'TaxSubtotal',
        ].includes(tagName),
    });

    let parsed: any;
    try {
      parsed = parser.parse(xmlText);
    } catch {
      throw new BadRequestException('El archivo no es un XML válido');
    }

    const doc = parsed.Invoice ?? parsed.CreditNote ?? parsed.DebitNote;
    if (!doc) {
      throw new BadRequestException(
        'El XML no corresponde a una Factura o Boleta SUNAT',
      );
    }

    const tv = (v: any): string => {
      if (v === null || v === undefined) return '';
      if (typeof v === 'object' && '#text' in v) return String(v['#text']);
      return String(v);
    };
    const tn = (v: any): number => parseFloat(tv(v)) || 0;

    // Cabecera
    const docId = tv(doc.ID);
    const dashIdx = docId.lastIndexOf('-');
    const serie = dashIdx > 0 ? docId.substring(0, dashIdx) : docId;
    const numeroStr = dashIdx > 0 ? docId.substring(dashIdx + 1) : '';
    const correlativo = parseInt(numeroStr, 10) || 0;

    // Normaliza a 2 dígitos por si algún emisor mandó '1'/'3' en vez de '01'/'03'.
    const typeCode = String(tv(doc.InvoiceTypeCode ?? '01')).trim().padStart(2, '0');
    if (typeCode !== '01' && typeCode !== '03') {
      throw new BadRequestException(
        'Solo se pueden importar Facturas (01) o Boletas (03). ' +
          'Las notas de crédito/débito aún no están soportadas.',
      );
    }
    const tipoDoc = typeCode;

    const fechaEmision = tv(doc.IssueDate); // YYYY-MM-DD
    const tipoMoneda = tv(doc.DocumentCurrencyCode) || 'PEN';

    // Cliente desde el XML (AccountingCustomerParty)
    const customerParty = doc.AccountingCustomerParty?.Party ?? {};
    const clienteNumDoc = tv(customerParty.PartyIdentification?.ID).trim();
    const clienteTipoDoc = tv(
      customerParty.PartyIdentification?.ID?.['@_schemeID'] ?? '',
    ).trim();
    const clienteNombre = tv(
      customerParty.PartyLegalEntity?.RegistrationName ??
        customerParty.PartyName?.Name ??
        '',
    ).trim();

    // Buscar cliente en DB por número de documento
    let clienteId: number | null = null;
    let clienteNombreFinal = clienteNombre;
    if (clienteNumDoc) {
      const found = await this.prisma.cliente.findFirst({
        where: { empresaId, nroDoc: clienteNumDoc, estado: 'ACTIVO' as any },
        select: { id: true, nombre: true },
      });
      if (found) {
        clienteId = found.id;
        clienteNombreFinal = found.nombre;
      }
    }

    // Totales
    const legalTotal = doc.LegalMonetaryTotal ?? {};
    const valorVenta = tn(legalTotal.LineExtensionAmount);
    const mtoImpVenta = tn(
      legalTotal.PayableAmount ?? legalTotal.TaxInclusiveAmount,
    );
    const taxTotals: any[] = doc.TaxTotal ?? [];
    const mtoIGV = taxTotals.reduce(
      (sum: number, t: any) => sum + tn(t.TaxAmount),
      0,
    );

    // Líneas de detalle
    const lines: any[] = doc.InvoiceLine ?? [];
    const detalles = await Promise.all(
      lines.map(async (line: any) => {
        const descripcion = tv(line.Item?.Description)
          .replace(/\s+/g, ' ')
          .trim();
        const codigoXml = tv(
          line.Item?.SellersItemIdentification?.ID ?? '',
        ).trim();
        const cantidad = tn(line.InvoicedQuantity);
        const unidad =
          tv(line.InvoicedQuantity?.['@_unitCode'] ?? '').trim() || 'NIU';

        const baseLinea = tn(line.LineExtensionAmount);
        const lineaTaxTotals: any[] = line.TaxTotal ?? [];
        const igvLinea = lineaTaxTotals.reduce(
          (s: number, t: any) => s + tn(t.TaxAmount),
          0,
        );
        // Precio de venta CON IGV por unidad (lo que espera el motor de cálculo).
        const nuevoValorUnitario =
          cantidad > 0
            ? parseFloat(((baseLinea + igvLinea) / cantidad).toFixed(4))
            : 0;
        // Afectación IGV aproximada para ítems sin producto vinculado.
        const tipoAfectacionIGV = igvLinea > 0 ? '10' : '20';

        // Intentar vincular producto por código
        let productoId: number | null = null;
        let productoDescripcion: string | null = null;
        if (codigoXml && empresaId) {
          const prod = await this.prisma.producto.findFirst({
            where: { empresaId, codigo: codigoXml, estado: 'ACTIVO' as any },
            select: { id: true, descripcion: true },
          });
          if (prod) {
            productoId = prod.id;
            productoDescripcion = prod.descripcion;
          }
        }

        return {
          productoId,
          productoDescripcion,
          codigoXml,
          descripcion,
          cantidad,
          unidadVenta: unidad,
          nuevoValorUnitario,
          tipoAfectacionIGV,
        };
      }),
    );

    return {
      tipoDoc,
      serie,
      correlativo,
      numero: numeroStr,
      fechaEmision,
      tipoMoneda,
      cliente: {
        tipoDoc: clienteTipoDoc,
        numDoc: clienteNumDoc,
        nombre: clienteNombreFinal,
        clienteId,
      },
      clienteName: clienteNombreFinal,
      detalles,
      totales: {
        valorVenta: parseFloat(valorVenta.toFixed(2)),
        mtoIGV: parseFloat(mtoIGV.toFixed(2)),
        mtoImpVenta: parseFloat(mtoImpVenta.toFixed(2)),
      },
    };
  }


  /**
   * El día que la fecha REPRESENTA, para comparar cronología.
   *
   * `fechaEmision` es `timestamp without time zone` y convive con dos formas:
   * el formulario manda "2026-10-13" (sin hora), que queda como medianoche UTC
   * y significa ese día literal; otros caminos guardan el instante real.
   *
   * Convertir a Lima sin distinguirlas corre un día para atrás las primeras
   * (medianoche UTC = 19:00 del día anterior en Lima), y una boleta emitida hoy
   * dejaba de calzar con un hueco cuyo vecino era de hoy.
   */
  private diaDe(valor: Date | string): string {
    const d = new Date(valor);
    const esFechaSuelta =
      d.getUTCHours() === 0 &&
      d.getUTCMinutes() === 0 &&
      d.getUTCSeconds() === 0 &&
      d.getUTCMilliseconds() === 0;
    return esFechaSuelta
      ? d.toISOString().slice(0, 10)
      : d.toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
  }

  /**
   * El correlativo libre más bajo de la serie, SI llenarlo no rompe el orden.
   *
   * Los huecos se abren cuando SUNAT rechaza un comprobante por datos: el
   * sistema lo borra, pero si la persona ya rehizo la venta —suele ser en
   * segundos— la nueva se llevó el número siguiente y el rechazado deja su
   * número vacío para siempre.
   *
   * Rellenarlo sin mirar la fecha sería peor que el hueco: un comprobante de
   * hoy con el número de junio queda fuera de orden cronológico, que es
   * justamente lo que SUNAT exige dentro de una serie. Por eso el hueco solo se
   * toma cuando la fecha del comprobante nuevo cae entre la de su número
   * anterior y la del siguiente.
   *
   * En la práctica: el hueco recién abierto se rellena (sus vecinos son de hoy)
   * y el hueco viejo se deja quieto, para justificarlo ante SUNAT en vez de
   * taparlo con un documento fuera de fecha.
   */
  private async correlativoDeHueco(
    empresaId: number,
    tipoDoc: string,
    serie: string,
    fechaEmision: Date,
  ): Promise<number | null> {
    const filas = await this.prisma.$queryRaw<
      { hueco: number; fecha_antes: Date; fecha_despues: Date }[]
    >`
      WITH s AS (
        SELECT correlativo, "fechaEmision"
        FROM "Comprobante"
        WHERE "empresaId" = ${empresaId} AND "tipoDoc" = ${tipoDoc} AND serie = ${serie}
      ),
      huecos AS (
        SELECT s.correlativo + 1 AS hueco,
               s."fechaEmision"  AS fecha_antes,
               (SELECT min(n.correlativo) FROM s n WHERE n.correlativo > s.correlativo) AS sig
        FROM s
        WHERE NOT EXISTS (SELECT 1 FROM s n WHERE n.correlativo = s.correlativo + 1)
          AND EXISTS     (SELECT 1 FROM s n WHERE n.correlativo > s.correlativo)
      )
      SELECT h.hueco::int AS hueco, h.fecha_antes, s2."fechaEmision" AS fecha_despues
      FROM huecos h JOIN s s2 ON s2.correlativo = h.sig
      ORDER BY h.hueco
      LIMIT 1`;

    const hueco = filas[0];
    if (!hueco) return null;

    const dia = this.diaDe(fechaEmision);
    const entra =
      dia >= this.diaDe(hueco.fecha_antes) &&
      dia <= this.diaDe(hueco.fecha_despues);
    return entra ? Number(hueco.hueco) : null;
  }

  private async obtenerSerieYCorrelativo(
    tipoDoc: string,
    tipDocAfectado: string | null,
    empresaId: number,
    fechaEmision?: Date | string | null,
  ) {
    console.log(
      '[obtenerSerieYCorrelativo] tipoDoc:',
      tipoDoc,
      'tipDocAfectado:',
      tipDocAfectado,
      'empresaId:',
      empresaId,
    );

    try {
      const empresaProvider = await this.prisma.empresa.findUnique({
        where: { id: empresaId },
        select: { billingProvider: true, usaDemo: true },
      });
      const billingProvider = resolveBillingProvider(empresaProvider as any);
      const useJambleSeries = isJambleProvider(billingProvider);

      let serie: string;
      switch (tipoDoc) {
        case '01':
          serie = useJambleSeries ? 'F001' : 'F0A1';
          break;
        case '03':
          serie = useJambleSeries ? 'B001' : 'B0A1';
          break;
        case '07':
          if (tipDocAfectado === '01') serie = 'FCA1';
          else if (tipDocAfectado === '03') serie = 'BCA1';
          else
            throw new BadRequestException(
              'Tipo de documento afectado inválido para nota de crédito',
            );
          break;
        case '08':
          if (tipDocAfectado === '01') serie = 'FDA1';
          else if (tipDocAfectado === '03') serie = 'BDA1';
          else
            throw new BadRequestException(
              'Tipo de documento afectado inválido para nota de débito',
            );
          break;
        case 'TICKET':
          serie = 'T001';
          break;
        case 'NV':
          serie = 'NV01';
          break;
        case 'RH':
          serie = 'RH01';
          break;
        case 'CP':
          serie = 'CP01';
          break;
        case 'NP':
          serie = 'NP01';
          break;
        case 'OT':
          serie = 'OT01';
          break;
        case 'COT':
          serie = 'COT1';
          break;
        default:
          throw new BadRequestException('Tipo de documento no reconocido');
      }

      const tipoDocConfig =
        (tipoDoc === '07' || tipoDoc === '08') && tipDocAfectado
          ? `${tipoDoc}:${tipDocAfectado}`
          : tipoDoc;
      const configuredSerie =
        tipoDocConfig !== tipoDoc
          ? (await this.prisma.empresaSerie.findFirst({
              where: { empresaId, tipoDoc: tipoDocConfig, activo: true },
              orderBy: { id: 'asc' },
            })) ||
            (await this.prisma.empresaSerie.findFirst({
              where: { empresaId, tipoDoc, activo: true },
              orderBy: { id: 'asc' },
            }))
          : await this.prisma.empresaSerie.findFirst({
              where: { empresaId, tipoDoc, activo: true },
              orderBy: { id: 'asc' },
            });

      // Una serie configurada solo puede pisar la calculada si es COHERENTE con el
      // documento afectado: las notas sobre boleta van en serie B* y las notas
      // sobre factura en F*.
      //
      // La búsqueda de arriba, al no encontrar la serie específica ("07:03"),
      // cae a la genérica del tipo ("07"). Si la empresa tenía configurada una
      // sola serie de notas —típicamente FCA1, creada para las notas de
      // factura—, esa genérica pisaba la BCA1 recién calculada y la nota sobre
      // una boleta salía numerada como nota sobre factura. SUNAT rechaza esa
      // contradicción con el error 2116 y la anulación nunca ocurre.
      const prefijoRequerido =
        (tipoDoc === '07' || tipoDoc === '08') && tipDocAfectado
          ? tipDocAfectado === '03'
            ? 'B'
            : 'F'
          : null;
      const serieConfigCoherente =
        !prefijoRequerido ||
        String(configuredSerie?.serie || '').startsWith(prefijoRequerido);

      const serieConfigAplicada =
        !!configuredSerie?.serie && serieConfigCoherente;
      if (serieConfigAplicada && configuredSerie) {
        serie = configuredSerie.serie;
      } else if (configuredSerie?.serie) {
        console.warn(
          `[obtenerSerieYCorrelativo] Serie configurada ${configuredSerie.serie} ignorada: ` +
            `el documento afectado es de tipo ${tipDocAfectado} y exige una serie ${prefijoRequerido}*. ` +
            `Se usa la serie calculada ${serie}.`,
        );
      }

      console.log('[obtenerSerieYCorrelativo] Querying for serie:', serie);

      const ultimo = await this.prisma.comprobante.findFirst({
        where: { empresaId, tipoDoc, serie },
        orderBy: { correlativo: 'desc' },
      });
      let correlativo = ultimo ? Number(ultimo.correlativo) + 1 : 1;

      // Antes de seguir por el final, ver si hay un hueco que se pueda llenar
      // sin romper la cronología (ver `correlativoDeHueco`).
      if (ultimo && fechaEmision) {
        const hueco = await this.correlativoDeHueco(
          empresaId,
          tipoDoc,
          serie,
          new Date(fechaEmision),
        );
        // Con Jamble, los números por debajo del piso (JAMBLE_CORRELATIVO_FLOOR)
        // se emitieron fuera de este sistema: no son huecos, están usados en
        // SUNAT. Reusarlos duplicaría el comprobante.
        const pisoJamble =
          useJambleSeries && (serie === 'B001' || serie === 'F001')
            ? this.getJambleCorrelativoFloor(empresaId, serie)
            : null;
        if (hueco && (!pisoJamble || hueco >= pisoJamble)) correlativo = hueco;
      }

      // El correlativo inicial configurado solo vale si su serie fue la que se
      // usó. Arrastrarlo desde una serie descartada numeraría la serie nueva
      // desde donde iba otra.
      if (
        !ultimo &&
        serieConfigAplicada &&
        configuredSerie?.correlativo &&
        correlativo < configuredSerie.correlativo
      ) {
        correlativo = configuredSerie.correlativo;
      }

      if (useJambleSeries && (serie === 'B001' || serie === 'F001')) {
        const floor = this.getJambleCorrelativoFloor(empresaId, serie);
        if (floor && correlativo < floor) {
          correlativo = floor;
        }
      }

      console.log(
        '[obtenerSerieYCorrelativo] Success - ultimo:',
        ultimo?.id,
        'nuevo correlativo:',
        correlativo,
      );

      return { serie, correlativo };
    } catch (error: any) {
      console.error('[obtenerSerieYCorrelativo] ❌ ERROR:', error.message);
      console.error('[obtenerSerieYCorrelativo] Error code:', error.code);
      console.error(
        '[obtenerSerieYCorrelativo] Full error:',
        JSON.stringify(error, null, 2),
      );
      throw error;
    }
  }

  // Afectaciones gratuitas Catálogo 07: 11-16 gravado gratuito, 21 exonerado gratuito,
  // 31-37 inafecto gratuito. Se emiten con valor referencial, precio de venta 0, tributo
  // GRA (9996) y NO suman al importe a pagar.
  private esGratuito(code: number): boolean {
    return (
      (code >= 11 && code <= 16) || code === 21 || (code >= 31 && code <= 37)
    );
  }

  private async cargarProductosYDetalles(
    detalles: any[],
    empresaId: number,
    tipoOperacionId?: number,
  ) {
    // Si la operación es de EXPORTACIÓN (Catálogo 51: 0200/0201/0202…), todas las
    // líneas se tratan como exportación (afectación 40, sin IGV) sin importar cómo
    // esté marcado el producto. La afectación depende de la operación, no del ítem.
    let esExportacion = false;
    if (tipoOperacionId != null) {
      const to = await this.prisma.tipoOperacion.findUnique({
        where: { id: tipoOperacionId },
        select: { codigo: true },
      });
      const codigo = to?.codigo ?? '';
      // Exportación de servicios (0200/0201/0202/0205/0206) empieza con '02'; exportación
      // de BIENES (0102) y exportación con anticipos (0113) NO, hay que detectarlas aparte.
      esExportacion =
        codigo.startsWith('02') || codigo === '0102' || codigo === '0113';
    }
    // Ley de Amazonía: decide la afectación por defecto y el candado de
    // `afectacionDeLinea` (ver producto/afectacion-igv.ts).
    const empresaAfectacion = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { leyAmazonia: true },
    });
    // Separar ítems con producto de ítems de servicio libre (sin productoId, ej. costo de envío)
    const productDetalles = detalles.filter((d) => d.productoId != null);
    const serviceDetalles = detalles.filter((d) => d.productoId == null);

    for (const s of serviceDetalles) {
      if (!String(s.descripcion ?? '').trim()) {
        throw new BadRequestException(
          'Los ítems de servicio (sin productoId) requieren una descripción.',
        );
      }
      const cantidad = Number(s.cantidad);
      const precioConIgv = Number(s.nuevoValorUnitario);
      if (!Number.isFinite(cantidad) || cantidad <= 0) {
        throw new BadRequestException(
          `Cantidad inválida para "${s.descripcion}"`,
        );
      }
      if (!Number.isFinite(precioConIgv) || precioConIgv < 0) {
        throw new BadRequestException(
          `Precio inválido para "${s.descripcion}"`,
        );
      }
    }

    // Normalizar IDs a números (solo ítems con producto)
    const productIds = productDetalles.map((d) => {
      const id = Number(d.productoId);
      if (Number.isNaN(id)) {
        throw new BadRequestException(`productoId inválido: ${d.productoId}`);
      }
      return id;
    });
    const productos = await this.prisma.producto.findMany({
      where: {
        id: { in: productIds },
        empresaId,
      },
      include: { unidadMedida: true },
    });

    // La consulta de arriba filtra por `empresaId` y por nada más: un ítem que no
    // vuelve es un producto de OTRA empresa (o de ninguna), o un id inexistente —
    // nunca uno "inactivo", porque el estado no entra en el filtro. El mensaje
    // anterior decía "encontrados pero inactivos" y luego imprimía "Estado: ACTIVO",
    // que no orientaba a nadie. Ahora cada id dice su motivo real.
    //
    // Dos líneas del mismo producto hacen que `productos` (sin repetir) sea más
    // corto que `productDetalles`; por eso los faltantes se calculan sobre ids
    // únicos y no sobre la diferencia de longitudes.
    if (productos.length !== productDetalles.length) {
      const encontrados = new Set(productos.map((p) => p.id));
      const faltantes = [...new Set(productIds)].filter(
        (id) => !encontrados.has(id),
      );

      if (faltantes.length > 0) {
        // Sin filtro de empresa: así se distingue "no existe" de "existe, pero
        // no es de esta empresa".
        const enLaBase = await this.prisma.producto.findMany({
          where: { id: { in: faltantes } },
          select: { id: true, descripcion: true, estado: true, empresaId: true },
        });
        const porId = new Map(enLaBase.map((p) => [p.id, p]));

        const motivo = (id: number) => {
          const p = porId.get(id);
          if (!p) return `ID ${id}: no existe en la base de datos`;
          if (p.empresaId !== empresaId) {
            const duenio =
              p.empresaId == null
                ? 'sin empresa asignada'
                : `empresa ${p.empresaId}`;
            return `ID ${id} (${p.descripcion}): pertenece a ${duenio}, no a la empresa ${empresaId} que emite`;
          }
          // Defensivo: con el filtro actual este caso no debería darse.
          return `ID ${id} (${p.descripcion}): no disponible (estado ${p.estado})`;
        };

        throw new BadRequestException(
          `No se puede emitir el comprobante. Revisa estos productos: ${faltantes
            .map(motivo)
            .join('; ')}`,
        );
      }
    }
    let mtoOperGravadas = 0;
    let mtoOpExoneradas = 0;
    let mtoOpInafectas = 0;
    let mtoOperExportacion = 0;
    let totalIGV = 0;
    const detalleFinal = detalles.map((item: any) => {
      // Ítem de servicio libre (sin productoId): ej. costo de envío al cliente
      if (item.productoId == null) {
        const cantidad = Number(item.cantidad);
        const precioConIgv = Number(item.nuevoValorUnitario);
        const unidadLibre = String(item.unidadVenta || item.unidad || 'ZZ')
          .trim()
          .toUpperCase();
        // Afectación del ítem libre: si la operación es exportación → 40; si no, respeta
        // lo enviado (p.ej. una línea de anticipo/adelanto exonerado o de exportación) y
        // por defecto gravado (10). Esto permite emitir "ANTICIPO DEL PEDIDO" sin IGV.
        // Sin afectación pedida (envío de la tienda o de la IA de Ventas, kit),
        // el default de la empresa: exonerado con Ley de Amazonía.
        const tipAfeIgvLibre = esExportacion
          ? 40
          : parseInt(afectacionDeLinea(item.tipoAfectacionIGV, null, empresaAfectacion, true), 10);
        // Mismo criterio que las líneas de producto (más abajo): el valor
        // unitario sin IGV NO se redondea a 2 decimales antes de multiplicar.
        // Redondearlo (27.12 en vez de 27.1186) hacía que 50 × S/ 32.00 saliera
        // gravado 1,356.00 / IGV 244.00 en vez de 1,355.93 / 244.07: el PDF y el
        // XML no cuadraban con lo que mostraba el POS al emitir. El valor de
        // venta de la línea se redondea, y el unitario se deriva de él con más
        // decimales (SUNAT admite hasta 10; regla 3271: cantidad × unitario =
        // valor de venta).
        let igvPct: number;
        let valorUnitario: number;
        let igvMonto: number;
        let mtoValorVenta: number;
        if (tipAfeIgvLibre === 20) {
          igvPct = 0;
          valorUnitario = precioConIgv;
          mtoValorVenta = this.round2(precioConIgv * cantidad);
          igvMonto = 0;
          mtoOpExoneradas += mtoValorVenta;
        } else if (tipAfeIgvLibre === 30) {
          igvPct = 0;
          valorUnitario = precioConIgv;
          mtoValorVenta = this.round2(precioConIgv * cantidad);
          igvMonto = 0;
          mtoOpInafectas += mtoValorVenta;
        } else if (tipAfeIgvLibre === 40) {
          igvPct = 0;
          valorUnitario = precioConIgv;
          mtoValorVenta = this.round2(precioConIgv * cantidad);
          igvMonto = 0;
          mtoOperExportacion += mtoValorVenta;
        } else if (this.esGratuito(tipAfeIgvLibre)) {
          // Gratuito: precioConIgv es el VALOR REFERENCIAL. Gravado gratuito (11-16) lleva
          // IGV referencial; exonerado/inafecto gratuito (21/31-37) no. No suma a ningún
          // balde onerable (queda fuera del importe a pagar).
          const grav = tipAfeIgvLibre >= 11 && tipAfeIgvLibre <= 16;
          igvPct = grav ? 18 : 0;
          valorUnitario = grav ? precioConIgv / 1.18 : precioConIgv;
          mtoValorVenta = this.round2(valorUnitario * cantidad);
          igvMonto = grav
            ? this.round2(precioConIgv * cantidad - mtoValorVenta)
            : 0;
        } else {
          igvPct = 18;
          valorUnitario = precioConIgv / 1.18;
          mtoValorVenta = this.round2(valorUnitario * cantidad);
          igvMonto = this.round2(precioConIgv * cantidad - mtoValorVenta);
          mtoOperGravadas += mtoValorVenta;
          totalIGV += igvMonto;
        }
        const esGratLibre = this.esGratuito(tipAfeIgvLibre);
        // Unitario sin IGV derivado del valor de venta ya redondeado (hasta 10
        // decimales) para que cantidad × unitario == valor de venta exacto.
        const mtoValorUnitarioLibre = esGratLibre
          ? 0
          : cantidad > 0
            ? parseFloat((mtoValorVenta / cantidad).toFixed(10))
            : this.round2(valorUnitario);
        // Producto externo (ítem libre) con número de serie: se conserva la serie en
        // el detalle para trazabilidad/garantía. No se valida contra inventario (no
        // hay producto en catálogo), solo se guarda tal cual la ingresó el usuario.
        const numerosSerieLibre = this.normalizarNumerosSerie(
          item.numerosSerie ?? item.series,
        );
        return {
          productoId: null,
          unidad: unidadLibre || 'ZZ',
          descripcion: String(item.descripcion).trim(),
          // Detalle multilínea bajo el título (cotización de servicios). Solo PDF;
          // el XML de SUNAT usa `descripcion` (ver detalle-adicional.ts).
          ...(normalizarDetalleAdicional(item.detalleAdicional)
            ? { detalleAdicional: normalizarDetalleAdicional(item.detalleAdicional) }
            : {}),
          cantidad,
          ...(numerosSerieLibre.length > 0
            ? { numerosSerie: numerosSerieLibre }
            : {}),
          // Valor referencial UNITARIO (sin IGV) para gratuitas → debe cuadrar con el
          // LineExtensionAmount (base). Para líneas onerosas, precio de venta incl. IGV.
          mtoPrecioUnitario: esGratLibre
            ? this.round2(valorUnitario)
            : this.round2(precioConIgv),
          // Precio de venta: 0 en gratuitas.
          mtoValorUnitario: mtoValorUnitarioLibre,
          mtoValorVenta,
          mtoBaseIgv: mtoValorVenta,
          porcentajeIgv: igvPct,
          igv: igvMonto,
          tipAfeIgv: tipAfeIgvLibre,
          totalImpuestos: igvMonto,
          // Igual que en las líneas de producto: el descuento por ítem viene
          // plegado en el precio, y sin este monto el PDF (link de WhatsApp)
          // salía sin la línea de descuento ni el precio de lista.
          mtoDescuento: esGratLibre
            ? 0
            : this.round2(
                Math.max(
                  0,
                  (Number(item.precioUnitarioOriginal ?? precioConIgv) -
                    precioConIgv) *
                    cantidad,
                ),
              ),
        };
      }

      const productoId = Number(item.productoId);
      const prod = productos.find((p) => p.id === productoId)!;
      const cantidad = Number(item.cantidad);
      const numerosSerie = this.normalizarNumerosSerie(
        item.numerosSerie ?? item.series,
      );
      const requiereSerie = this.productoRequiereSerie(prod);
      // Rubro vehículos (motos): anexar la ficha del vehículo (marca, VIN, motor,
      // cilindrada, etc.) a la descripción del ítem, estilo boleta vehicular. Si el
      // producto no tiene ficha de vehículo, devuelve el nombre tal cual.
      const descripcion = construirDescripcionVehiculo(
        item.descripcion ?? (prod as any).descripcion,
        (prod as any).atributosTecnicos,
      );
      // El precio ya llega convertido a soles desde el POS (los productos en USD se
      // convierten al agregarlos al carrito con el TC del día). El comprobante es en PEN.
      let precioConIgv =
        item.nuevoValorUnitario != null
          ? Number(item.nuevoValorUnitario)
          : Number((prod as any).precioUnitario);
      const tipAfeIgv = esExportacion
        ? 40
        : parseInt(
            afectacionDeLinea(item.tipoAfectacionIGV, (prod as any).tipoAfectacionIGV, empresaAfectacion),
            10,
          );

      // Regalo en S/ 0 (p. ej. de una nota de venta a 0): el valor referencial es
      // el precio del catálogo. Ver valorReferencialGratuito.
      if (this.esGratuito(tipAfeIgv)) {
        precioConIgv = valorReferencialGratuito(precioConIgv, (prod as any).precioUnitario);
      }

      let valorUnitario: number;
      let igvMonto: number;
      let igvPct: number;

      if (tipAfeIgv === 10) {
        // Gravado — extraer IGV incluido en precioUnitario
        // Fallback a 18% si igvPorcentaje es 0/null (evita TaxAmount=0 en SUNAT código 3111)
        igvPct = Number((prod as any).igvPorcentaje) || 18;
        valorUnitario = precioConIgv / (1 + igvPct / 100);
        igvMonto = precioConIgv * cantidad - valorUnitario * cantidad;
        mtoOperGravadas += valorUnitario * cantidad;
        totalIGV += igvMonto;
      } else if (tipAfeIgv === 20) {
        // Exonerado — sin IGV
        igvPct = 0;
        valorUnitario = precioConIgv;
        igvMonto = 0;
        mtoOpExoneradas += precioConIgv * cantidad;
      } else if (tipAfeIgv === 30) {
        // Inafecto — sin IGV
        igvPct = 0;
        valorUnitario = precioConIgv;
        igvMonto = 0;
        mtoOpInafectas += precioConIgv * cantidad;
      } else if (tipAfeIgv === 40) {
        // Exportación (Catálogo 07 código 40) — sin IGV, va al balde de exportación.
        igvPct = 0;
        valorUnitario = precioConIgv;
        igvMonto = 0;
        mtoOperExportacion += precioConIgv * cantidad;
      } else if (this.esGratuito(tipAfeIgv)) {
        // Gratuito: precioConIgv es el VALOR REFERENCIAL. Gravado gratuito (11-16) lleva IGV
        // referencial; exonerado/inafecto gratuito no. No suma a ningún balde onerable.
        const grav = tipAfeIgv >= 11 && tipAfeIgv <= 16;
        igvPct = grav ? Number((prod as any).igvPorcentaje) || 18 : 0;
        valorUnitario = grav ? precioConIgv / (1 + igvPct / 100) : precioConIgv;
        igvMonto = grav ? precioConIgv * cantidad - valorUnitario * cantidad : 0;
      } else {
        // Fallback: tratar como gravado
        igvPct = Number((prod as any).igvPorcentaje) || 18;
        valorUnitario = precioConIgv / (1 + igvPct / 100);
        igvMonto = precioConIgv * cantidad - valorUnitario * cantidad;
        mtoOperGravadas += valorUnitario * cantidad;
        totalIGV += igvMonto;
      }

      const esGratProd = this.esGratuito(tipAfeIgv);
      const mtoValorVenta = valorUnitario * cantidad;
      const mtoValorVentaRedondeado = this.round2(mtoValorVenta);
      // Valor unitario (sin IGV) que va a cac:Price/cbc:PriceAmount. SUNAT valida
      // (código 3271) que  cantidad × valorUnitario == valorVenta de la línea.
      // Redondear el unitario a 2 decimales rompe la línea con cantidades altas
      // (p. ej. 0.24×1000=240 ≠ 237.29). Por eso lo derivamos del valorVenta ya
      // redondeado, con más decimales (SUNAT admite hasta 10 en el valor unitario).
      const mtoValorUnitarioSunat = esGratProd
        ? 0
        : cantidad > 0
          ? parseFloat((mtoValorVentaRedondeado / cantidad).toFixed(10))
          : this.round2(valorUnitario);
      // Descuento por línea a mostrar en el ticket (monto bruto, incl. IGV). precioConIgv ya
      // viene con el descuento aplicado; precioUnitarioOriginal es el precio de lista. No
      // afecta base/IGV/total ni el XML de SUNAT: es únicamente informativo para la impresión.
      const precioListaConIgv =
        item.precioUnitarioOriginal != null
          ? Number(item.precioUnitarioOriginal)
          : precioConIgv;
      const mtoDescuento = this.round2(
        Math.max(0, (precioListaConIgv - precioConIgv) * cantidad),
      );
      return {
        productoId: (prod as any).id,
        // Fraccionamiento: usar unidadVenta del ítem si viene (ej. TABLETA vs CAJA)
        unidad: item.unidadVenta || (prod as any).unidadMedida.codigo,
        descripcion,
        ...(normalizarDetalleAdicional(item.detalleAdicional)
          ? { detalleAdicional: normalizarDetalleAdicional(item.detalleAdicional) }
          : {}),
        cantidad,
        mtoPrecioUnitario: esGratProd
          ? this.round2(valorUnitario)
          : this.round2(precioConIgv),
        mtoValorUnitario: mtoValorUnitarioSunat,
        mtoValorVenta: mtoValorVentaRedondeado,
        mtoBaseIgv: mtoValorVentaRedondeado,
        porcentajeIgv: igvPct,
        igv: this.round2(igvMonto),
        tipAfeIgv,
        totalImpuestos: this.round2(igvMonto),
        mtoDescuento,
        // Farmacia: propagar campos de trazabilidad y receta
        ...(item.loteId != null && { loteId: Number(item.loteId) }),
        ...(item.numeroReceta && { numeroReceta: item.numeroReceta }),
        ...(item.dniPaciente && { dniPaciente: item.dniPaciente }),
        ...(item.nombrePaciente && { nombrePaciente: item.nombrePaciente }),
        ...(item.medicoNombre && { medicoNombre: item.medicoNombre }),
        ...(numerosSerie.length > 0 ? { numerosSerie } : {}),
        ...(requiereSerie ? { requiereSerie: true } : {}),
      };
    });
    return {
      productos,
      detalleFinal,
      mtoOperGravadas: this.round2(mtoOperGravadas),
      mtoOpExoneradas: this.round2(mtoOpExoneradas),
      mtoOpInafectas: this.round2(mtoOpInafectas),
      mtoOperExportacion: this.round2(mtoOperExportacion),
      totalIGV: this.round2(totalIGV),
    };
  }

  /**
   * Valida receta médica y datos de controlados para rubros farmacia/botica/droguería.
   * Rechaza la emisión en backend (el frontend solo hace UX).
   */
  private async validarRecetasSiFarmacia(
    detalles: any[],
    empresaId: number,
  ): Promise<void> {
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { rubro: { select: { nombre: true } } },
    });
    const rubroNombre = empresa?.rubro?.nombre?.toLowerCase() ?? '';
    const habilitaRecetaMedica =
      rubroNombre.includes('farmacia') ||
      rubroNombre.includes('botica') ||
      rubroNombre.includes('medicament') ||
      rubroNombre.includes('drogueria') ||
      rubroNombre.includes('droguería');

    if (!habilitaRecetaMedica) return;

    const productIds = detalles
      .map((d) => Number(d.productoId))
      .filter((id) => !Number.isNaN(id));

    const productos = await this.prisma.producto.findMany({
      where: { id: { in: productIds }, empresaId },
      select: {
        id: true,
        descripcion: true,
        requiereReceta: true,
        controlado: true,
      },
    });
    const productoMap = new Map(productos.map((p) => [p.id, p]));

    for (const detalle of detalles) {
      const prod = productoMap.get(Number(detalle.productoId));
      if (!prod) continue;

      if (prod.requiereReceta && !detalle.numeroReceta) {
        throw new BadRequestException(
          `El producto "${prod.descripcion}" requiere número de receta médica.`,
        );
      }
      if (prod.controlado) {
        if (!detalle.dniPaciente) {
          throw new BadRequestException(
            `El producto controlado "${prod.descripcion}" requiere DNI del paciente.`,
          );
        }
        if (!detalle.medicoNombre) {
          throw new BadRequestException(
            `El producto controlado "${prod.descripcion}" requiere nombre del médico.`,
          );
        }
      }
    }
  }

  /**
   * Comprobante que documenta un pedido de la tienda (`input.pedidoTiendaId`,
   * lo manda el punto de venta y "Generar nota" de Pedidos):
   *   - un pedido con sede solo se documenta en esa sede (409): si saliera de
   *     otra, el stock bajaría donde el cliente no compró;
   *   - si la tienda lo aceptó con "vender sin stock" (tiendaVentaSinStock),
   *     la venta no se bloquea por stock aunque el mostrador no permita
   *     sobreventa: el dueño ya lo decidió para la tienda.
   * Sin pedido no cambia nada.
   */
  /** Descuento del cupón de tienda que trae el pedido (0 si no hay o no es de la empresa). */
  async descuentoCuponDelPedido(empresaId: number, pedidoTiendaId: unknown): Promise<number> {
    const id = Number(pedidoTiendaId);
    if (!Number.isInteger(id) || id <= 0) return 0;
    const pedido = await this.prisma.pedidoTienda.findFirst({
      where: { id, empresaId },
      select: { descuentoCupon: true },
    });
    return Number(pedido?.descuentoCupon ?? 0) || 0;
  }

  private async reglasVentaDesdePedidoTienda(
    empresaId: number,
    pedidoTiendaId: unknown,
    sedeEmisionId: number | undefined,
  ): Promise<{ permitirSinStock: boolean }> {
    if (pedidoTiendaId == null || pedidoTiendaId === '') {
      return { permitirSinStock: false };
    }
    const id = Number(pedidoTiendaId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new BadRequestException('pedidoTiendaId inválido');
    }
    const pedido = await this.prisma.pedidoTienda.findFirst({
      where: { id, empresaId },
      select: {
        estado: true,
        comprobanteId: true,
        sedeId: true,
        sede: { select: { nombre: true } },
        empresa: { select: { tiendaVentaSinStock: true } },
      },
    });
    if (!pedido) throw new NotFoundException('Pedido de la tienda no encontrado');
    if (pedido.estado === 'CANCELADO') {
      throw new BadRequestException('El pedido está cancelado.');
    }
    if (pedido.comprobanteId) {
      throw new BadRequestException('Este pedido ya tiene su comprobante.');
    }
    if (pedido.sedeId && sedeEmisionId && pedido.sedeId !== sedeEmisionId) {
      const emision = await this.prisma.sede.findFirst({
        where: { id: sedeEmisionId, empresaId },
        select: { nombre: true },
      });
      throw new ConflictException(
        mensajeSedeDistinta(pedido.sede?.nombre, emision?.nombre),
      );
    }
    return { permitirSinStock: pedido.empresa?.tiendaVentaSinStock === true };
  }

  private async resolverSedeParaStock(data: {
    empresaId: number;
    usuarioId?: number;
    sedeId?: number;
  }): Promise<number> {
    let sedeId = data.sedeId;

    if (!sedeId && data.usuarioId) {
      const usuario = await this.prisma.usuario.findUnique({
        where: { id: data.usuarioId },
        select: { sedeId: true },
      });
      if (usuario?.sedeId) sedeId = usuario.sedeId;
    }

    if (!sedeId) {
      const principal = await this.prisma.sede.findFirst({
        where: { empresaId: data.empresaId, esPrincipal: true },
        select: { id: true },
      });
      if (principal) sedeId = principal.id;
    }

    if (!sedeId) {
      throw new BadRequestException(
        'No se pudo determinar la sede para descontar stock',
      );
    }

    return sedeId;
  }

  // ── Preventas en notas de pedido (Empresa.preventaEnPedidos) ──────────────

  /** Servicio global de preventas; perezoso porque no todo contexto lo carga. */
  private get preventas(): PreventasService | undefined {
    try {
      return this.moduleRef?.get(PreventasService, { strict: false });
    } catch {
      return undefined;
    }
  }

  /**
   * Marca como PREVENTA las líneas que el punto de venta pidió así (productos
   * sin stock suficiente). Solo se llama para una nota de pedido que no
   * descuenta stock; en cualquier otro documento el flag se ignora.
   *
   * Sin ninguna línea que lo pida no consulta nada. Con el interruptor apagado
   * tampoco marca: el pedido se guarda como siempre. Un kit no puede ir en
   * preventa (se vende por sus componentes) y un servicio no tiene stock que
   * esperar.
   */
  private async marcarLineasDePreventa(
    detalles: any[],
    detalleFinal: any[],
    empresaId: number,
  ): Promise<void> {
    const { indices, kitRechazado } = lineasQuePidenPreventa(detalles ?? []);
    if (!indices.length && !kitRechazado) return;
    if (!(await leerInterruptorPreventa(this.prisma as any, empresaId))) return;
    if (kitRechazado) {
      throw new BadRequestException(
        `"${kitRechazado}" es un kit y los kits no se venden en preventa. ` +
          'Quítalo del pedido o agrégalo cuando haya stock de sus productos.',
      );
    }
    const productos = await this.prisma.producto.findMany({
      where: {
        id: { in: indices.map((i) => Number(detalles[i].productoId)) },
        empresaId,
      },
      select: { id: true, atributosTecnicos: true },
    });
    const servicios = new Set(
      productos
        .filter((p) => this.esProductoServicio(p.atributosTecnicos as any))
        .map((p) => p.id),
    );
    for (const i of indices) {
      const linea = detalleFinal?.[i];
      // La línea final tiene que ser la misma que se pidió (mismo producto).
      if (
        !linea ||
        linea.comboId != null ||
        Number(linea.productoId) !== Number(detalles[i].productoId) ||
        servicios.has(Number(linea.productoId))
      ) {
        continue;
      }
      linea.esPreventa = true;
    }
  }

  /** Producto+sede de las líneas de preventa de un comprobante ya cargado. */
  private paresPreventaDe(comp: {
    sedeId?: number | null;
    detalles?: Array<{ esPreventa?: boolean | null; productoId?: number | null }> | null;
  }): Array<{ productoId: number; sedeId: number }> {
    if (!comp?.sedeId) return [];
    return (comp.detalles ?? [])
      .filter((d) => d?.esPreventa === true && d.productoId != null)
      .map((d) => ({ productoId: Number(d.productoId), sedeId: Number(comp.sedeId) }));
  }

  private async validarStockDisponibleParaVenta(
    detalles: Array<{
      productoId: number | null;
      cantidad: number;
      loteId?: number | null;
    }>,
    data: {
      empresaId: number;
      usuarioId?: number;
      sedeId?: number;
      // Sync offline: la venta ya ocurrió (el cliente se llevó el producto), así
      // que el faltante de stock no bloquea: se registra en `avisos` y el stock
      // queda negativo.
      soloAvisar?: boolean;
      avisos?: string[];
      // Venta que sale de un pedido de la tienda aceptado con "vender sin
      // stock" (Empresa.tiendaVentaSinStock): el dueño ya decidió vender lo
      // agotado y la nota no puede contradecirlo. Solo lo activa
      // `reglasVentaDesdePedidoTienda`.
      permitirSinStock?: boolean;
      // Preventas: pedido que se está convirtiendo en venta. Lo que tiene
      // apartado es suyo y se le devuelve al validar (el resto de lo apartado
      // para otros pedidos no se vende).
      origenPreventaId?: number | null;
    },
  ): Promise<number> {
    const soloAvisar = data.soloAvisar === true;
    const sedeId = await this.resolverSedeParaStock(data);

    // Sobreventa configurable: si la empresa habilitó "permitirVentaSinStock",
    // NO se bloquea la venta por falta de stock (la salida se registra igual y el
    // stock puede quedar en 0). El resto de validaciones (producto existe, lote
    // activo/no vencido) se mantienen.
    const empresaVenta = await this.prisma.empresa.findUnique({
      where: { id: data.empresaId },
      select: { permitirVentaSinStock: true },
    });
    const permitirVentaSinStock =
      Boolean(empresaVenta?.permitirVentaSinStock) || data.permitirSinStock === true;

    // Preventas (Empresa.preventaEnPedidos): lo apartado para pedidos en
    // preventa no se le vende a otro. Las empresas que no las usan pagan una
    // lectura en memoria y nada más.
    const apartadoPreventa = (await empresaConPreventa(
      this.prisma as any,
      data.empresaId,
    ))
      ? await cargarAsignadoPreventa(this.prisma as any, {
          empresaId: data.empresaId,
          productoIds: detalles.map((d) => Number(d.productoId)),
          sedeIds: [sedeId],
          comprobantePropioId: data.origenPreventaId,
        })
      : null;

    for (const item of detalles) {
      // Ítems de servicio libre (sin productoId) no tienen stock que validar
      if (item.productoId == null) continue;
      const productoId = Number(item.productoId);
      const cantidad = Number(item.cantidad);

      if (!Number.isFinite(productoId) || productoId <= 0) {
        throw new BadRequestException(
          `productoId inválido para descontar stock: ${item.productoId}`,
        );
      }
      if (!Number.isFinite(cantidad) || cantidad <= 0) {
        throw new BadRequestException(
          `Cantidad inválida para descontar stock: ${item.cantidad}`,
        );
      }

      const producto = await this.prisma.producto.findFirst({
        where: { id: productoId, empresaId: data.empresaId },
        select: {
          id: true,
          descripcion: true,
          stock: true,
          atributosTecnicos: true,
          porcentajeVenta: true,
          porcentajeProvision: true,
          factorConversion: true,
        },
      });

      if (!producto) {
        throw new BadRequestException(
          'El producto no existe o no pertenece a la empresa',
        );
      }
      if (this.esProductoServicio(producto.atributosTecnicos as any)) continue;

      // Fraccionamiento: el lote guarda stock en unidad base (ej. tabletas).
      // Si se vende por CAJA (sin unidadVenta), descontar cantidad × factor.
      const factorConv = Number((producto as any).factorConversion ?? 1);
      const cantidadLote =
        factorConv > 1 && !(item as any).unidadVenta
          ? cantidad * factorConv
          : cantidad;

      if (item.loteId != null) {
        const lote = await this.prisma.productoLote.findFirst({
          where: {
            id: Number(item.loteId),
            productoId,
            producto: { empresaId: data.empresaId },
          },
          select: {
            lote: true,
            activo: true,
            stockActual: true,
            fechaVencimiento: true,
          },
        });

        if (!lote) {
          throw new BadRequestException(
            `El lote seleccionado para "${producto.descripcion}" no existe o no pertenece al producto`,
          );
        }
        if (!lote.activo) {
          throw new BadRequestException(
            `El lote ${lote.lote} de "${producto.descripcion}" está inactivo`,
          );
        }
        if (lote.fechaVencimiento && lote.fechaVencimiento < new Date()) {
          throw new BadRequestException(
            `El lote ${lote.lote} de "${producto.descripcion}" está vencido`,
          );
        }
        if (soloAvisar && num(lote.stockActual) < cantidadLote) {
          data.avisos?.push(
            `Lote ${lote.lote} de "${producto.descripcion}" quedó con stock insuficiente (había ${num(lote.stockActual)}, se vendieron ${cantidadLote}).`,
          );
        }
        if (
          !permitirVentaSinStock &&
          !soloAvisar &&
          num(lote.stockActual) < cantidadLote
        ) {
          throw new BadRequestException(
            `Stock insuficiente en lote ${lote.lote} para "${producto.descripcion}". Disponible: ${num(lote.stockActual)}, solicitado: ${cantidadLote}.`,
          );
        }
        continue;
      }

      const stockSede = await this.prisma.productoStock.findUnique({
        where: { productoId_sedeId: { productoId, sedeId } },
        select: { stock: true },
      });

      const stockBase = num(stockSede?.stock ?? producto.stock);
      const reservasActivas = await this.prisma.reserva.aggregate({
        _sum: { cantidad: true },
        where: {
          empresaId: data.empresaId,
          sedeId,
          productoId,
          ...filtroReservaActiva(),
        },
      });
      const reservado = num(reservasActivas._sum.cantidad);
      // Misma regla que la tienda virtual (common/utils/stock-disponible-sede).
      const apartado = apartadoPreventa?.get(claveProductoSede(productoId, sedeId));
      const disponibleVenta = disponibleParaVenta({
        stockBase,
        reservado,
        porcentajeProvision: producto.porcentajeProvision,
        asignadoPreventa: apartado?.total,
        asignadoPropio: apartado?.propio,
      });

      if (soloAvisar && disponibleVenta < cantidad) {
        data.avisos?.push(
          `"${producto.descripcion}" quedó con stock negativo: había ${disponibleVenta} y se vendieron ${cantidad} sin conexión.`,
        );
      }
      if (!permitirVentaSinStock && !soloAvisar && disponibleVenta < cantidad) {
        // Conversión de un pedido cuya preventa todavía no llegó completa: se
        // dice eso, no un "sin stock" a secas.
        if (data.origenPreventaId) {
          const esPreventaDelPedido =
            (await this.prisma.detalleComprobante.count({
              where: {
                comprobanteId: Number(data.origenPreventaId),
                productoId,
                esPreventa: true,
              },
            })) > 0;
          const porLlegar = mensajePreventaIncompleta({
            esPreventaDelPedido,
            descripcion: producto.descripcion,
            solicitado: cantidad,
            disponible: disponibleVenta,
          });
          if (porLlegar) throw new BadRequestException(porLlegar);
        }
        const deOtros = Math.max(0, (apartado?.total ?? 0) - (apartado?.propio ?? 0));
        throw new BadRequestException(
          `Stock no disponible para venta en "${producto.descripcion}". Disponible para venta: ${disponibleVenta}, solicitado: ${cantidad}.` +
            (deOtros > 0 ? ` (${deOtros} apartadas para pedidos en preventa.)` : ''),
        );
      }
    }

    return sedeId;
  }

  private async ajustarStock(
    detalles: any[],
    data?: {
      empresaId: number;
      comprobanteId: number;
      concepto: string;

      usuarioId?: number;
      sedeId?: number;
      // Sync offline: hora real y uuid de la operación (van al kardex).
      fecha?: Date;
      origenSyncUuid?: string;
      permitirSinStock?: boolean;
      // Preventas: pedido de origen de la conversión (ver la validación).
      origenPreventaId?: number | null;
    },
  ) {
    if (!data) {
      throw new BadRequestException(
        'No se recibieron datos para descontar stock',
      );
    }

    // Offline (origenSyncUuid): la venta ya ocurrió; el faltante ya se avisó en
    // la validación previa, aquí solo se descuenta (puede quedar negativo).
    const sedeId = await this.validarStockDisponibleParaVenta(detalles, {
      ...data,
      soloAvisar: Boolean(data.origenSyncUuid),
    });

    for (const item of detalles) {
      const productoId = Number(item.productoId);
      const cantidad = Number(item.cantidad);

      const producto = await this.prisma.producto.findFirst({
        where: { id: productoId, empresaId: data.empresaId },
        select: {
          stock: true,
          costoPromedio: true,
          atributosTecnicos: true,
          factorConversion: true,
        },
      });
      if (!producto) continue;
      if (this.esProductoServicio(producto.atributosTecnicos as any)) continue;

      const factorConvVenta = Number((producto as any).factorConversion ?? 1);
      const cantidadLote =
        factorConvVenta > 1 && !item.unidadVenta
          ? cantidad * factorConvVenta
          : cantidad;
      if (data && this.kardexService) {
        const costoUnitario = Number(producto.costoPromedio) || 0;

        const movimiento = await this.kardexService.registrarMovimiento({
          productoId,
          empresaId: data.empresaId,
          tipoMovimiento: 'SALIDA',
          concepto: data.concepto,
          cantidad,
          comprobanteId: data.comprobanteId,
          costoUnitario: costoUnitario,
          usuarioId: data.usuarioId,
          sedeId,
          fecha: data.fecha,
          origenSyncUuid: data.origenSyncUuid,
        });

        // Descuento de lote: atómico cuando viene loteId (farmacia), FEFO cuando no
        if (this.loteService) {
          if (item.loteId) {
            // Lote específico: descuento dentro de transacción propia para evitar sobreventa
            await this.prisma.$transaction(async (tx) => {
              await this.loteService.descontarStockLoteEnTx(tx, {
                loteId: Number(item.loteId),
                cantidad: cantidadLote,
                movimientoKardexId: movimiento.id,
              });
            });
          } else {
            await this.loteService.descontarStockLote(
              productoId,
              cantidadLote,
              movimiento.id,
            );
          }
        }

        // Notificación no bloqueante: si falla, no tumbamos la emisión
        try {
          await this.inventarioNotificaciones.verificarProductoDespuesVenta(
            productoId,
            data.empresaId,
            sedeId,
          );
        } catch (error) {
          console.error(
            'Error al notificar inventario después de venta:',
            error,
          );
        }
      }
    }
  }

  /**
   * Lo ya devuelto de una venta: sus propios INGRESO (ediciones) y los
   * movimientos de sus notas de crédito, incluida la SALIDA con que se deshace
   * la devolución de una nota descartada.
   */
  /**
   * Unidades que la nota descontó y siguen fuera (salidas − devoluciones). Una
   * guía de remisión hecha desde la nota descuenta a nombre de ella; al darla de
   * baja devuelve. Con esto la conversión a boleta sabe si ya salió el stock.
   */
  /**
   * Una nota de pedido cuyo stock salió con una guía de remisión no se edita ni
   * se anula sin dar de baja antes la guía: si no, el stock volvería dos veces.
   */
  private async exigirSinGuiaConStock(notaId: number, tipoDoc: string, empresaId: number) {
    if (tipoDoc !== 'NP') return;
    const guia = await this.prisma.guiaRemision.findFirst({
      where: { empresaId, comprobanteOrigenId: notaId, stockDescontado: true, bajaEn: null },
      select: { serie: true, correlativo: true },
    });
    if (guia) {
      throw new BadRequestException(
        `El stock de este pedido salió con la guía ${guia.serie}-${guia.correlativo}. ` +
          'Da de baja la guía primero.',
      );
    }
  }

  /**
   * Lo que una nota de venta arrastra del pedido o la orden de trabajo de la
   * que nació: lo que se cobró ahí y el stock que salió ahí (con la casilla del
   * administrador o con una guía de remisión).
   *
   * La nota no repite ni el cobro ni la salida, así que quien la convierte en
   * boleta o factura y mira solo la nota los da por inexistentes: emitía el
   * formal con el saldo completo y volvía a descontar el inventario.
   */
  private async arrastreDelOrigen(
    notaId: number,
    empresaId: number,
  ): Promise<{ cobrado: number; stockFuera: number }> {
    const nota = await this.prisma.comprobante.findFirst({
      where: { id: notaId, empresaId },
      select: { comprobanteOrigenId: true },
    });
    const origenId = nota?.comprobanteOrigenId;
    if (!origenId) return { cobrado: 0, stockFuera: 0 };
    const cobrado = await cobradoEnOrigenOT(this.prisma, origenId);
    // cobradoEnOrigenOT devuelve 0 si el origen no es un pedido ni una OT; el
    // stock se mide igual solo para esos dos.
    const origen = await this.prisma.comprobante.findFirst({
      where: { id: origenId, empresaId },
      select: { tipoDoc: true },
    });
    if (!origen || !ORIGENES_DE_NOTA_DE_VENTA.includes(origen.tipoDoc)) {
      return { cobrado: 0, stockFuera: 0 };
    }
    return { cobrado, stockFuera: await this.stockFueraDeNota(origenId, empresaId) };
  }

  /**
   * Boletas/facturas RECHAZADAS de esta nota que todavía tienen stock fuera.
   * Solo pasa con una nota de pedido que no descontó: la boleta descontó al
   * emitirse y el rechazo no lo devuelve. Las anuladas ya lo devolvieron.
   */
  private async rechazadosConStockDeNota(notaId: number, empresaId: number): Promise<number[]> {
    const rechazados = await this.prisma.comprobante.findMany({
      where: { comprobanteOrigenId: notaId, empresaId, estadoEnvioSunat: EstadoSunat.RECHAZADO },
      select: { id: true },
    });
    const conStock: number[] = [];
    for (const r of rechazados) {
      if ((await this.stockFueraDeNota(r.id, empresaId)) > 0) conStock.push(r.id);
    }
    return conStock;
  }

  async stockFueraDeNota(notaId: number, empresaId: number): Promise<number> {
    const salidas = await this.prisma.movimientoKardex.findMany({
      where: { comprobanteId: notaId, empresaId, tipoMovimiento: 'SALIDA' },
      select: { productoId: true, tipoMovimiento: true, cantidad: true },
    });
    if (salidas.length === 0) return 0;
    // Sin la observación: cuenta la salida completa aunque parte no se haya
    // podido descontar por falta de stock, igual que el criterio de siempre.
    const saldo = saldoPorDevolver(salidas, await this.devolucionesPrevias(notaId, empresaId));
    let total = 0;
    for (const v of saldo.values()) total += Math.max(0, v);
    return total;
  }

  /**
   * Guía de remisión desde una nota de pedido que no descontó (PUNTO FERRETERO
   * 19-11): el stock sale con la guía, a nombre de la nota, con la misma lógica
   * de una venta (kits, lotes, servicios, validación de stock).
   */
  async descontarStockPorGuia(params: {
    notaId: number;
    empresaId: number;
    sedeId?: number;
    usuarioId?: number;
    detalles: { productoId?: number | null; cantidad: number | string }[];
    concepto: string;
  }) {
    const detalles = params.detalles
      .filter((d) => d.productoId && Number(d.cantidad) > 0)
      .map((d) => ({ productoId: Number(d.productoId), cantidad: Number(d.cantidad) }));
    if (detalles.length === 0) return;
    await this.ajustarStock(detalles, {
      empresaId: params.empresaId,
      comprobanteId: params.notaId,
      concepto: params.concepto,
      usuarioId: params.usuarioId,
      sedeId: params.sedeId,
      // El pedido sale con su guía: lo apartado para su preventa es suyo.
      origenPreventaId: params.notaId,
    });
  }

  /** Devuelve lo que la guía descontó (baja de la guía): solo hasta lo que sigue fuera. */
  async devolverStockPorGuia(params: {
    notaId: number;
    empresaId: number;
    usuarioId?: number;
    detalles: { productoId?: number | null; cantidad: number | string }[];
    concepto: string;
  }) {
    const detalles = params.detalles
      .filter((d) => d.productoId && Number(d.cantidad) > 0)
      .map((d) => ({ productoId: Number(d.productoId), cantidad: Number(d.cantidad) }));
    if (detalles.length === 0) return;
    await this.revertirStock(detalles, {
      empresaId: params.empresaId,
      comprobanteId: params.notaId,
      concepto: params.concepto,
      usuarioId: params.usuarioId,
    });
  }

  private async devolucionesPrevias(comprobanteId?: number, empresaId?: number) {
    const origen = await this.prisma.comprobante.findUnique({
      where: { id: comprobanteId },
      select: { serie: true, correlativo: true },
    });
    // `numDocAfectado` se guarda con el correlativo con o sin ceros a la izquierda.
    const refs = origen
      ? [String(origen.correlativo), String(origen.correlativo).padStart(8, '0')].map(
          (corr) => `${origen.serie}-${corr}`,
        )
      : [];
    return this.prisma.movimientoKardex.findMany({
      where: {
        empresaId,
        OR: [
          { comprobanteId, tipoMovimiento: 'INGRESO' },
          {
            tipoMovimiento: { in: ['INGRESO', 'SALIDA'] },
            comprobante: { empresaId, tipoDoc: '07', numDocAfectado: { in: refs } },
          },
        ],
      },
      select: { productoId: true, tipoMovimiento: true, cantidad: true },
    });
  }

  private async revertirStock(
    detalles: any[],
    data?: {
      empresaId: number;
      comprobanteId: number;
      concepto: string;
      // Comprobante cuyas SALIDAs originales se buscan. En una Nota de Crédito
      // es el comprobante AFECTADO (la salida vive ahí, no en la NC); si se
      // omite, se asume que es el mismo comprobanteId (anulación/descarte).
      origenComprobanteId?: number;
      usuarioId?: number;
    },
  ) {
    // Resolver Sede ID (similar a ajustarStock)
    // Nota: Idealmente deberíamos revertir en la MISMA sede donde se hizo la salida.
    // Para eso, deberíamos consultar el movimiento original.

    // 1. Obtener movimientos originales de kardex asociados a este comprobante
    const movimientosOriginales = await this.prisma.movimientoKardex.findMany({
      where: {
        comprobanteId: data?.origenComprobanteId ?? data?.comprobanteId,
        empresaId: data?.empresaId,
        tipoMovimiento: 'SALIDA',
      },
      include: {
        // Relación con lotes (falta definirla en schema si no existe, pero asumimos que existe o la consultamos aparte)
        // Si la relación en prisma schema no se llama 'movimientosLote', hay que consultarla manualmente.
        // Asumiremos consulta manual para seguridad si no conozco el schema exacto.
      },
    });

    // Si el comprobante nunca descontó stock (p.ej. una Nota de Pedido creada sin
    // "Descontar del stock ahora", o una cotización), no hay salida que revertir:
    // devolver stock aquí inflaría el inventario. No hacemos nada.
    if (movimientosOriginales.length === 0) {
      return;
    }

    // Solo vuelve lo que la venta descontó y aún no se devolvió. Una venta sin
    // stock no descontó nada: devolver lo vendido inventaba unidades.
    const saldoDevolucion = saldoPorDevolver(
      movimientosOriginales,
      await this.devolucionesPrevias(
        data?.origenComprobanteId ?? data?.comprobanteId,
        data?.empresaId,
      ),
    );

    for (const item of detalles) {
      if (item.productoId) {
        const producto = await this.prisma.producto.findUnique({
          where: { id: item.productoId },
          select: { stock: true, costoPromedio: true, atributosTecnicos: true },
        });

        // Un servicio nunca tuvo SALIDA (ajustarStock lo saltea), así que
        // devolverle stock lo inventa: una venta de polo + delivery, al
        // anularse, dejaba el delivery en stock 1. El guard va acá y no en el
        // `return` de arriba porque en una venta mixta sí hay movimientos
        // originales —los del producto físico— y el corte no se activa.
        if (producto && this.esProductoServicio(producto.atributosTecnicos as any)) {
          continue;
        }

        const pedido = Number(item.cantidad);
        const saldo = saldoDevolucion.get(item.productoId) ?? 0;
        const cantidadADevolver = Math.max(0, Math.min(pedido, saldo));
        if (!(cantidadADevolver > 0)) continue;
        saldoDevolucion.set(item.productoId, saldo - cantidadADevolver);

        if (producto) {
          // Registrar movimiento de kardex GLOBAL (siempre se hace para subir el stock del producto)
          if (data && this.kardexService) {
            try {
              const costoUnitario = Number(producto.costoPromedio) || 0;

              const movimientoIngreso =
                await this.kardexService.registrarMovimiento({
                  productoId: item.productoId,
                  empresaId: data.empresaId,
                  tipoMovimiento: 'INGRESO',
                  concepto: data.concepto,
                  cantidad: cantidadADevolver,
                  comprobanteId: data.comprobanteId,
                  costoUnitario: costoUnitario,
                  usuarioId: data.usuarioId,
                  ...(cantidadADevolver < pedido
                    ? {
                        observacion: `De ${pedido} solo se devuelven ${cantidadADevolver}: el resto no se había descontado o ya se devolvió.`,
                      }
                    : {}),
                  sedeId:
                    movimientosOriginales.find(
                      (m) => m.productoId === item.productoId,
                    )?.sedeId ||
                    (
                      await this.prisma.sede.findFirst({
                        where: {
                          empresaId: data?.empresaId,
                          esPrincipal: true,
                        },
                        select: { id: true },
                      })
                    )?.id ||
                    1,
                });

              // --- REVERSIÓN DETALLADA DE LOTES ---
              if (this.loteService) {
                // Buscar si hubo salida de lotes para este producto en este comprobante
                const movOriginal = movimientosOriginales.find(
                  (m) => m.productoId === item.productoId,
                );

                if (movOriginal) {
                  // Buscar detalles de lote para ese movimiento
                  // Nombre de tabla en prisma suele ser camelCase. movimientoKardexLote ??
                  // Usaré consulta directa a la tabla intermedia
                  const movimientosLote =
                    await this.prisma.movimientoKardexLote.findMany({
                      where: { movimientoId: movOriginal.id },
                    });

                  if (movimientosLote.length > 0) {
                    // Hay lotes involucrados. Devolver el stock a cada uno.
                    for (const ml of movimientosLote) {
                      await this.loteService.aumentarStockLote(
                        ml.productoLoteId,
                        num(ml.cantidad), // Devolver la cantidad exacta que salió de este lote
                        movimientoIngreso.id, // Ligar al nuevo movimiento de anulación
                      );
                    }
                  }
                }
              }
            } catch (error) {
              console.error(
                'Error al registrar movimiento de kardex (reversión):',
                error,
              );
            }
          }
        }
      }
    }
  }

  private normalizarCuotasCredito(
    montoCredito: number,
    cuotas?: any[],
    fechaVencimientoCredito?: string | Date,
  ): Array<{ monto: number; fechaVencimiento: string }> {
    const totalCredito = this.round2(Number(montoCredito || 0));
    if (totalCredito <= 0) return [];

    const cuotasValidas = Array.isArray(cuotas) ? cuotas : [];
    const normalizadas = cuotasValidas
      .map((cuota) => ({
        monto: this.round2(Number(cuota?.monto ?? 0)),
        fechaVencimiento: String(cuota?.fechaVencimiento ?? '').slice(0, 10),
      }))
      .filter((cuota) => cuota.monto > 0 || cuota.fechaVencimiento);

    if (normalizadas.length === 0) {
      if (!fechaVencimientoCredito) {
        throw new BadRequestException(
          'La venta al crédito requiere fecha de vencimiento o cronograma de cuotas',
        );
      }
      const fecha = new Date(fechaVencimientoCredito);
      if (Number.isNaN(fecha.getTime())) {
        throw new BadRequestException(
          'Fecha de vencimiento de crédito inválida',
        );
      }
      return [
        {
          monto: totalCredito,
          fechaVencimiento: fecha.toISOString().slice(0, 10),
        },
      ];
    }

    for (const cuota of normalizadas) {
      if (cuota.monto <= 0) {
        throw new BadRequestException(
          'Todas las cuotas deben tener monto mayor a cero',
        );
      }
      const fecha = new Date(cuota.fechaVencimiento);
      if (!cuota.fechaVencimiento || Number.isNaN(fecha.getTime())) {
        throw new BadRequestException(
          'Todas las cuotas deben tener fecha de vencimiento válida',
        );
      }
      cuota.fechaVencimiento = fecha.toISOString().slice(0, 10);
    }

    const sumaCuotas = this.round2(
      normalizadas.reduce((sum, cuota) => sum + cuota.monto, 0),
    );
    if (Math.abs(sumaCuotas - totalCredito) > 0.01) {
      throw new BadRequestException(
        `La suma de cuotas (S/ ${sumaCuotas.toFixed(2)}) debe ser igual al saldo a crédito (S/ ${totalCredito.toFixed(2)})`,
      );
    }

    return normalizadas;
  }

  /**
   * Caja obligatoria (empresa.requiereCajaParaEmitir): quien emite —
   * incluido el admin — debe tener SU caja abierta en su sede. Aplica a
   * todo comprobante EXCEPTO cotizaciones (COT, que no mueven stock ni caja)
   * y flujos sin usuario (tienda online / importaciones automáticas).
   * Misma semántica que CajaService.verificarCajaAbierta (query directa para
   * no acoplar módulos).
   */
  private async exigirCajaAbiertaSiConfigurado(
    empresaId: number,
    usuarioId?: number,
    sedeId?: number,
    // Sync offline: la venta ocurrió en `fechaRef`, no "hoy".
    fechaRef?: Date,
  ) {
    if (!usuarioId) return;
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { requiereCajaParaEmitir: true },
    });
    if (!empresa?.requiereCajaParaEmitir) return;

    // El turno sigue abierto pasada la medianoche (ver caja/turno-abierto.ts).
    const ultimoMovimiento = await this.prisma.movimientoCaja.findFirst({
      where: {
        usuarioId,
        empresaId,
        ...(sedeId ? { sedeId } : {}),
        fecha: ventanaTurnoAbierto(fechaRef),
        estado: 'ACTIVO',
        tipoMovimiento: { in: ['APERTURA', 'CIERRE'] },
      },
      orderBy: { fecha: 'desc' },
    });
    const cajaAbierta =
      ultimoMovimiento && ultimoMovimiento.tipoMovimiento === 'APERTURA';
    if (!cajaAbierta) {
      throw new BadRequestException(
        'Tu empresa exige tener la caja abierta para emitir comprobantes. Abre tu caja en Ventas → Caja e inténtalo de nuevo (las cotizaciones no lo requieren).',
      );
    }
  }

  /**
   * Emite un comprobante formal. Si convierte notas o cotizaciones toma antes
   * el candado de conversión: ver `candado-conversion.ts`.
   */
  async crearFormal(
    ...args: Parameters<ComprobanteService['crearFormalConCandadoTomado']>
  ): ReturnType<ComprobanteService['crearFormalConCandadoTomado']> {
    const [input, , formalTipo, , , opts] = args;
    const convierte = (formalTipo === '01' || formalTipo === '03') && !opts?.importado;
    const origenes = convierte
      ? idsDeOrigen(input?.comprobanteOrigenId, input?.comprobanteOrigenIds ?? [])
      : [];
    if ((formalTipo === '01' || formalTipo === '03') && !opts?.importado && !opts?.regularizacion) {
      await exigirOperacionLibre(this.prisma, {
        empresaId: args[1],
        referencias: operacionesDelDetalle(input?.paymentDetails),
        comprobanteIds: origenes,
      });
    }
    return conCandadoDeConversion(this.prisma, origenes, () =>
      this.crearFormalConCandadoTomado(...args),
    );
  }

  /** No llamar directo: entra por `crearFormal`, que toma el candado. */
  async crearFormalConCandadoTomado(
    input: any,
    empresaId: number,
    formalTipo: '01' | '03' | '07' | '08',
    usuarioId?: number,
    sedeId?: number,
    opts?: {
      // Modo IMPORTACIÓN: registra un comprobante YA emitido a SUNAT sin
      // reenviarlo. Usa la serie/correlativo provistas en `input`, queda en
      // estado EMITIDO y NO consume cupo del plan. El controller NO debe llamar
      // a enviarSunat.execute para estos comprobantes.
      importado?: boolean;
      // Solo aplica en modo importado (default true). Ver ImportarComprobanteDto.
      afectarStock?: boolean;
      afectarCaja?: boolean;
      // Anulación y reemisión de un comprobante ya vendido (ver
      // regularizar-afectacion.service): no es una venta nueva, así que no
      // pide caja abierta ni vuelve a validar límites de precio.
      regularizacion?: boolean;
    },
  ) {
    const importado = opts?.importado === true;
    // La importación de comprobantes emitidos solo admite Facturas y Boletas.
    // NC/ND requieren manejo del documento afectado (fase posterior).
    if (importado && formalTipo !== '01' && formalTipo !== '03') {
      throw new BadRequestException(
        'La importación de comprobantes emitidos solo admite Facturas (01) y Boletas (03).',
      );
    }
    // Caja obligatoria (si la empresa lo configuró). Las importaciones de
    // comprobantes ya emitidos no son una venta en curso: quedan exentas.
    if (!importado && !opts?.regularizacion) {
      await this.exigirCajaAbiertaSiConfigurado(empresaId, usuarioId, sedeId);
    }
    const afectarStockImport = opts?.afectarStock !== false; // default true
    const afectarCajaImport = opts?.afectarCaja !== false; // default true
    const {
      fechaEmision,
      formaPagoTipo,
      formaPagoMoneda,
      tipoMoneda,
      medioPago: medioPagoRecibido,
      clienteId,
      leyenda,
      detalles,
      observaciones,
      ordenCompraCliente,
      clienteName,
      tipDocAfectado,
      numDocAfectado,
      tipoOperacionId,
      motivoId,
      montoDescuentoGlobal,
      vuelto,
      tipoDetraccionId,
      medioPagoDetraccionId,
      cuentaBancoNacion,
      porcentajeDetraccion,
      montoDetraccion,
      cuotas,
      retencionMonto,
      retencionPorcentaje,
      comprobanteOrigenId,
      comprobanteOrigenIds,
      paymentDetails,
      splitPayments,
      fechaVencimientoCredito,
    } = input;
    // Los medios nuevos (Izipay, Niubiz, Mercado Pago, BBVA QR) se guardan con su
    // código ("NIUBIZ POS") como en las notas de venta, para que los reportes no
    // los separen por cómo se escribió. Los de siempre quedan tal cual.
    const medioPago = codigoMedioExtra(medioPagoRecibido) ?? medioPagoRecibido;

    // Régimen RUS: no puede emitir Facturas (solo Boletas). Guard de defensa en profundidad
    // (el POS ya oculta la opción; esto blinda el endpoint ante llamadas directas).
    if (formalTipo === '01') {
      const empRegimen = await this.prisma.empresa.findUnique({
        where: { id: empresaId },
        select: { regimenTributario: true },
      });
      if (empRegimen?.regimenTributario === 'RUS') {
        throw new BadRequestException(
          'Las empresas del régimen RUS solo pueden emitir Boletas, no Facturas.',
        );
      }
    }

    // Cuando se convierte desde un informal (NV, TICKET, etc.) el stock normalmente
    // ya fue descontado al crear el informal — no volver a descontarlo. Excepción:
    // una Nota de Pedido pudo crearse SIN descontar stock, en cuyo caso el descuento
    // debe hacerse ahora, al emitir el comprobante formal.
    const esConversionDesdeInformal = comprobanteOrigenId != null;
    // ¿El comprobante origen ya movió stock? Se determina por la existencia de un
    // movimiento de kardex SALIDA asociado — robusto incluso para NPs antiguas.
    let origenYaDescontoStock = false;
    // Boletas rechazadas de la misma nota cuyas salidas de stock pasan a esta.
    let stockDeRechazados: number[] = [];
    // ¿Cuánta plata del origen YA entró a caja? La conversión no cobra de nuevo:
    // solo emite el documento formal de una venta ya cobrada.
    let montoYaCobradoEnOrigen = 0;
    // Si la nota ya se convirtió en parte: lo que le falta.
    let saldoNota: Awaited<ReturnType<ComprobanteService['saldoPorConvertir']>> = null;

    // La factura/boleta hecha desde una nota hereda su canal de venta si el
    // POS no manda otro.
    let canalVentaOrigen: string | null = null;
    // Y su vendedor atribuido: la boleta de una nota que ya era de un asesor
    // (p. ej. la que salió de su pedido) no pasa a nombre de quien la emite.
    let vendedorOrigen: { id: number; nombre: string | null } | null = null;
    // Validar que el comprobante origen pertenezca a esta empresa (seguridad)
    if (esConversionDesdeInformal) {
      const origen = await this.prisma.comprobante.findFirst({
        where: { id: Number(comprobanteOrigenId), empresaId },
        select: {
          id: true,
          canalVenta: true,
          vendedorCampoId: true,
          vendedorCampoNombre: true,
          tipoDoc: true,
          serie: true,
          correlativo: true,
          estadoPago: true,
          estadoEnvioSunat: true,
          mtoImpVenta: true,
        },
      });
      if (!origen) {
        throw new BadRequestException(
          'El comprobante de origen no existe o no pertenece a esta empresa',
        );
      }
      canalVentaOrigen = origen.canalVenta ?? null;
      if (origen.vendedorCampoId != null) {
        vendedorOrigen = {
          id: origen.vendedorCampoId,
          nombre: origen.vendedorCampoNombre ?? null,
        };
      }
      const tiposInformales = ['NV', 'TICKET', 'NP', 'OT', 'RH', 'CP'];
      if (!tiposInformales.includes(origen.tipoDoc)) {
        throw new BadRequestException(
          'El comprobante de origen no es de tipo informal',
        );
      }
      // Un informal anulado ya no representa una venta: convertirlo emitiría a
      // SUNAT un documento fiscal por una operación que se dio de baja.
      if (origen.estadoEnvioSunat === 'ANULADO') {
        throw new BadRequestException(
          `${origen.serie}-${origen.correlativo} está anulado y no puede convertirse en un comprobante formal.`,
        );
      }
      // Ya convertido: emitir un segundo formal duplicaría la venta en SUNAT, en
      // los reportes y en las comisiones. `editarNotaVenta` ya bloqueaba por lo
      // mismo; la conversión no lo hacía.
      // También si se facturó junto con otras notas en otro formal.
      // Convertida solo en parte: puede salir otro formal, pero únicamente con
      // lo que falta (ver saldo-por-convertir.ts).
      const yaConvertido = await this.formalQueContieneNota(Number(comprobanteOrigenId));
      if (yaConvertido) {
        saldoNota = await this.saldoPorConvertir(Number(comprobanteOrigenId));
      }
      if (yaConvertido && saldoNota) {
        const nuevas = (detalles as any[]) ?? [];
        const excesos = excesosSobreSaldo(saldoNota.pendientes, nuevas);
        if (excesos.length > 0) {
          throw new BadRequestException(
            `${origen.serie}-${origen.correlativo} ya se convirtió en parte ` +
              `(${saldoNota.formales.join(', ')}). Solo se puede emitir lo que falta: ` +
              `${excesos.join('; ')}.`,
          );
        }
      } else if (yaConvertido) {
        throw new BadRequestException(
          `${origen.serie}-${origen.correlativo} ya fue convertido a ` +
            `${yaConvertido.serie}-${String(yaConvertido.correlativo).padStart(8, '0')}. ` +
            'Emitir otro comprobante duplicaría la venta.',
        );
      }
      // Lo que sigue fuera, no si alguna vez hubo salidas: una guía dada de
      // baja ya devolvió su stock y la boleta tiene que descontarlo.
      // La nota que nació de un pedido o de una OT no repite su cobro ni su
      // salida de stock: se suman los de ese origen.
      const arrastre = await this.arrastreDelOrigen(
        Number(comprobanteOrigenId),
        empresaId,
      );
      origenYaDescontoStock =
        (await this.stockFueraDeNota(Number(comprobanteOrigenId), empresaId)) > 0 ||
        arrastre.stockFuera > 0;
      // Nota de pedido que no descontó y cuya boleta fue RECHAZADA: el stock
      // salió con esa boleta y sigue fuera (el rechazo no lo devuelve). La
      // nueva no lo descuenta de nuevo; se queda con esas salidas (ver abajo).
      if (!origenYaDescontoStock) {
        stockDeRechazados = await this.rechazadosConStockDeNota(
          Number(comprobanteOrigenId),
          empresaId,
        );
        origenYaDescontoStock = stockDeRechazados.length > 0;
      }

      const pagosOrigen = await this.prisma.pago.aggregate({
        where: { comprobanteId: Number(comprobanteOrigenId) },
        _sum: { monto: true },
      });
      // Notas antiguas quedaron marcadas COMPLETADO sin filas de Pago: su cobro
      // igual figura en caja (se suma por mtoImpVenta), así que también bloquea.
      montoYaCobradoEnOrigen = Math.max(
        this.round2(Number(pagosOrigen._sum.monto || 0) + arrastre.cobrado),
        origen.estadoPago === 'COMPLETADO'
          ? this.round2(Number(origen.mtoImpVenta || 0))
          : 0,
      );
      // Lo cobrado en la nota ya se aplicó en parte a los formales anteriores:
      // al saldo le toca solo lo que sobra, o se daría por pagado de más.
      // Nota cobrada entera: cualquier parte está pagada. Restar daba un
      // centavo de diferencia por el redondeo de cada línea.
      if (saldoNota) {
        const notaPagada =
          montoYaCobradoEnOrigen >= this.round2(Number(origen.mtoImpVenta || 0)) - 0.01;
        montoYaCobradoEnOrigen = notaPagada
          ? this.round2(Number(origen.mtoImpVenta || 0))
          : this.round2(Math.max(0, montoYaCobradoEnOrigen - saldoNota.yaEmitido));
      }
    }

    // Varias notas facturadas juntas. La primera ya se validó arriba como
    // cualquier conversión; las demás pasan las mismas reglas y además tienen
    // que ser del mismo cliente y moneda, y estar en el mismo estado de stock
    // (todas descontaron o ninguna): así stock, caja y comisiones se resuelven
    // con los mismos flags de una conversión simple.
    const origenesExtraIds: number[] = esConversionDesdeInformal
      ? [...new Set<number>(((comprobanteOrigenIds as unknown[]) ?? []).map(Number))].filter(
          (n) => Number.isInteger(n) && n > 0 && n !== Number(comprobanteOrigenId),
        )
      : [];
    let extraYaGeneroComision = false;
    if (saldoNota && origenesExtraIds.length > 0) {
      throw new BadRequestException(
        'El saldo de una nota convertida en parte se emite solo, no junto con otras notas.',
      );
    }
    if (origenesExtraIds.length > 0) {
      const extra = await this.validarNotasParaFacturarJuntas(
        empresaId,
        Number(comprobanteOrigenId),
        origenesExtraIds,
        origenYaDescontoStock,
      );
      montoYaCobradoEnOrigen = this.round2(montoYaCobradoEnOrigen + extra.cobrado);
      extraYaGeneroComision = extra.generoComision;
    }

    // Map retencion fields to detraccion fields if present
    const finalMontoDetraccion = retencionMonto || montoDetraccion;
    const finalPorcentajeDetraccion =
      retencionPorcentaje || porcentajeDetraccion;

    // ============= VALIDACIÓN DE LÍMITE DE COMPROBANTES =============
    // Solo validar para Facturas (01) y Boletas (03), no para notas.
    // En modo importado NO se valida: el documento ya fue emitido, no consume
    // cupo del plan del mes en curso.
    if (!importado && (formalTipo === '01' || formalTipo === '03')) {
      const usageStats = await this.getUsageStats(empresaId);
      if (!usageStats.puedeEmitir) {
        throw new BadRequestException(
          `Has alcanzado el límite de ${usageStats.limiteMaximo} comprobantes mensuales de tu plan "${usageStats.plan}". ` +
            `Para continuar emitiendo comprobantes, contacta a soporte para actualizar tu plan.`,
        );
      }
    }
    // ================================================================

    // Si es nota de crédito, usar lógica especializada
    if (formalTipo === '07') {
      return this.crearNotaCredito(input, empresaId, usuarioId, sedeId);
    }

    // Lógica original para facturas, boletas y notas de débito
    let finalClienteId: number | null = clienteId ?? null;
    if (clienteName === 'CLIENTES VARIOS') {
      const clienteVarios = await this.prisma.cliente.findFirst({
        where: {
          nombre: 'CLIENTES VARIOS',
          empresaId,
          estado: 'ACTIVO' as any,
        },
        select: { id: true },
      });
      if (!clienteVarios) {
        throw new BadRequestException(
          "No existe el cliente 'CLIENTES VARIOS' ACTIVO para esta empresa",
        );
      }
      finalClienteId = clienteVarios.id;
    } else if (!finalClienteId) {
      throw new BadRequestException('clienteId es requerido');
    }
    await exigirDeLaEmpresa(
      this.prisma,
      'cliente',
      [finalClienteId],
      empresaId,
      'El cliente no existe o no pertenece a la empresa',
    );
    await exigirDeLaEmpresa(
      this.prisma,
      'producto',
      (detalles || []).map((d: any) => d.productoId),
      empresaId,
      'Uno de los productos no existe o no pertenece a la empresa',
    );
    await this.exigirVendedorYListaDeLaEmpresa(empresaId, input);
    // El tipo del afectado sale de la serie (F/B): la serie de la ND depende de él.
    const tipoAfectadoND =
      formalTipo === '08'
        ? await this.validarNotaDebito(input, empresaId, finalClienteId)
        : null;

    // Descuento global en factura/boleta: SUNAT no admite un descuento global "suelto" sin
    // AllowanceCharge, así que se prorratea bajando el valor unitario de cada línea (igual
    // que hace el POS). Base, IGV y total quedan consistentes y el XML es válido; el monto
    // se persiste como mtoDescuentoGlobal para mostrarlo en el ticket.
    const descuentoGlobalFormal = this.round2(
      Math.max(0, Number(montoDescuentoGlobal ?? 0)),
    );
    const detallesEfectivos = aplicarDescuentoGlobal(
      detalles,
      descuentoGlobalFormal,
    );

    const {
      detalleFinal,
      mtoOperGravadas,
      mtoOpExoneradas,
      mtoOpInafectas,
      mtoOperExportacion,
      totalIGV,
    } = await this.cargarProductosYDetalles(
      detallesEfectivos,
      empresaId,
      tipoOperacionId,
    );

    // Una línea a S/ 0 sin afectación gratuita hace que SUNAT rechace el
    // documento y queme el número (ver linea-a-cero.ts). Los importados ya
    // fueron emitidos por fuera: se registran tal cual.
    if ((formalTipo === '01' || formalTipo === '03') && !importado) {
      const aCero = lineasACero(detalleFinal);
      if (aCero.length) throw new BadRequestException(mensajeLineasACero(aCero));
      const sinValor = gratuitasSinValor(detalleFinal);
      if (sinValor.length) throw new BadRequestException(mensajeGratuitasSinValor(sinValor));
    }

    // Detracción (SPOT): SUNAT emite la operación como Tipo 1001 y exige Código de Producto
    // SUNAT (UNSPSC) en cada línea. Sin él (ítem libre o producto sin código) SUNAT rechaza
    // con el error críptico 3181; se valida temprano con un mensaje claro.
    if ((input as any).tipoDetraccionId) {
      if (detalles.some((d: any) => d.productoId == null)) {
        throw new BadRequestException(
          'Las operaciones con detracción no admiten ítems libres: cada línea debe ser un producto con Código de Producto SUNAT (UNSPSC).',
        );
      }
      const prodsDet = await this.prisma.producto.findMany({
        where: {
          id: { in: detalles.map((d: any) => Number(d.productoId)) },
          empresaId,
        },
        select: { descripcion: true, codProdSunat: true },
      });
      const sinCodigo = prodsDet.filter(
        (p) => !String(p.codProdSunat ?? '').trim(),
      );
      if (sinCodigo.length) {
        throw new BadRequestException(
          `Para emitir con detracción, estos productos necesitan Código de Producto SUNAT (UNSPSC): ${sinCodigo
            .map((p) => p.descripcion)
            .join(', ')}.`,
        );
      }
    }

    // En importación de documentos históricos no se valida la disponibilidad de
    // números de serie (pudieron venderse por fuera del sistema).
    await this.validarSeriesComprobante(
      detalleFinal,
      empresaId,
      !origenYaDescontoStock && !importado,
    );

    // Validar cliente si viene explícito
    if (clienteName !== 'CLIENTES VARIOS' && finalClienteId) {
      const cli = await this.prisma.cliente.findFirst({
        where: { id: finalClienteId, empresaId, estado: 'ACTIVO' as any },
        select: { id: true },
      });
      if (!cli)
        throw new BadRequestException(
          'El cliente no existe o no pertenece a la empresa',
        );
    }

    // Validar tipoOperacion si se envía
    let tipoOperacionIdFinal: number | null = null;
    if (tipoOperacionId != null) {
      const to = await this.prisma.tipoOperacion.findUnique({
        where: { id: tipoOperacionId },
      });
      if (!to) {
        tipoOperacionIdFinal = null;
      } else {
        tipoOperacionIdFinal = tipoOperacionId;
      }
    }

    const valorVenta = this.round2(
      mtoOperGravadas + mtoOpExoneradas + mtoOpInafectas + mtoOperExportacion,
    );
    const subTotal = this.round2(valorVenta + totalIGV);
    const mtoImpVenta = subTotal;

    // Anticipos SUNAT: se descuentan del total (PayableAmount en el UBL). mtoImpVenta
    // se mantiene como el total completo (TaxInclusiveAmount).
    const anticiposInput = Array.isArray((input as any).anticipos)
      ? (input as any).anticipos
      : [];
    const mtoAnticipos = this.round2(
      anticiposInput.reduce((s: number, a: any) => s + Number(a?.monto || 0), 0),
    );

    // El total de anticipos no puede superar el importe del comprobante: si lo supera,
    // el PayableAmount saldría negativo y SUNAT lo rechaza (error 2062) dejando el
    // comprobante fallido y consumiendo correlativo. Validar temprano con mensaje claro.
    if (mtoAnticipos > 0 && mtoAnticipos > mtoImpVenta) {
      throw new BadRequestException(
        `El total de anticipos (${mtoAnticipos}) no puede superar el importe del comprobante (${mtoImpVenta}).`,
      );
    }

    // Todos los anticipos deben estar en la misma moneda que el comprobante: sus importes
    // se emiten con la moneda de la factura (sin conversión), así que mezclar monedas
    // corrompería los montos silenciosamente.
    const monedaComprobante = String(
      (input as any).tipoMoneda || 'PEN',
    ).toUpperCase();
    if (
      anticiposInput.some(
        (a: any) =>
          a?.moneda && String(a.moneda).toUpperCase() !== monedaComprobante,
      )
    ) {
      throw new BadRequestException(
        `Los anticipos deben estar en la misma moneda del comprobante (${monedaComprobante}).`,
      );
    }

    // Regularización de anticipos: validado y aceptado por SUNAT para operaciones SIN IGV
    // (exportación/exonerado/inafecto): la base no se reduce y el descuento lo hace
    // PrepaidAmount. En operaciones GRAVADAS con IGV, SUNAT (error 3277) exige reducir la
    // base imponible por el anticipo, mecánica distinta y aún no validada con un XML
    // aceptado de referencia. Se bloquea con un mensaje claro para no emitir un documento
    // que SUNAT rechazaría de forma críptica.
    if (mtoAnticipos > 0 && mtoOperGravadas > 0) {
      throw new BadRequestException(
        'La regularización de anticipos está disponible por ahora solo para operaciones sin IGV ' +
          '(exportación, exonerado o inafecto). Para ventas gravadas con IGV, emite el comprobante ' +
          'sin el descuento de anticipo o contáctanos para habilitar ese caso.',
      );
    }

    const fecha = new Date(fechaEmision);

    // Determinar estado y saldo para comprobantes formales
    // IMPORTANTE: formaPagoTipo es la fuente autoritativa
    // Si formaPagoTipo es CREDITO, es crédito aunque medioPago sea Efectivo
    const formaPagoTipoUpper = formaPagoTipo?.toUpperCase() || '';
    const esPagoCredito = formaPagoTipoUpper === 'CREDITO';
    const esPagoContado = !esPagoCredito; // Si no es crédito, es contado

    // Calcular descuento por detracción/retención
    const montoDescontado = finalMontoDetraccion
      ? Number(finalMontoDetraccion)
      : 0;

    let estadoPagoInicial: string;
    let saldoInicial: number;

    if (esPagoContado) {
      estadoPagoInicial = 'COMPLETADO';
      saldoInicial = 0;
    } else {
      // Crédito: saldo = total - detracción/retención
      estadoPagoInicial = 'PENDIENTE_PAGO';
      saldoInicial = Math.max(0, this.round2(mtoImpVenta - montoDescontado));
    }

    if (esPagoContado) {
      await this.validarDetallePago(
        paymentDetails,
        medioPago,
        mtoImpVenta,
        empresaId,
      );
    }

    const cuotasCredito = esPagoCredito
      ? this.normalizarCuotasCredito(
          saldoInicial,
          cuotas,
          fechaVencimientoCredito,
        )
      : null;

    const dataBase: any = {
      tipoOperacionId: tipoOperacionIdFinal ?? undefined,
      tipoDetraccionId: tipoDetraccionId ?? undefined,
      medioPagoDetraccionId: medioPagoDetraccionId ?? undefined,
      cuentaBancoNacion: cuentaBancoNacion ?? null,
      porcentajeDetraccion: finalPorcentajeDetraccion
        ? Number(finalPorcentajeDetraccion)
        : null,
      montoDetraccion: finalMontoDetraccion
        ? Number(finalMontoDetraccion)
        : null,
      cuotas: cuotasCredito ?? Prisma.JsonNull,
      tipoDoc: formalTipo,
      fechaEmision: fecha,
      formaPagoTipo,
      formaPagoMoneda,
      tipoMoneda,
      tipoCambio: input.tipoCambio != null ? Number(input.tipoCambio) : 1,
      observaciones: observaciones ?? null,
      ordenCompraCliente: ordenCompraCliente ?? null,
      canalVenta: normalizarCanalVenta(input.canalVenta) ?? canalVentaOrigen,
      clienteId: finalClienteId,
      empresaId,
      sedeId,
      usuarioId: usuarioId ?? undefined,
      // Cobranza en campo: vendedor de campo atribuido (denormalizado como en Pago).
      vendedorCampoId: input.vendedorCampoId ?? vendedorOrigen?.id ?? undefined,
      vendedorCampoNombre:
        input.vendedorCampoId != null
          ? (input.vendedorCampoNombre ?? undefined)
          : (vendedorOrigen?.nombre ?? input.vendedorCampoNombre ?? undefined),
      mtoOperGravadas,
      mtoOperInafectas: mtoOpInafectas,
      mtoOperExoneradas: mtoOpExoneradas,
      mtoOperExportacion,
      medioPago,
      paymentDetails: paymentDetails ?? Prisma.JsonNull,
      mtoIGV: totalIGV,
      valorVenta,
      totalImpuestos: totalIGV,
      subTotal,
      mtoImpVenta,
      mtoDescuentoGlobal: descuentoGlobalFormal > 0 ? descuentoGlobalFormal : 0,
      mtoAnticipos,
      anticipos: anticiposInput.length ? anticiposInput : Prisma.JsonNull,
      vuelto: vuelto != null ? Number(vuelto) : 0,
      // Importado: ya emitido en SUNAT ⇒ EMITIDO directo (aparece en SIRE y no lo
      // reintenta el scheduler). Emisión normal ⇒ PENDIENTE (lo enviará el flujo).
      estadoEnvioSunat: (importado ? 'EMITIDO' : 'PENDIENTE') as string,
      ...(importado && input.documentoId
        ? { documentoId: String(input.documentoId) }
        : {}),
      estadoPago: estadoPagoInicial,
      saldo: saldoInicial,
      fechaVencimientoCredito:
        esPagoCredito && fechaVencimientoCredito
          ? new Date(fechaVencimientoCredito)
          : undefined,
      ...(formalTipo === '08'
        ? {
            tipDocAfectado: tipoAfectadoND ?? tipDocAfectado ?? null,
            numDocAfectado: numDocAfectado ?? null,
            motivoId: motivoId ?? null,
          }
        : {}),
      detalles: { create: this.limpiarDetalleParaPersistencia(detalleFinal) },
      leyendas: {
        create: await this.construirLeyendas(
          empresaId,
          formalTipo,
          // En importación se calcula la leyenda "SON: ..." si no vino en el input.
          leyenda && String(leyenda).trim().length
            ? leyenda
            : importado
              ? `SON: ${numeroALetras(mtoImpVenta)
                  .toUpperCase()
                  .replace(/ Y (\d{2}\/100)$/, ' CON $1')} ${
                  monedaComprobante === 'USD' ? 'DÓLARES AMERICANOS' : 'SOLES'
                }`
              : leyenda,
        ),
      },
      // Vínculo con el documento informal de origen (NV, TICKET, NP, etc.)
      ...(esConversionDesdeInformal && comprobanteOrigenId != null
        ? { comprobanteOrigenId: Number(comprobanteOrigenId) }
        : {}),
    };

    // Validar receta médica en backend (guardia real, no solo UX)
    await this.validarRecetasSiFarmacia(detalles, empresaId);

    // Boleta/factura del punto de venta que documenta un pedido de la tienda:
    // misma sede del pedido y su "vender sin stock" (ver la función).
    const ventaPedidoTienda = importado
      ? { permitirSinStock: false }
      : await this.reglasVentaDesdePedidoTienda(
          empresaId,
          input?.pedidoTiendaId,
          input?.pedidoTiendaId
            ? await this.resolverSedeParaStock({ empresaId, usuarioId, sedeId })
            : undefined,
        );

    // En importación no se bloquea por stock insuficiente: son documentos
    // históricos y el inventario pudo variar por otras vías.
    // Preventas: boleta o factura que sale directo de un pedido. Lo apartado
    // para ese pedido es suyo (se refresca antes de validar).
    const origenPreventaId =
      !importado && comprobanteOrigenId != null && Number(comprobanteOrigenId) > 0
        ? Number(comprobanteOrigenId)
        : null;
    if (!origenYaDescontoStock && !importado) {
      if (origenPreventaId) {
        await this.preventas?.trasCambioDePedidos(empresaId, [origenPreventaId]);
      }
      await this.validarStockDisponibleParaVenta(detalleFinal, {
        empresaId,
        sedeId,
        usuarioId,
        permitirSinStock: ventaPedidoTienda.permitirSinStock,
        origenPreventaId,
      });
    }

    const comprobante = importado
      ? await this.crearComprobanteImportado(
          dataBase,
          String(input.serie),
          Number(input.correlativo),
          empresaId,
          formalTipo,
        )
      : await this.crearComprobanteConReintento(
          dataBase,
          formalTipo,
          tipoAfectadoND ?? tipDocAfectado ?? null,
          empresaId,
          20,
          input?.claveIdempotencia,
        );

    // En importación, el cobro solo se registra en caja si afectarCaja !== false.
    //
    // Conversión de un informal YA COBRADO: la plata entró a caja cuando se emitió
    // la nota; volver a registrarla aquí la contaba dos veces (caja y cierre de
    // turno, flujo de caja de Finanzas y conciliación bancaria). Mismo criterio que
    // ya tenían el stock y las comisiones. Si el origen se cobró solo en parte
    // (adelanto), se registra únicamente la diferencia que se cobra ahora.
    const montoPagoEmision = this.round2(
      Math.max(0, mtoImpVenta - montoYaCobradoEnOrigen),
    );
    if (
      esPagoContado &&
      montoPagoEmision > 0 &&
      (!importado || afectarCajaImport)
    ) {
      await this.registrarPagosDeEmision({
        comprobanteId: comprobante.id,
        empresaId,
        usuarioId,
        medioPago,
        paymentDetails,
        splitPayments,
        montoPagado: montoPagoEmision,
        documento: `${comprobante.serie}-${comprobante.correlativo}`,
        fecha,
      });
    }

    if (origenesExtraIds.length > 0) {
      await this.prisma.comprobanteOrigenExtra.createMany({
        data: origenesExtraIds.map((origenId) => ({ origenId, formalId: comprobante.id })),
      });
    }

    // Registrar movimientos de kardex SOLO si el origen aún no descontó stock.
    // Emisión directa o conversión de una NP que no descontó ⇒ se descuenta aquí.
    // Conversión de un informal que ya descontó (NV/TICKET/NP con descuento) ⇒ no.
    // En importación, solo si afectarStock !== false.
    // Las salidas de la boleta rechazada pasan a esta, que es ahora la venta:
    // anular esta devuelve el stock, y anular o descartar la rechazada ya no
    // lo devuelve dos veces (revertirStock busca las salidas por comprobante).
    if (stockDeRechazados.length > 0) {
      await this.prisma.movimientoKardex.updateMany({
        where: { comprobanteId: { in: stockDeRechazados }, empresaId },
        data: { comprobanteId: comprobante.id },
      });
    }

    if (!origenYaDescontoStock && (!importado || afectarStockImport)) {
      await this.ajustarStock(detalleFinal, {
        empresaId,
        comprobanteId: comprobante.id,
        concepto: `Venta ${formalTipo === '01' ? 'Factura' : formalTipo === '03' ? 'Boleta' : 'Nota de Débito'} ${comprobante.serie}-${comprobante.correlativo}`,
        sedeId,
        permitirSinStock: ventaPedidoTienda.permitirSinStock,
        usuarioId,
        origenPreventaId,
      });
      await this.registrarSeriesVendidas(comprobante.id, empresaId, sedeId);
    }

    // Registrar comisiones del vendedor (no bloqueante). La comisión se atribuye
    // al vendedor apuntado (vendedorCampoId); si no hay, cae al emisor (usuarioId).
    // Si este comprobante es la conversión de un informal (NV/TICKET/etc.) que YA
    // generó comisión, no se vuelve a generar para evitar el doble cobro.
    //
    // IMPORTANTE: en emisión normal los comprobantes FORMALES generan comisión
    // recién cuando SUNAT los ACEPTA (ver enviar-sunat.service). Aquí solo se
    // registra para documentos IMPORTADOS (histórico ya aceptado) que no pasan
    // por el envío a SUNAT.
    const vendedorComisionId = input.vendedorCampoId ?? usuarioId;
    let origenYaGeneroComision = false;
    if (esConversionDesdeInformal && comprobanteOrigenId != null) {
      origenYaGeneroComision =
        extraYaGeneroComision ||
        (await this.prisma.comisionVendedor.count({
          where: { comprobanteId: Number(comprobanteOrigenId) },
        })) > 0;
    }
    if (
      importado &&
      vendedorComisionId &&
      this.comisionesService &&
      !origenYaGeneroComision
    ) {
      try {
        await this.comisionesService.registrarComisionesDesdeComprobante({
          comprobanteId: comprobante.id,
          empresaId,
          vendedorId: vendedorComisionId,
          fechaEmision: new Date(fechaEmision),
          detalles: detalleFinal.map((d: any) => ({
            productoId: d.productoId ?? null,
            descripcion: d.descripcion,
            cantidad: d.cantidad,
            mtoPrecioUnitario: d.mtoPrecioUnitario,
          })),
        });
      } catch (err) {
        console.warn(
          '[crearFormal] Error al registrar comisiones:',
          err?.message,
        );
      }
    }

    return comprobante;
  }

  async registrarErrorSunat(id: number, errorMessage: string) {
    return this.prisma.comprobante.update({
      where: { id },
      data: {
        estadoEnvioSunat: 'FALLIDO_ENVIO',
        sunatErrorMsg: errorMessage,
      },
    });
  }

  /**
   * Elimina un comprobante que no pudo armarse correctamente antes de enviarse a SUNAT.
   * Solo debe llamarse cuando el error es de datos (SunatPayloadException), nunca
   * por errores de red, ya que esos sí deben reintentarse.
   */
  async eliminarComprobante(id: number) {
    // Este comprobante se descarta (p. ej. rechazo fatal de SUNAT por datos
    // inválidos). Si al crearlo se descontó stock, hay que DEVOLVERLO: de lo
    // contrario quedan SALIDAs de kardex huérfanas y el inventario baja por una
    // venta que nunca existió. `revertirStock` es no-op si no hubo SALIDA
    // (p. ej. conversión desde informal, donde la salida vive en el origen).
    const comp = await this.prisma.comprobante.findUnique({
      where: { id },
      select: {
        id: true,
        empresaId: true,
        tipoDoc: true,
        serie: true,
        correlativo: true,
        numDocAfectado: true,
        motivoId: true,
        comprobanteOrigenId: true,
        detalles: { select: { productoId: true, cantidad: true } },
      },
    });
    // Una nota de crédito rechazada nunca existió: la factura que anulaba
    // vuelve a estar vigente y el stock que devolvió se quita. Sin esto, al
    // borrar abajo sus movimientos, el stock quedaba sumado sin ningún rastro
    // en el kardex y la factura anulada por una nota que SUNAT no aceptó.
    if (comp?.tipoDoc === '07') {
      await this.revertirAnulacionPorNotaDescartada(comp);
      await this.deshacerDevolucionDeStockDeNota(comp);
    }
    if (comp && comp.tipoDoc !== '07') {
      await this.revertirStock(comp.detalles as any[], {
        empresaId: comp.empresaId,
        comprobanteId: id,
        concepto: `Descarte ${comp.tipoDoc} ${comp.serie}-${comp.correlativo} (rechazado)`,
      });
    }

    // Borrar hijos sin cascade antes de eliminar el padre
    await this.prisma.detalleComprobante.deleteMany({
      where: { comprobanteId: id },
    });
    await this.prisma.leyenda.deleteMany({ where: { comprobanteId: id } });
    // Al descartar un comprobante rechazado no debe quedar rastro en el kardex:
    // se eliminan tanto la SALIDA original como el INGRESO de reversión (el
    // stock ya quedó corregido por revertirStock). Otros movimientos ajenos no
    // se tocan (el filtro es por comprobanteId).
    await this.prisma.movimientoKardex.deleteMany({
      where: { comprobanteId: id },
    });
    await this.prisma.comprobante.delete({ where: { id } });
    // Preventas: el pedido del que salía vuelve a la cola. No lanza.
    if (comp?.comprobanteOrigenId) {
      await this.preventas?.trasCambioDePedidos(comp.empresaId, [
        comp.comprobanteOrigenId,
      ]);
    }
  }

  /**
   * Guarda una notificación de error fatal SUNAT antes de que el comprobante sea eliminado.
   * Así el usuario tiene trazabilidad de qué pasó sin necesidad de ver el comprobante eliminado.
   */
  async guardarLogErrorFatal(params: {
    empresaId: number;
    usuarioId?: number | null;
    serie: string;
    correlativo: number;
    tipoDoc: string;
    errorMsg: string;
  }): Promise<void> {
    try {
      let uid = params.usuarioId;
      if (!uid) {
        const adminUser = await this.prisma.usuario.findFirst({
          where: { empresaId: params.empresaId, rol: 'ADMIN_EMPRESA' },
          select: { id: true },
          orderBy: { id: 'asc' },
        });
        uid = adminUser?.id ?? null;
      }
      if (!uid) return; // sin usuario no se puede crear la notificación

      const correlativoStr = String(params.correlativo).padStart(8, '0');
      const tipoLabel: Record<string, string> = {
        '01': 'Factura',
        '03': 'Boleta',
        '07': 'Nota de Crédito',
        '08': 'Nota de Débito',
      };
      const tipo = tipoLabel[params.tipoDoc] ?? 'Comprobante';

      await this.prisma.notificacion.create({
        data: {
          usuarioId: uid,
          empresaId: params.empresaId,
          tipo: 'ERROR_SUNAT_FATAL',
          titulo: `${tipo} ${params.serie}-${correlativoStr} eliminado por error SUNAT`,
          mensaje: params.errorMsg,
          leida: false,
        },
      });
    } catch (logErr: any) {
      console.warn(
        '[guardarLogErrorFatal] No se pudo guardar el log:',
        logErr?.message,
      );
    }
  }

  /**
   * Elimina manualmente un comprobante atascado (PENDIENTE, FALLIDO_ENVIO o RECHAZADO).
   * Revierte el stock de los productos y borra el registro permanentemente.
   * No se permite sobre comprobantes ya EMITIDO o ANULADO.
   */
  /**
   * Marca un comprobante atascado en PENDIENTE_CONCILIACION como EMITIDO
   * (aceptado). Se usa para BOLETAS cuyo CDR se perdió en el envío pero que
   * SUNAT confirmó como registradas (error 1033 "informado anteriormente"):
   * QPSE no permite reconsultar el CDR de una boleta (responde 409 "no aplica"),
   * así que se concilia dejando constancia. No toca stock ni reenvía a SUNAT.
   */
  /**
   * Núcleo compartido de la Consulta de Validez. Nunca lanza: devuelve el
   * resultado de SUNAT, o `motivo` explicando por qué no se pudo consultar
   * (comprobante inexistente, tipo no soportado, faltan credenciales de API
   * SUNAT, o la llamada falló).
   *
   * Dos consumidores con necesidades opuestas: el endpoint manual convierte
   * `motivo` en un error explicativo para el usuario, y el scheduler solo
   * necesita saber si obtuvo respuesta para no reenviar a ciegas — un fallo de
   * consulta jamás debe tumbar el job.
   */
  async consultarValidezSunat(
    id: number,
    empresaId?: number,
  ): Promise<{
    comp: any | null;
    result: SunatValidezResult | null;
    motivo: string | null;
  }> {
    const comp = await this.prisma.comprobante.findFirst({
      where: { id, ...(empresaId != null ? { empresaId } : {}) },
      select: {
        id: true,
        tipoDoc: true,
        serie: true,
        correlativo: true,
        fechaEmision: true,
        mtoImpVenta: true,
        estadoEnvioSunat: true,
        sunatErrorMsg: true,
        empresa: {
          select: {
            ruc: true,
            sunatClientId: true,
            sunatClientSecret: true,
          },
        },
      },
    });
    if (!comp) {
      return { comp: null, result: null, motivo: 'Comprobante no encontrado' };
    }
    if (!['01', '03', '07', '08'].includes(comp.tipoDoc)) {
      return {
        comp,
        result: null,
        motivo:
          'Solo se puede verificar en SUNAT Facturas, Boletas y Notas (01/03/07/08).',
      };
    }
    const clientId = comp.empresa?.sunatClientId?.trim();
    const clientSecret = comp.empresa?.sunatClientSecret?.trim();
    const tokenApiperu = process.env.RENIEC_TOKEN?.trim();
    if ((!clientId || !clientSecret) && !tokenApiperu) {
      return {
        comp,
        result: null,
        motivo:
          'Faltan las credenciales de API SUNAT (Consulta de Validez). Configúralas en ' +
          'Empresa → Facturación (client_id / client_secret generados en tu portal SOL).',
      };
    }

    // Fecha de emisión: SUNAT la pide en dd/mm/aaaa y apiperu en aaaa-mm-dd.
    const f = new Date(comp.fechaEmision as any);
    const dd = String(f.getUTCDate()).padStart(2, '0');
    const mm = String(f.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = f.getUTCFullYear();
    const fechaEmision = `${dd}/${mm}/${yyyy}`;
    const monto = Number(comp.mtoImpVenta ?? 0);

    // Con credenciales propias, la API de SUNAT (gratis). Si no las tiene, o si
    // SUNAT está caída (204 en mantenimiento), la misma consulta por apiperu
    // (23-11): antes la empresa sin credenciales no podía verificar nada.
    let errorSunat: string | null = null;
    if (clientId && clientSecret) {
      try {
        const result = await new SunatValidezClient().verificar({
          clientId,
          clientSecret,
          rucEmisor: comp.empresa!.ruc,
          codComprobante: comp.tipoDoc,
          serie: comp.serie,
          numero: comp.correlativo,
          fechaEmision,
          monto: monto.toFixed(2),
        });
        return { comp, result, motivo: null };
      } catch (e: any) {
        errorSunat = e?.message || 'error desconocido';
        if (!tokenApiperu) {
          return { comp, result: null, motivo: `No se pudo consultar SUNAT: ${errorSunat}` };
        }
      }
    }
    try {
      const result = await consultarCpeApiperu({
        token: tokenApiperu!,
        rucEmisor: comp.empresa!.ruc,
        codComprobante: comp.tipoDoc,
        serie: comp.serie,
        numero: comp.correlativo,
        fechaEmision: `${yyyy}-${mm}-${dd}`,
        total: monto,
      });
      return { comp, result, motivo: null };
    } catch (e: any) {
      return {
        comp,
        result: null,
        motivo:
          `No se pudo consultar SUNAT: ${e?.message || 'error desconocido'}` +
          (errorSunat ? ` (con tus credenciales: ${errorSunat})` : ''),
      };
    }
  }

  /**
   * Verifica en SUNAT (API "Consulta de Validez de CPE") si un comprobante fue
   * ACEPTADO. Si lo está y estaba en PENDIENTE_CONCILIACION/PENDIENTE/FALLIDO_ENVIO,
   * lo marca EMITIDO dejando constancia. No reenvía nada a SUNAT ni toca stock.
   * Requiere que la empresa tenga cargadas las credenciales de API SUNAT
   * (sunatClientId / sunatClientSecret) generadas en el portal SOL.
   */
  async verificarValidezSunat(id: number, empresaId: number) {
    const { comp, result, motivo } = await this.consultarValidezSunat(
      id,
      empresaId,
    );
    if (!comp) throw new NotFoundException('Comprobante no encontrado');
    if (!result) throw new BadRequestException(motivo!);

    // Estados de los que SÍ se puede salir con lo que diga SUNAT. Un comprobante
    // ya EMITIDO o ANULADO no se toca: su estado es más específico que el que
    // devuelve la consulta.
    const estadosConciliables = [
      'PENDIENTE_CONCILIACION',
      'PENDIENTE',
      'FALLIDO_ENVIO',
    ];
    const conciliable = estadosConciliables.includes(
      String(comp.estadoEnvioSunat),
    );

    let conciliado = false;
    // Estado en que queda el comprobante tras la verificación, para que la UI
    // repinte la fila y ofrezca las acciones que ese estado sí permite.
    let estadoResultante = String(comp.estadoEnvioSunat);
    if (result.estado === 'ACEPTADO' && conciliable) {
      await this.prisma.comprobante.update({
        where: { id: comp.id },
        data: {
          estadoEnvioSunat: 'EMITIDO' as any,
          sunatNextRetryAt: null,
          sunatErrorMsg:
            'Verificado en SUNAT (Consulta de Validez): comprobante ACEPTADO.',
        },
      });
      conciliado = true;
      estadoResultante = 'EMITIDO';
      // El comprobante pasa a aceptado por esta vía, no por un CDR: hay que
      // disparar a mano los efectos que `execute()` aplica al recibir el CDR.
      // Para una nota de crédito de anulación, esto es lo que efectivamente
      // anula el documento afectado.
      await this.enviarSunatService.aplicarEfectosDeAceptacion(comp.id);
    } else if (
      result.estado === 'NO_EXISTE' &&
      String(comp.estadoEnvioSunat) === 'PENDIENTE'
    ) {
      // SUNAT no tiene el comprobante: el envío nunca llegó. Dejarlo "En
      // procesamiento" no solo es falso, además lo deja sin ninguna acción
      // posible — reemitir exige RECHAZADO o FALLIDO_ENVIO. FALLIDO_ENVIO es
      // lo que de verdad pasó, y habilita tanto el reintento automático del
      // Job 2 como el botón "Reemitir a SUNAT".
      //
      // Solo desde PENDIENTE: un PENDIENTE_CONCILIACION nace de un 1033 de la
      // propia SUNAT ("ya registrado"), evidencia más específica que un
      // NO_EXISTE que puede venir de un monto o una fecha que no casan.
      // La causa original del envío fallido es justo lo que hace falta para
      // decidir si reemitir sirve de algo (un [CONFIG] no se arregla
      // reintentando), así que se conserva en vez de pisarla con el veredicto.
      // No se reencadena si ya se verificó antes, para que el mensaje no crezca
      // sin fin al verificar varias veces.
      const causaPrevia = String(comp.sunatErrorMsg || '').trim();
      const yaVerificado = causaPrevia.startsWith('Verificado en SUNAT');
      const veredicto =
        'Verificado en SUNAT (Consulta de Validez): el comprobante NO figura como registrado. ' +
        'El envío nunca llegó a SUNAT; se reintentará automáticamente y puede reemitirse a mano.';
      await this.prisma.comprobante.update({
        where: { id: comp.id },
        data: {
          estadoEnvioSunat: 'FALLIDO_ENVIO' as any,
          // Media hora de margen antes de que el Job 2 lo vuelva a enviar.
          //
          // Con reintento inmediato el comprobante volvía a PENDIENTE en el
          // siguiente ciclo del scheduler (5 min) y el usuario se quedaba sin
          // poder descartarlo —descartar exige que NO esté PENDIENTE—, con lo
          // que verificar y descartar se volvía una carrera imposible de ganar.
          // Quien acaba de verificar a mano necesita margen para decidir si
          // reemite o descarta; pasada la media hora el sistema sigue solo.
          sunatNextRetryAt: new Date(Date.now() + 30 * 60 * 1000),
          sunatErrorMsg:
            causaPrevia && !yaVerificado
              ? `${veredicto} Último error del envío: ${causaPrevia}`
              : causaPrevia || veredicto,
        },
      });
      estadoResultante = 'FALLIDO_ENVIO';
    } else if (result.estado === 'ANULADO' && conciliable) {
      // SUNAT lo tiene dado de baja. Dejarlo en PENDIENTE haría que el scheduler
      // lo reenviara indefinidamente contra un número que ya no existe.
      await this.prisma.comprobante.update({
        where: { id: comp.id },
        data: {
          estadoEnvioSunat: 'ANULADO' as any,
          sunatNextRetryAt: null,
          sunatErrorMsg:
            'Verificado en SUNAT (Consulta de Validez): comprobante ANULADO / dado de baja.',
        },
      });
      estadoResultante = 'ANULADO';
    }

    return {
      estado: result.estado, // ACEPTADO | NO_EXISTE | ANULADO | DESCONOCIDO
      estadoCp: result.estadoCp,
      conciliado, // true si se marcó EMITIDO en este llamado
      estadoEnvioSunat: estadoResultante,
      serie: comp.serie,
      correlativo: comp.correlativo,
      observaciones: result.observaciones,
    };
  }

  /**
   * Valida que un comprobante pueda REEMITIRSE a SUNAT. Solo se permite cuando
   * NO fue aceptado: RECHAZADO (SUNAT devolvió CDR con error) o FALLIDO_ENVIO
   * (nunca llegó a enviarse). En esos casos la serie-correlativo sigue libre y
   * puede reenviarse el mismo número con el XML corregido. Un comprobante
   * EMITIDO/aceptado NO se reemite: se corrige con nota de crédito.
   * Devuelve los datos del comprobante; el reenvío real lo hace
   * EnviarSunatService.execute() desde el controller.
   */
  /**
   * Respuesta HONESTA de una reemisión manual. `enviarSunat.execute` devuelve
   * mensajes pensados para el mostrador ("Comprobante registrado correctamente…")
   * aunque el envío haya fallado (RED/CONFIG), porque en una venta lo importante
   * es no bloquear al cliente. Al REEMITIR el que mira es el administrador y
   * necesita saber qué pasó de verdad: se relee el estado persistido y se arma
   * el resultado a partir de él, nunca del texto del flujo de venta.
   */
  async resultadoReemision(id: number, sunatResp: any) {
    const comp = await this.prisma.comprobante.findUnique({
      where: { id },
      select: {
        serie: true,
        correlativo: true,
        estadoEnvioSunat: true,
        sunatErrorMsg: true,
        sunatNextRetryAt: true,
      },
    });
    const estado = String(comp?.estadoEnvioSunat || sunatResp?.status || '');
    // "[RED] (intento 3/30): QPSE: …" → "QPSE: …"
    const detalle = String(comp?.sunatErrorMsg || '')
      .replace(/^\[(DATOS|RED|CONFIG)\]\s*(\(intento \d+\/\d+\):\s*)?/i, '')
      .trim();
    const proximo = comp?.sunatNextRetryAt
      ? ` El sistema volverá a intentarlo automáticamente (próximo intento: ${new Date(comp.sunatNextRetryAt).toLocaleString('es-PE', { timeZone: 'America/Lima' })}).`
      : '';
    let status: string;
    let message: string;
    switch (estado) {
      case 'EMITIDO':
        status = 'ACEPTADO';
        message = 'Comprobante reemitido y aceptado por SUNAT.';
        break;
      case 'PENDIENTE':
        status = 'PENDIENTE';
        message =
          'El comprobante fue enviado pero SUNAT aún no devuelve su respuesta (CDR). Queda "En procesamiento"; el sistema seguirá consultando el estado automáticamente.';
        break;
      case 'PENDIENTE_CONCILIACION':
        status = 'PENDIENTE_CONCILIACION';
        message =
          sunatResp?.message ||
          'SUNAT informa que este comprobante ya fue registrado antes; requiere conciliación.';
        break;
      case 'FALLIDO_ENVIO':
        status = 'FALLIDO_ENVIO';
        message = `No se pudo reemitir: ${detalle || 'error al enviar a SUNAT'}.${proximo}`;
        break;
      case 'RECHAZADO':
        status = 'RECHAZADO';
        message = `SUNAT rechazó el comprobante: ${detalle || 'revisa los datos e intenta de nuevo'}.`;
        break;
      default:
        status = estado || 'DESCONOCIDO';
        message = sunatResp?.message || 'Reemisión procesada.';
    }
    return {
      status,
      estadoEnvioSunat: estado,
      message,
      errorMsg: detalle || null,
      comprobanteId: id,
      serie: comp?.serie ?? sunatResp?.serie,
      correlativo: comp?.correlativo ?? sunatResp?.correlativo,
      reemitido: true,
    };
  }

  async prepararReemision(id: number, empresaId: number) {
    const comp = await this.prisma.comprobante.findFirst({
      where: { id, empresaId },
      select: {
        id: true,
        estadoEnvioSunat: true,
        serie: true,
        correlativo: true,
        tipoDoc: true,
      },
    });
    if (!comp) throw new NotFoundException('Comprobante no encontrado');
    const reemitibles: EstadoSunat[] = [
      EstadoSunat.RECHAZADO,
      EstadoSunat.FALLIDO_ENVIO,
    ];
    if (!reemitibles.includes(comp.estadoEnvioSunat as EstadoSunat)) {
      throw new BadRequestException(
        `Solo se pueden reemitir comprobantes RECHAZADOS o con envío fallido. ` +
          `Este está en estado ${comp.estadoEnvioSunat}. ` +
          `Un comprobante aceptado por SUNAT se corrige con una nota de crédito.`,
      );
    }
    await this.exigirNotaSinOtroFormal(comp);
    return comp;
  }

  /**
   * Un formal RECHAZADO libera su nota (ver convertidos.ts): la nota se vuelve
   * a convertir en otro número. Reemitir después el rechazado dejaría dos
   * boletas aceptadas por la misma venta. Se rechaza si lo que lleva ya salió
   * en otro formal vigente de la misma nota; si la nota se convirtió en parte
   * y lo suyo sigue pendiente, se puede reemitir.
   */
  private async exigirNotaSinOtroFormal(comp: { id: number; tipoDoc: string }) {
    const formal = await this.prisma.comprobante.findUnique({
      where: { id: comp.id },
      select: {
        comprobanteOrigenId: true,
        detalles: { select: { productoId: true, descripcion: true, cantidad: true } },
        origenesExtra: { select: { origenId: true } },
      },
    });
    if (!formal) return;
    const notaIds = [
      ...(formal.comprobanteOrigenId != null ? [formal.comprobanteOrigenId] : []),
      ...(formal.origenesExtra ?? []).map((x) => x.origenId),
    ];
    const nombre = comp.tipoDoc === '01' ? 'esta factura rechazada' : 'esta boleta rechazada';
    for (const notaId of notaIds) {
      const [nota, otros, junta] = await Promise.all([
        this.prisma.comprobante.findUnique({
          where: { id: notaId },
          select: { serie: true, correlativo: true, detalles: { orderBy: { id: 'asc' } } },
        }),
        this.prisma.comprobante.findMany({
          where: { comprobanteOrigenId: notaId, id: { not: comp.id }, ...FORMAL_VIVO },
          orderBy: { id: 'asc' },
          select: {
            serie: true,
            correlativo: true,
            detalles: { select: { productoId: true, descripcion: true, cantidad: true } },
          },
        }),
        this.prisma.comprobanteOrigenExtra.findUnique({
          where: { origenId: notaId },
          select: { formalId: true, formal: { select: { serie: true, correlativo: true, estadoEnvioSunat: true } } },
        }),
      ]);
      if (!nota) continue;
      const doc = (c: { serie: string; correlativo: number }) => `${c.serie}-${c.correlativo}`;
      const enOtro =
        junta && junta.formalId !== comp.id && formalSigueVivo(junta.formal.estadoEnvioSunat)
          ? junta.formal
          : null;
      // Si el rechazado la facturó junto con otras, la nota iba entera: con
      // cualquier otro formal vigente ya salió. Si la apunta directo, solo
      // choca lo que se pase de lo que todavía falta convertir.
      let choca: { serie: string; correlativo: number } | null = enOtro;
      if (!choca && otros.length > 0) {
        const esPrincipal = formal.comprobanteOrigenId === notaId;
        const pendientes = lineasPorConvertir(
          nota.detalles,
          otros.flatMap((o) => o.detalles),
        );
        if (!esPrincipal || excesosSobreSaldo(pendientes, formal.detalles).length > 0) {
          choca = otros[otros.length - 1];
        }
      }
      if (choca) {
        throw new BadRequestException(
          `La nota ${doc(nota)} ya se volvió a emitir en ${doc(choca)}; ${nombre} no se reemite.`,
        );
      }
    }
  }

  async conciliarComprobante(id: number, empresaId: number) {
    const comp = await this.prisma.comprobante.findFirst({
      where: { id, empresaId },
      select: {
        id: true,
        estadoEnvioSunat: true,
        serie: true,
        correlativo: true,
      },
    });
    if (!comp) throw new NotFoundException('Comprobante no encontrado');
    if (comp.estadoEnvioSunat !== 'PENDIENTE_CONCILIACION') {
      throw new BadRequestException(
        `Solo se pueden conciliar comprobantes en estado PENDIENTE_CONCILIACION (estado actual: ${comp.estadoEnvioSunat}).`,
      );
    }
    return this.prisma.comprobante.update({
      where: { id: comp.id },
      data: {
        estadoEnvioSunat: 'EMITIDO' as any,
        sunatNextRetryAt: null,
        sunatErrorMsg:
          'Conciliado manualmente: SUNAT confirmó registro previo (1033). CDR no disponible vía QPSE.',
      },
    });
  }

  async descartarComprobante(id: number, empresaId: number) {
    const comp = await this.prisma.comprobante.findFirst({
      where: { id, empresaId },
      include: { detalles: true },
    });

    if (!comp) throw new NotFoundException('Comprobante no encontrado');

    // Los comprobantes informales (NV, TICKET, RH, CP, NP, OT) pueden eliminarse
    // siempre — incluso ANULADO — porque no son documentos SUNAT y su borrado
    // libera el correlativo. Los formales EMITIDO/ANULADO NO pueden borrarse.
    const isInformal = ['TICKET', 'NV', 'RH', 'CP', 'NP', 'OT'].includes(
      comp.tipoDoc,
    );
    const yaAnulado = comp.estadoEnvioSunat === 'ANULADO';
    if (
      !isInformal &&
      ['EMITIDO', 'ANULADO', 'PENDIENTE_CONCILIACION'].includes(
        comp.estadoEnvioSunat as string,
      )
    ) {
      throw new BadRequestException(
        `No se puede eliminar un comprobante con estado ${comp.estadoEnvioSunat}`,
      );
    }

    // Un comprobante formal PENDIENTE que ya llegó al PSE (tiene documentoId)
    // puede estar aceptado en SUNAT aunque la app aún no tenga el CDR; borrarlo
    // deja un comprobante "fantasma" registrado en SUNAT y rompe el correlativo.
    if (
      !isInformal &&
      comp.documentoId &&
      comp.estadoEnvioSunat === 'PENDIENTE'
    ) {
      throw new BadRequestException(
        'Este comprobante ya fue enviado a SUNAT y podría estar aceptado; borrarlo ahora ' +
          'dejaría un documento registrado en SUNAT y sin rastro aquí. ' +
          'Usa primero "Verificar en SUNAT" en este mismo menú: consulta el estado real y, ' +
          'si SUNAT no lo tiene, lo deja como envío fallido y recién ahí se puede eliminar.',
      );
    }

    // 0) Si es una nota de crédito de anulación, devolver a la vida el documento
    //    que anuló. Se marcó ANULADO al crear la nota, sin esperar a SUNAT; si
    //    la nota se descarta, esa anulación nunca llegó a existir y dejar la
    //    boleta anulada crearía una discrepancia silenciosa con SUNAT que ya
    //    nada señalaría (el aviso depende de que la nota exista).
    const afectadoRevivido =
      await this.revertirAnulacionPorNotaDescartada(comp);

    // 0b) Deshacer la devolución de stock que hizo la nota de crédito.
    //     Al crearla se registró un INGRESO por cada ítem (la mercadería
    //     "volvió"); si la nota se descarta, esa devolución nunca ocurrió.
    //     Borrar los movimientos —lo que hace el paso 2— NO revierte el stock:
    //     `registrarMovimiento` ya escribió el saldo en ProductoStock. Sin esto
    //     el inventario queda inflado y, al reemitir la nota corregida, el stock
    //     se devolvería dos veces.
    await this.deshacerDevolucionDeStockDeNota(comp);

    // 1) Revertir stock primero (antes de borrar los detalles).
    //    Si el comprobante ya estaba ANULADO, el stock ya se revirtió al anular
    //    — no revertir de nuevo para no duplicar el inventario.
    if (comp.detalles?.length && !yaAnulado) {
      try {
        await this.revertirStock(comp.detalles, {
          empresaId: comp.empresaId,
          comprobanteId: comp.id,
          concepto: 'Eliminación de comprobante pendiente/fallido',
        });
      } catch (stockErr: any) {
        // No bloquear el borrado si el stock falla — registrar y continuar
        console.warn(
          `[descartarComprobante] No se pudo revertir stock para ${id}: ${stockErr.message}`,
        );
      }
    }

    // 2) Borrar en orden respetando FKs (hijos antes que padres).
    //    Usa transacción interactiva para poder capturar el paso exacto que falla.
    await this.prisma.$transaction(async (tx) => {
      // 2a. Hijos de movimientoKardex (pueden no tener CASCADE activo en la BD)
      const movimientos = await tx.movimientoKardex.findMany({
        where: { comprobanteId: id },
        select: { id: true },
      });
      if (movimientos.length) {
        const movIds = movimientos.map((m) => m.id);
        await tx.movimientoKardexLote.deleteMany({
          where: { movimientoId: { in: movIds } },
        });
        await tx.movimientoKardex.deleteMany({ where: { id: { in: movIds } } });
      }

      // 2b. Resto de hijos directos del comprobante
      await tx.detalleComprobante.deleteMany({ where: { comprobanteId: id } });
      await tx.leyenda.deleteMany({ where: { comprobanteId: id } });

      // 2c. Eliminar el comprobante (Pago/WhatsAppEnvio/EnvioDespacho tienen CASCADE en DB)
      await tx.comprobante.delete({ where: { id } });
    });

    // Preventas: el pedido borrado suelta lo apartado (sus líneas ya no
    // existen, por eso se pasan sus productos) y la venta borrada devuelve su
    // pedido a la cola. No lanza.
    await this.preventas?.trasCambioDePedidos(
      comp.empresaId,
      [comp.comprobanteOrigenId],
      this.paresPreventaDe(comp),
    );

    return {
      message: afectadoRevivido
        ? `Comprobante eliminado y stock revertido. ${afectadoRevivido} vuelve a estar vigente y quedó como PENDIENTE DE PAGO: sus pagos se borraron al emitir la nota y hay que volver a registrarlos.`
        : 'Comprobante eliminado y stock revertido',
      eliminado: true,
      afectadoRevivido: afectadoRevivido ?? null,
    };
  }

  /**
   * Compensa con SALIDAs los INGRESOs de stock que registró una nota de crédito,
   * cuando esa nota se descarta.
   *
   * Aplica a cualquier motivo que haya movido inventario (01 anulación, 06
   * devolución total, 07 devolución por ítem). Los movimientos originales se
   * borran junto con el comprobante, pero el saldo que dejaron en ProductoStock
   * no se deshace solo: hay que moverlo en sentido contrario antes.
   *
   * Limitación conocida: la compensación es a nivel de producto y sede. Si el
   * ingreso original se imputó a lotes concretos, el saldo por lote puede
   * requerir un ajuste manual.
   */
  private async deshacerDevolucionDeStockDeNota(nota: any): Promise<void> {
    try {
      if (nota?.tipoDoc !== '07') return;
      const ingresos = await this.prisma.movimientoKardex.findMany({
        where: {
          comprobanteId: nota.id,
          empresaId: nota.empresaId,
          tipoMovimiento: 'INGRESO',
        },
        select: {
          productoId: true,
          cantidad: true,
          sedeId: true,
          costoUnitario: true,
        },
      });
      if (ingresos.length === 0) return;

      for (const mov of ingresos) {
        if (mov.sedeId == null) continue;
        const cantidad = Number(mov.cantidad);
        if (!(cantidad > 0)) continue;
        await this.kardexService.registrarMovimiento({
          productoId: mov.productoId,
          empresaId: nota.empresaId,
          tipoMovimiento: 'SALIDA',
          concepto: `Descarte de nota de crédito ${nota.serie}-${nota.correlativo}: se deshace la devolución de stock`,
          cantidad,
          comprobanteId: nota.id,
          costoUnitario: Number(mov.costoUnitario) || undefined,
          sedeId: mov.sedeId,
        });
      }
      this.logger.log(
        `[descartarComprobante] Deshecha la devolución de stock de ${nota.serie}-${nota.correlativo} (${ingresos.length} ítems)`,
      );
    } catch (err: any) {
      // No bloquear el descarte, pero dejar rastro: el inventario queda inflado
      // y hay que corregirlo a mano.
      this.logger.error(
        `[deshacerDevolucionDeStockDeNota] nota ${nota?.id}: ${err?.message}. Revisa el stock manualmente.`,
      );
    }
  }

  /**
   * Devuelve a EMITIDO el documento que una nota de crédito de anulación
   * (motivo 01/06) había marcado ANULADO, cuando esa nota se descarta.
   *
   * La anulación se escribe en el momento de crear la nota, sin esperar el CDR,
   * para que la venta salga de caja y reportes de inmediato. Si la nota termina
   * descartada, esa anulación nunca existió ante SUNAT y el documento sigue
   * vigente: dejarlo ANULADO deja los libros y SUNAT diciendo cosas distintas.
   *
   * Devuelve "SERIE-CORRELATIVO" del documento revivido, o null si no aplica.
   */
  private async revertirAnulacionPorNotaDescartada(
    nota: any,
  ): Promise<string | null> {
    try {
      if (nota?.tipoDoc !== '07' || !nota?.numDocAfectado || !nota?.motivoId) {
        return null;
      }
      const motivo = await this.prisma.motivoNota.findUnique({
        where: { id: nota.motivoId },
        select: { codigo: true },
      });
      // Solo 01 y 06 anulan el documento; el resto (descuentos, correcciones,
      // devoluciones parciales) nunca lo tocó, así que no hay nada que revertir.
      if (!motivo || !['01', '06'].includes(motivo.codigo)) return null;

      const [serie, corr] = String(nota.numDocAfectado).split('-');
      if (!serie || !corr) return null;
      const correlativo = Number(corr);
      if (Number.isNaN(correlativo)) return null;

      const afectado = await this.prisma.comprobante.findFirst({
        where: {
          empresaId: nota.empresaId,
          tipoDoc: { in: ['01', '03'] },
          serie,
          correlativo,
          estadoEnvioSunat: EstadoSunat.ANULADO,
        },
        select: { id: true, serie: true, correlativo: true, mtoImpVenta: true },
      });
      if (!afectado) return null;

      await this.prisma.comprobante.update({
        where: { id: afectado.id },
        data: {
          estadoEnvioSunat: EstadoSunat.EMITIDO,
          // Los pagos se borraron al crear la nota y no se pueden reconstruir.
          // Vuelve como pendiente de cobro —visible en cuentas por cobrar— en
          // vez de quedar en cero, que lo escondería de quien debe conciliarlo.
          estadoPago: 'PENDIENTE_PAGO' as any,
          saldo: afectado.mtoImpVenta,
        },
      });

      // La comisión del vendedor nunca se revirtió (eso solo ocurre cuando la
      // nota es ACEPTADA), pero se reintenta por si el documento quedó sin ella.
      // Es idempotente: no duplica si ya existe.
      const conDetalles = await this.prisma.comprobante.findUnique({
        where: { id: afectado.id },
        include: { detalles: true },
      });
      if (conDetalles) {
        await this.enviarSunatService.registrarComisionesAlAceptar(conDetalles);
      }

      this.logger.log(
        `[descartarComprobante] ${afectado.serie}-${afectado.correlativo} vuelve a EMITIDO: su nota de anulación fue descartada`,
      );
      return `${afectado.serie}-${String(afectado.correlativo).padStart(8, '0')}`;
    } catch (err: any) {
      this.logger.error(
        `[revertirAnulacionPorNotaDescartada] ${err?.message}`,
      );
      return null;
    }
  }

  async crearNotaCredito(
    input: any,
    empresaId: number,
    usuarioId?: number,
    sedeId?: number,
  ) {
    const {
      fechaEmision,
      formaPagoTipo,
      formaPagoMoneda,
      tipoMoneda,
      medioPago,
      clienteId,
      leyenda,
      detalles,
      observaciones,
      clienteName,
      tipDocAfectado,
      numDocAfectado,
      tipoOperacionId,
      motivoId,
      montoDescuentoGlobal,
      cuotas,
    } = input;

    // 1) Validaciones iniciales
    if (!motivoId) {
      throw new BadRequestException(
        'Debe proporcionar motivo de Nota de Crédito',
      );
    }

    // 2) Cargar motivo y validar tipo
    const motivoNota = await this.prisma.motivoNota.findUnique({
      where: { id: motivoId },
    });
    if (!motivoNota) {
      throw new BadRequestException('Motivo no encontrado');
    }
    if (motivoNota.tipo !== 'CREDITO') {
      throw new BadRequestException(
        'El motivo no corresponde a Nota de Crédito',
      );
    }

    // 3) Resolver cliente
    let finalClienteId: number | null = clienteId ?? null;
    if (clienteName === 'CLIENTES VARIOS') {
      const clienteVarios = await this.prisma.cliente.findFirst({
        where: {
          nombre: 'CLIENTES VARIOS',
          empresaId,
          estado: 'ACTIVO' as any,
        },
        select: { id: true },
      });
      if (!clienteVarios) {
        throw new BadRequestException(
          "No existe el cliente 'CLIENTES VARIOS' ACTIVO para esta empresa",
        );
      }
      finalClienteId = clienteVarios.id;
    } else if (!finalClienteId) {
      throw new BadRequestException('clienteId es requerido');
    }
    await exigirDeLaEmpresa(
      this.prisma,
      'cliente',
      [finalClienteId],
      empresaId,
      'El cliente no existe o no pertenece a la empresa',
    );

    // 4) Cargar comprobante afectado (factura o boleta)
    if (!tipDocAfectado || !numDocAfectado) {
      throw new BadRequestException('Debe indicar documento afectado');
    }

    const [serieAF, corrAF] = numDocAfectado.split('-');

    // Autocorrección: Detectar tipo real basado en la serie
    let tipoDocReal = tipDocAfectado;
    if (serieAF.startsWith('B')) {
      tipoDocReal = '03'; // Es Boleta
    } else if (serieAF.startsWith('F')) {
      tipoDocReal = '01'; // Es Factura
    }

    const afectado = await this.prisma.comprobante.findFirst({
      where: {
        empresaId,
        tipoDoc: tipoDocReal,
        serie: serieAF,
        correlativo: Number(corrAF),
      },
      include: { detalles: true },
    });

    // Variable final para guardar en BD
    const tipDocAfectadoFinal = afectado ? tipoDocReal : tipDocAfectado;

    if (!afectado) {
      throw new BadRequestException('Documento afectado no encontrado');
    }

    // 4.1) Guarda: no permitir NC sobre un comprobante ya ANULADO (evita
    // revertir el stock más de una vez y dejar el inventario inflado).
    if (afectado.estadoEnvioSunat === EstadoSunat.ANULADO) {
      throw new BadRequestException(
        'El comprobante afectado ya fue anulado / ya tiene una nota de crédito',
      );
    }

    // 4.2) Lo que SUNAT no revisa: estado del comprobante, mismo cliente,
    // cantidades y monto contra lo que ya se acreditó (reglas-nota.ts).
    const previas = await this.prisma.comprobante.findMany({
      where: {
        empresaId,
        tipoDoc: '07',
        numDocAfectado: { in: this.variantesNumDoc(serieAF, corrAF) },
        estadoEnvioSunat: { in: ESTADOS_NOTA_VIGENTE },
      },
      select: {
        mtoImpVenta: true,
        motivo: { select: { codigo: true } },
        detalles: { select: { productoId: true, cantidad: true } },
      },
    });
    const cuotasNota13 =
      motivoNota.codigo === '13'
        ? (Array.isArray(cuotas) ? cuotas : []).map((c: any) => ({
            monto: this.round2(Number(c?.monto) || 0),
            fechaVencimiento: String(c?.fechaVencimiento || '').substring(0, 10),
          }))
        : undefined;
    const problemas = problemasNotaCredito({
      motivoCodigo: motivoNota.codigo,
      afectado: {
        estadoEnvioSunat: String(afectado.estadoEnvioSunat),
        clienteId: afectado.clienteId,
        mtoImpVenta: Number(afectado.mtoImpVenta),
        tipoDoc: afectado.tipoDoc,
        formaPagoTipo: afectado.formaPagoTipo,
        detalles: afectado.detalles.map((d) => ({
          productoId: d.productoId,
          cantidad: Number(d.cantidad),
          mtoPrecioUnitario: Number(d.mtoPrecioUnitario),
          tipAfeIgv: Number(d.tipAfeIgv),
        })),
      },
      clienteId: finalClienteId,
      detalles: Array.isArray(detalles) ? detalles : [],
      montoDescuentoGlobal,
      cuotas: cuotasNota13,
      fechaEmision: String(fechaEmision || '').substring(0, 10),
      previas: previas.map((n) => ({
        motivoCodigo: n.motivo?.codigo ?? '',
        total: Number(n.mtoImpVenta),
        detalles: n.detalles.map((d) => ({ productoId: d.productoId, cantidad: Number(d.cantidad) })),
      })),
    });
    if (problemas.length) {
      throw new BadRequestException(`No se emitió la nota de crédito: ${problemas.join(' ')}`);
    }

    // 5) Variables de totales originales
    let mtoOperGravadas = afectado.mtoOperGravadas;
    let totalIGV = afectado.mtoIGV;

    // 6) Array definitivo de líneas
    const detalleFinal: any[] = [];

    // --- Motivo 01 y 06 = Anulación total o Devolución total
    if (['01', '06'].includes(motivoNota.codigo)) {
      for (const orig of afectado.detalles) {
        detalleFinal.push({
          productoId: orig.productoId,
          unidad: orig.unidad,
          descripcion: orig.descripcion,
          cantidad: orig.cantidad,
          mtoValorUnitario: this.round2(orig.mtoValorUnitario),
          mtoValorVenta: this.round2(orig.mtoValorVenta),
          mtoBaseIgv: this.round2(orig.mtoBaseIgv),
          porcentajeIgv: this.round2(orig.porcentajeIgv),
          igv: this.round2(orig.igv),
          tipAfeIgv: orig.tipAfeIgv,
          totalImpuestos: this.round2(orig.totalImpuestos),
          mtoPrecioUnitario: orig.mtoPrecioUnitario,
        });
      }
    }

    // --- Motivo 02 = Corrección por error en el RUC
    if (motivoNota.codigo === '02') {
      for (const orig of afectado.detalles) {
        detalleFinal.push({
          productoId: orig.productoId,
          unidad: orig.unidad,
          descripcion: orig.descripcion,
          cantidad: orig.cantidad,
          mtoValorUnitario: this.round2(orig.mtoValorUnitario),
          mtoValorVenta: this.round2(orig.mtoValorVenta),
          mtoBaseIgv: this.round2(orig.mtoBaseIgv),
          porcentajeIgv: this.round2(orig.porcentajeIgv),
          igv: this.round2(orig.igv),
          tipAfeIgv: orig.tipAfeIgv,
          totalImpuestos: this.round2(orig.totalImpuestos),
          mtoPrecioUnitario: orig.mtoPrecioUnitario,
        });
      }
    }

    // --- Motivo 03 = Corrección por error en descripción
    if (motivoNota.codigo === '03') {
      if (!Array.isArray(detalles) || detalles.length === 0) {
        throw new BadRequestException(
          'Debe indicar los detalles para corrección por descripción',
        );
      }
      for (const item of detalles) {
        if (!item.descripcion) {
          throw new BadRequestException(
            `Debe indicar la nueva descripción para el producto ${item.productoId}`,
          );
        }
        const orig = afectado.detalles.find(
          (d) => d.productoId === item.productoId,
        );
        if (!orig) {
          throw new BadRequestException(
            `El producto ${item.productoId} no existe en la factura original`,
          );
        }
        detalleFinal.push({
          productoId: orig.productoId,
          unidad: orig.unidad,
          descripcion: item.descripcion || orig.descripcion,
          cantidad: orig.cantidad,
          mtoValorUnitario: this.round2(orig.mtoValorUnitario),
          mtoValorVenta: this.round2(orig.mtoValorVenta),
          mtoBaseIgv: this.round2(orig.mtoBaseIgv),
          porcentajeIgv: this.round2(orig.porcentajeIgv),
          igv: this.round2(orig.igv),
          tipAfeIgv: orig.tipAfeIgv,
          totalImpuestos: this.round2(orig.totalImpuestos),
          mtoPrecioUnitario: orig.mtoPrecioUnitario,
        });
      }
      // La cabecera sale de las líneas corregidas, no de toda la factura:
      // con los totales del comprobante SUNAT rechazaba con 3277 (FCA1-11).
      mtoOperGravadas = this.round2(
        detalleFinal
          .filter((d) => Number(d.tipAfeIgv) === 10)
          .reduce((sum, d) => sum + Number(d.mtoBaseIgv), 0),
      );
      totalIGV = this.round2(detalleFinal.reduce((sum, d) => sum + Number(d.igv), 0));
    }

    // --- Motivo 04 = Descuento global / 10 = Otros conceptos (un monto suelto)
    if (['04', '10'].includes(motivoNota.codigo)) {
      // Un documento sin líneas gravadas (Ley de Amazonía, exonerado,
      // inafecto) se descuenta sin IGV y con su propia afectación: antes la
      // nota salía gravada al 18% sobre una venta que nunca tuvo IGV.
      const afeSinIgv = afectado.detalles.some((d) => Number(d.tipAfeIgv) === 10)
        ? null
        : (afectado.detalles.map((d) => Number(d.tipAfeIgv)).find((a) => [20, 30, 40].includes(a)) ?? null);
      const topeDescuento = afeSinIgv
        ? Number(afectado.mtoImpVenta)
        : mtoOperGravadas + totalIGV;
      const totalDesc = Math.min(montoDescuentoGlobal ?? 0, topeDescuento);
      if (totalDesc <= 0) {
        throw new BadRequestException('Debe indicar monto de descuento');
      }

      const igvPct = afeSinIgv ? 0 : 0.18;
      const baseFinal = parseFloat((totalDesc / (1 + igvPct)).toFixed(2));
      const igvFinal = parseFloat((totalDesc - baseFinal).toFixed(2));
      const totalInc = parseFloat((baseFinal + igvFinal).toFixed(2));

      // Cargar producto placeholder
      const placeholder = await this.prisma.producto.findFirst({
        where: { empresaId, codigo: 'DGD' },
      });
      if (!placeholder) {
        throw new BadRequestException('Producto placeholder DGD no encontrado');
      }

      detalleFinal.push({
        productoId: placeholder.id,
        unidad: 'NIU',
        descripcion:
          motivoNota.codigo === '10'
            ? String(detalles?.[0]?.descripcion || '').trim() || 'Otros conceptos'
            : placeholder.descripcion,
        cantidad: 1,
        mtoValorUnitario: baseFinal,
        mtoBaseIgv: baseFinal,
        porcentajeIgv: igvPct * 100,
        igv: igvFinal,
        tipAfeIgv: afeSinIgv ?? 10,
        totalImpuestos: igvFinal,
        mtoPrecioUnitario: totalInc,
        mtoValorVenta: baseFinal,
      });

      mtoOperGravadas = afeSinIgv ? 0 : baseFinal;
      totalIGV = igvFinal;
    }

    // --- Motivo 05 = Descuento por ítem, 09 = Disminución en el valor y
    // 11 = Ajustes de exportación: un monto por unidad sobre ítems vendidos.
    if (['05', '09', '11'].includes(motivoNota.codigo)) {
      if (!Array.isArray(detalles) || detalles.length === 0) {
        throw new BadRequestException(
          `Debe indicar al menos un ítem para "${motivoNota.descripcion}"`,
        );
      }

      mtoOperGravadas = 0;
      totalIGV = 0;

      for (const item of detalles) {
        const orig = afectado.detalles.find(
          (d) => d.productoId === item.productoId,
        );
        if (!orig) {
          throw new BadRequestException(
            `El producto ${item.productoId} no existe en la factura original`,
          );
        }

        const qty = item.cantidad;
        const newInclUnit = this.round2(item.nuevoValorUnitario);
        // Una línea exonerada/inafecta guarda porcentajeIgv 0: con `|| 18`
        // el descuento le inventaba IGV y la sumaba a gravadas.
        const lineaGravada = Number(orig.tipAfeIgv) === 10;
        const igvPct = lineaGravada ? Number(orig.porcentajeIgv) || 18 : 0;
        // Redondear a 2 decimales antes de acumular: sin esto la base sale con >2 decimales
        // (ej. 84.74576...) y SUNAT rechaza el TaxableAmount (Tributo 1000 error 2999).
        const valorUnitario = this.round2(newInclUnit / (1 + igvPct / 100));
        const mtoValorVenta = this.round2(valorUnitario * qty);
        const igvMonto = this.round2(newInclUnit * qty - mtoValorVenta);

        if (lineaGravada) mtoOperGravadas = this.round2(mtoOperGravadas + mtoValorVenta);
        totalIGV = this.round2(totalIGV + igvMonto);

        detalleFinal.push({
          productoId: orig.productoId,
          unidad: orig.unidad,
          descripcion: orig.descripcion,
          cantidad: qty,
          mtoValorUnitario: this.round2(valorUnitario),
          mtoBaseIgv: this.round2(mtoValorVenta),
          porcentajeIgv: igvPct,
          igv: this.round2(igvMonto),
          tipAfeIgv: orig.tipAfeIgv,
          totalImpuestos: this.round2(igvMonto),
          mtoPrecioUnitario: newInclUnit,
          mtoValorVenta: this.round2(mtoValorVenta),
        });
      }
    }

    // --- Motivo 07 = Devolución por ítem / 08 = Bonificación: unidades al
    // precio de venta. La bonificación no devuelve mercadería al stock.
    if (['07', '08'].includes(motivoNota.codigo)) {
      if (!Array.isArray(detalles) || detalles.length === 0) {
        throw new BadRequestException(
          `Debe indicar al menos un ítem para "${motivoNota.descripcion}"`,
        );
      }

      for (const item of detalles) {
        const orig = afectado.detalles.find(
          (d) => d.productoId === item.productoId,
        );
        if (!orig) {
          throw new BadRequestException(
            `El producto ${item.productoId} no existe en la factura original`,
          );
        }
        const qty = item.cantidad;
        const baseUnit = this.round2(orig.mtoValorUnitario);
        const inclUnit = this.round2(orig.mtoPrecioUnitario);

        const baseTotal = this.round2(baseUnit * qty);
        const igvTotal = this.round2(inclUnit * qty - baseTotal);

        detalleFinal.push({
          productoId: orig.productoId,
          unidad: orig.unidad,
          descripcion: orig.descripcion,
          cantidad: qty,
          mtoValorUnitario: baseUnit,
          mtoValorVenta: baseTotal,
          mtoBaseIgv: baseTotal,
          porcentajeIgv: orig.porcentajeIgv,
          igv: igvTotal,
          tipAfeIgv: orig.tipAfeIgv,
          totalImpuestos: igvTotal,
          mtoPrecioUnitario: inclUnit,
        });
      }

      // Recalcular totales de cabecera. Gravadas = solo las líneas gravadas:
      // las exoneradas/inafectas se suman aparte más abajo y contarlas acá
      // las duplicaba y las declaraba gravadas.
      const totalBase = detalleFinal
        .filter((d) => Number(d.tipAfeIgv) === 10)
        .map((d) => d.mtoBaseIgv)
        .reduce((sum, x) => sum + x, 0);
      const totalIgv = detalleFinal
        .map((d) => d.igv)
        .reduce((sum, x) => sum + x, 0);

      mtoOperGravadas = this.round2(totalBase);
      totalIGV = this.round2(totalIgv);
    }

    // --- Motivo 13 = Corrección del monto pendiente y/o de las fechas de pago
    // de una factura a crédito. SUNAT la pide en 0 (3315) con el cronograma
    // nuevo en cac:PaymentTerms; la línea va en 0 y solo identifica el ajuste.
    if (motivoNota.codigo === '13') {
      const orig = afectado.detalles[0];
      detalleFinal.push({
        productoId: orig?.productoId ?? null,
        unidad: orig?.unidad || 'NIU',
        descripcion: 'Corrección del monto pendiente y/o fechas de pago',
        cantidad: 1,
        mtoValorUnitario: 0,
        mtoValorVenta: 0,
        mtoBaseIgv: 0,
        porcentajeIgv: Number(orig?.porcentajeIgv ?? 18),
        igv: 0,
        tipAfeIgv: orig?.tipAfeIgv ?? 10,
        totalImpuestos: 0,
        mtoPrecioUnitario: 0,
      });
      mtoOperGravadas = 0;
      totalIGV = 0;
    }

    // Un motivo sin rama (p. ej. 12, IVAP, que no se maneja) no arma líneas:
    // sin esta guarda la nota se creaba sin detalle, consumía el correlativo y
    // SUNAT la rechazaba después.
    if (detalleFinal.length === 0) {
      throw new BadRequestException(
        `El motivo ${motivoNota.codigo} - ${motivoNota.descripcion} no generó líneas para la nota de crédito. No se emitió nada.`,
      );
    }

    // 7) Totales por balde de operación, recalculados desde las líneas de la nota.
    //
    // Antes la cabecera arrancaba de los totales del comprobante afectado y solo se
    // persistían `mtoOperGravadas` y `mtoIGV`. Una nota sobre una factura con líneas
    // exoneradas, inafectas o de exportación quedaba con esos importes en cero: el
    // XML salía con la cabecera en 0 y las líneas con monto, y SUNAT no puede cuadrar
    // el documento. Las líneas son la única fuente fiable de los baldes.
    let baseGravada = 0;
    let baseExonerada = 0;
    let baseInafecta = 0;
    let baseExportacion = 0;
    let igvDeLineas = 0;
    for (const d of detalleFinal) {
      const afe = Number(d.tipAfeIgv ?? 10);
      const base = Number(d.mtoBaseIgv ?? d.mtoValorVenta ?? 0);
      // Gratuitas: quedan fuera del importe a pagar (no suman a ningún balde oneroso).
      if (this.esGratuito(afe)) continue;
      if (afe === 20) baseExonerada += base;
      else if (afe === 30) baseInafecta += base;
      else if (afe === 40) baseExportacion += base;
      else {
        baseGravada += base;
        igvDeLineas += Number(d.igv || 0);
      }
    }
    mtoOperGravadas = this.round2(baseGravada);
    totalIGV = this.round2(igvDeLineas);
    const mtoOperExoneradas = this.round2(baseExonerada);
    const mtoOperInafectas = this.round2(baseInafecta);
    const mtoOperExportacion = this.round2(baseExportacion);
    const valorVenta = this.round2(
      mtoOperGravadas +
        mtoOperExoneradas +
        mtoOperInafectas +
        mtoOperExportacion,
    );
    const subTotal = this.round2(valorVenta + totalIGV);
    const mtoImpVenta = subTotal;

    // 8) Validar tipoOperacion si se envía
    let tipoOperacionIdFinal: number | null = null;
    if (tipoOperacionId != null) {
      const to = await this.prisma.tipoOperacion.findUnique({
        where: { id: tipoOperacionId },
      });
      if (!to) {
        tipoOperacionIdFinal = null;
      } else {
        tipoOperacionIdFinal = tipoOperacionId;
      }
    }

    // 9) Serie y correlativo
    //
    // Va `tipDocAfectadoFinal`, el tipo YA corregido a partir de la serie del
    // documento afectado — no el que mandó el formulario. Si el emisor elegía
    // mal el tipo (p. ej. "Factura" sobre la boleta BOA1-16), la autocorrección
    // arreglaba lo que se guarda en BD y el DocumentTypeCode del XML, pero la
    // serie se seguía calculando con el valor equivocado: salía FCA1 (serie de
    // nota sobre factura) con DocumentTypeCode 03 (boleta). SUNAT ve esa
    // contradicción y rechaza con el error 2116 ("el tipo de documento
    // modificado debe ser factura electrónica o ticket"), y la nota nunca anula
    // nada. La serie y el tipo tienen que salir de la misma fuente.
    const { serie, correlativo } = await this.obtenerSerieYCorrelativo(
      '07',
      tipDocAfectadoFinal,
      empresaId,
    );

    // Red de seguridad: una nota sobre boleta va en serie B*, y sobre factura en
    // F*. Si alguna vez vuelven a divergir, es preferible fallar acá —antes de
    // consumir un correlativo y de marcar el documento como anulado— que emitir
    // algo que SUNAT va a rechazar y dejar la anulación a medio camino.
    const prefijoSerieEsperado = tipDocAfectadoFinal === '03' ? 'B' : 'F';
    if (!serie.startsWith(prefijoSerieEsperado)) {
      throw new BadRequestException(
        `Inconsistencia al numerar la nota de crédito: el documento afectado ${numDocAfectado} ` +
          `es de tipo ${tipDocAfectadoFinal}, que corresponde a una serie ${prefijoSerieEsperado}*, ` +
          `pero se asignó la serie ${serie}. No se emitió nada.`,
      );
    }

    const fecha = new Date(fechaEmision);

    // 10) Crear Nota de Crédito
    const nota = await this.prisma.comprobante.create({
      data: {
        tipoOperacionId: tipoOperacionIdFinal ?? undefined,
        tipoDoc: '07',
        serie,
        correlativo,
        fechaEmision: fecha,
        formaPagoTipo,
        formaPagoMoneda,
        tipoMoneda,
        observaciones: observaciones ?? null,
        clienteId: finalClienteId,
        empresaId,
        sedeId,
        usuarioId: usuarioId ?? undefined,
        mtoOperGravadas,
        mtoOperExoneradas,
        mtoOperInafectas,
        mtoOperExportacion,
        mtoIGV: totalIGV,
        medioPago,
        valorVenta,
        mtoDescuentoGlobal:
          motivoNota.codigo === '04' ? montoDescuentoGlobal : undefined,
        // Motivo 13: el cronograma nuevo viaja en la nota (PaymentTerms).
        ...(motivoNota.codigo === '13'
          ? { formaPagoTipo: 'Credito', cuotas: cuotasNota13 }
          : {}),
        totalImpuestos: totalIGV,
        subTotal,
        mtoImpVenta,
        estadoEnvioSunat: EstadoSunat.PENDIENTE,
        detalles: {
          create: detalleFinal,
        },
        leyendas: {
          create: await this.construirLeyendas(empresaId, '07', leyenda),
        },
        tipDocAfectado: tipDocAfectadoFinal,
        numDocAfectado,
        motivoId,
      },
    });

    // 11) Ajuste de stock: únicamente para motivos 01, 06 y 07 (anulaciones y devoluciones)
    if (['01', '06', '07'].includes(motivoNota.codigo)) {
      await this.revertirStock(detalleFinal, {
        empresaId,
        comprobanteId: nota.id,
        // Las SALIDAs a revertir pertenecen al comprobante afectado, no a la NC
        origenComprobanteId: afectado.id,
        concepto: `Nota de Crédito ${motivoNota.descripcion} ${nota.serie}-${nota.correlativo}`,
      });
    }

    // 12) Actualizar estado del comprobante afectado según motivo
    if (['01', '06'].includes(motivoNota.codigo)) {
      // Eliminar pagos del comprobante original — la NC lo anula totalmente
      await this.prisma.pago.deleteMany({
        where: { comprobanteId: afectado.id },
      });

      await this.prisma.comprobante.update({
        where: { id: afectado.id },
        data: {
          estadoEnvioSunat: EstadoSunat.ANULADO,
          estadoPago: 'ANULADO' as any,
          saldo: 0,
        },
      });
      // Preventas: la venta anulada devuelve su pedido a la cola. No lanza.
      await this.preventas?.trasCambioDePedidos(empresaId, [
        (afectado as any).comprobanteOrigenId,
      ]);
    }

    return nota;
  }

  /**
   * Canal de venta de un comprobante ya emitido. Es un dato de control
   * interno: no va a SUNAT ni toca montos, así que se puede cambiar siempre.
   */
  async cambiarCanalVenta(id: number, empresaId: number, canal: unknown) {
    const vacio = canal == null || String(canal).trim() === '';
    const canalVenta = normalizarCanalVenta(canal);
    if (!vacio && !canalVenta) {
      throw new BadRequestException('Canal de venta no válido');
    }
    const comp = await this.prisma.comprobante.findFirst({
      where: { id, empresaId },
      select: { id: true, comprobanteOrigenId: true },
    });
    if (!comp) throw new NotFoundException('Comprobante no encontrado');
    // Es la misma venta: la nota y la boleta/factura que salió de ella llevan
    // el mismo canal. El Dashboard cuenta el formal (la nota convertida no),
    // así que marcar solo la nota no se vería.
    const raiz = comp.comprobanteOrigenId ?? comp.id;
    const r = await this.prisma.comprobante.updateMany({
      where: { empresaId, OR: [{ id: raiz }, { comprobanteOrigenId: raiz }] },
      data: { canalVenta },
    });
    return { id, canalVenta, actualizados: r.count };
  }

  /**
   * Valida la Orden de Trabajo de origen de una conversión y mide lo que ya
   * dejó hecho: stock descontado, plata cobrada y comisión generada.
   *
   * Vive aparte de `crearInformal` para poder probarse de verdad. Las reglas
   * que se quedaron embebidas en ese método solo se pudieron probar
   * reimplementándolas en el test, que es como no probarlas.
   *
   * Lo que NO puede pasar al convertir: cobrar dos veces el adelanto que la OT
   * ya metió a caja, y descontar dos veces el stock.
   *
   * Cuidado con el stock: una OT emitida desde el POS SÍ descuenta (pasa por
   * `crearInformal`, donde `afectaStock` es true para OT). La que no descuenta
   * es la del endpoint `crearOT`. Por eso el descuento se MIDE contra el kardex
   * en vez de deducirse del tipo de documento — asumirlo habría descontado dos
   * veces toda OT hecha desde el POS, que son todas las que existen hoy.
   */
  private async validarOrigenDeConversion(
    comprobanteOrigenId: number,
    empresaId: number,
    tipoDocDestino: string,
  ): Promise<{
    ok: true;
    origenYaDescontoStock: boolean;
    montoYaCobradoEnOrigen: number;
    origenYaGeneroComision: boolean;
    origen: {
      tipoDoc: string;
      usuarioId: number | null;
      vendedorCampoId: number | null;
      vendedorCampoNombre: string | null;
      canalVenta: string | null;
      usuario: { nombre: string | null } | null;
    };
  }> {
    const origen = await this.prisma.comprobante.findFirst({
      where: { id: Number(comprobanteOrigenId), empresaId },
      select: {
        id: true,
        tipoDoc: true,
        serie: true,
        correlativo: true,
        estadoPago: true,
        estadoEnvioSunat: true,
        mtoImpVenta: true,
        saldo: true,
        usuarioId: true,
        vendedorCampoId: true,
        vendedorCampoNombre: true,
        canalVenta: true,
        usuario: { select: { nombre: true } },
      },
    });
    if (!origen) {
      throw new BadRequestException(
        'El comprobante de origen no existe o no pertenece a esta empresa',
      );
    }
    // La Nota de pedido entra aquí desde PUNTO FERRETERO (27-11): el asesor
    // levanta el pedido sin tocar el inventario y administración lo convierte
    // en Nota de venta, que es donde el stock baja. Las reglas son las mismas
    // de la OT: no cobrar dos veces el adelanto ni descontar dos veces.
    if (!ORIGENES_DE_NOTA_DE_VENTA.includes(origen.tipoDoc)) {
      throw new BadRequestException(
        'Solo una Orden de Trabajo o una Nota de pedido puede convertirse en Nota de venta.',
      );
    }
    const nombreOrigen =
      origen.tipoDoc === 'NP' ? 'Una Nota de pedido' : 'Una Orden de Trabajo';
    if (tipoDocDestino !== 'NV') {
      throw new BadRequestException(
        `${nombreOrigen} solo puede convertirse así en Nota de venta.`,
      );
    }
    if (origen.estadoEnvioSunat === 'ANULADO') {
      throw new BadRequestException(
        `${origen.serie}-${origen.correlativo} está anulada y no puede convertirse.`,
      );
    }
    // Una orden con saldo SÍ se convierte: el saldo viaja a la nota.
    //
    // Esto estuvo al revés y bloqueaba un negocio entero. Se exigía cobrar
    // antes de convertir, razonando que el taller cobra al entregar. Pero
    // LINNA MODA cobra CONTRAENTREGA: la nota de venta tiene que existir
    // ANTES de la entrega, porque es con ella que se programa el envío. Con
    // la regla anterior ninguna de sus órdenes podía convertirse nunca, y en
    // el panel la opción ni siquiera aparecía.
    //
    // No hace falta elegir entre los dos negocios. Una nota con saldo es una
    // venta a crédito, que es lo que el sistema ya sabe manejar: el saldo
    // nace en la nota, aparece en cuentas por cobrar y se cobra al entregar.
    // Lo que se cobró en la orden viaja en `montoYaCobradoEnOrigen` y
    // `estadoYSaldoInicial` lo descuenta, así que el adelanto no se cobra
    // dos veces ni infla la caja. Es el mismo camino que ya usa la
    // conversión de un informal a Factura/Boleta (caso OWENSOFT).
    // Ya convertida: una segunda nota duplicaría la venta en los reportes, en
    // el stock y en las comisiones.
    // Un derivado anulado ya no es la venta: el pedido se puede volver a
    // convertir (mismo criterio que `formalQueContieneNota`).
    const yaConvertido = await this.prisma.comprobante.findFirst({
      where: {
        comprobanteOrigenId: Number(comprobanteOrigenId),
        estadoEnvioSunat: { not: EstadoSunat.ANULADO },
      },
      select: { serie: true, correlativo: true },
    });
    if (yaConvertido) {
      throw new BadRequestException(
        `${origen.serie}-${origen.correlativo} ya fue convertida a ` +
          `${yaConvertido.serie}-${yaConvertido.correlativo}. ` +
          'Emitir otra nota duplicaría la venta.',
      );
    }
    // Facturado junto con otras notas: también es una venta ya emitida.
    if (origen.tipoDoc === 'NP') {
      const formal = await this.formalQueContieneNota(Number(comprobanteOrigenId));
      if (formal) {
        throw new BadRequestException(
          `${origen.serie}-${origen.correlativo} ya fue convertida a ` +
            `${formal.serie}-${formal.correlativo}. ` +
            'Emitir otra nota duplicaría la venta.',
        );
      }
    }

    // El pedido descuenta con la casilla del administrador o con una guía de
    // remisión, y la guía dada de baja devuelve: cuenta lo que SIGUE fuera, no
    // si alguna vez hubo una salida. La OT conserva su criterio de siempre.
    const origenYaDescontoStock =
      origen.tipoDoc === 'NP'
        ? (await this.stockFueraDeNota(Number(comprobanteOrigenId), empresaId)) > 0
        : (await this.prisma.movimientoKardex.count({
            where: {
              comprobanteId: Number(comprobanteOrigenId),
              tipoMovimiento: 'SALIDA',
            },
          })) > 0;

    const pagosOrigen = await this.prisma.pago.aggregate({
      where: { comprobanteId: Number(comprobanteOrigenId) },
      _sum: { monto: true },
    });
    // Una OT marcada COMPLETADO sin filas de Pago igual figura cobrada en caja
    // (los reportes la suman por mtoImpVenta), así que también cuenta. Se toma
    // el MAYOR de los dos, nunca la suma: serían el mismo cobro contado doble.
    const montoYaCobradoEnOrigen = Math.max(
      this.round2(Number(pagosOrigen._sum.monto || 0)),
      origen.estadoPago === 'COMPLETADO'
        ? this.round2(Number(origen.mtoImpVenta || 0))
        : 0,
    );

    // Si la OT ya generó comisión, la nota no vuelve a generarla: se pagaría
    // dos veces la misma venta. Hoy `crearOT` no genera, pero se consulta en
    // vez de asumirse.
    const origenYaGeneroComision =
      (await this.prisma.comisionVendedor.count({
        where: { comprobanteId: Number(comprobanteOrigenId) },
      })) > 0;

    return {
      ok: true,
      origenYaDescontoStock,
      montoYaCobradoEnOrigen,
      origenYaGeneroComision,
      origen,
    };
  }

  /**
   * Emite un informal. Si convierte otro documento (pedido u orden → nota de
   * venta) toma antes el candado de conversión: ver `candado-conversion.ts`.
   */
  async crearInformal(
    ...args: Parameters<ComprobanteService['crearInformalConCandadoTomado']>
  ): ReturnType<ComprobanteService['crearInformalConCandadoTomado']> {
    const [input, , , , opts] = args;
    const origenes = opts?.importado ? [] : idsDeOrigen(input?.comprobanteOrigenId);
    if (!opts?.importado) {
      // Antes de emitir: después ya habría un documento creado sin su pago.
      await exigirOperacionLibre(this.prisma, {
        empresaId: args[1],
        referencias: operacionesDelDetalle(input?.paymentDetails),
        comprobanteIds: origenes,
      });
    }
    const creado = await conCandadoDeConversion(this.prisma, origenes, () =>
      this.crearInformalConCandadoTomado(...args),
    );
    // Preventas: pedido nuevo con líneas en preventa, o pedido que se acaba de
    // convertir en venta. Ya está todo confirmado; esto no lanza.
    if (
      origenes.length > 0 ||
      (String(input?.tipoDoc).toUpperCase() === 'NP' &&
        (input?.detalles ?? []).some((d: any) => d?.esPreventa === true))
    ) {
      await this.preventas?.trasCambioDePedidos(args[1], [
        Number((creado as any)?.id ?? (creado as any)?.comprobante?.id),
        ...origenes,
      ]);
    }
    if (origenes.length > 0) {
      const sobra = await this.avisarExcedenteDeAdelanto(creado, origenes, args[1]);
      if (sobra > 0 && creado && typeof creado === 'object') {
        (creado as any).montoADevolver = sobra;
      }
    }
    return creado;
  }

  /**
   * Pedido con adelanto convertido en una venta de menor monto: avisa al
   * administrador cuánto sobra. Devuelve el sobrante (0 si no hay). Nunca
   * falla: la venta ya está emitida.
   */
  private async avisarExcedenteDeAdelanto(
    creado: any,
    origenes: number[],
    empresaId: number,
  ): Promise<number> {
    try {
      const id = Number(creado?.id ?? creado?.comprobante?.id);
      if (!(id > 0)) return 0;
      const [venta, pagos, origen] = await Promise.all([
        this.prisma.comprobante.findFirst({
          where: { id, empresaId },
          select: {
            serie: true,
            correlativo: true,
            mtoImpVenta: true,
            tipoMoneda: true,
            tipoDoc: true,
            cliente: { select: { nombre: true } },
          },
        }),
        this.prisma.pago.aggregate({
          where: { comprobanteId: { in: [...origenes, id] }, comprobante: { empresaId } },
          _sum: { monto: true },
        }),
        this.prisma.comprobante.findFirst({
          where: { id: origenes[0], empresaId },
          select: { serie: true, correlativo: true, tipoDoc: true },
        }),
      ]);
      // Solo el pedido que se vuelve venta: una cotización no trae cobros.
      if (!venta || !origen || venta.tipoDoc === 'COT') return 0;
      const cobrado = this.round2(Number(pagos._sum.monto || 0));
      const total = this.round2(Number(venta.mtoImpVenta || 0));
      const sobra = excedenteDeAdelanto(cobrado, total);
      if (!(sobra > 0)) return 0;
      const doc = (c: { serie: string; correlativo: number }) =>
        `${c.serie}-${String(c.correlativo).padStart(8, '0')}`;
      const aviso = avisoExcedenteDeAdelanto({
        venta: doc(venta),
        origen: doc(origen),
        cliente: venta.cliente?.nombre,
        cobrado,
        total,
        moneda: venta.tipoMoneda,
      });
      const notificaciones = this.moduleRef?.get(NotificacionesService, {
        strict: false,
      });
      await notificaciones?.notificarAdminsEmpresa({
        empresaId,
        tipo: 'WARNING',
        ...aviso,
        metaData: {
          tipo: 'ADELANTO_POR_DEVOLVER',
          comprobanteId: id,
          comprobanteOrigenId: origenes[0],
          monto: sobra,
        },
      });
      return sobra;
    } catch (e) {
      this.logger.warn(
        `No se pudo avisar el sobrante de adelanto: ${e instanceof Error ? e.message : String(e)}`,
      );
      return 0;
    }
  }

  /** No llamar directo: entra por `crearInformal`, que toma el candado. */
  async crearInformalConCandadoTomado(
    input: any,
    empresaId: number,
    usuarioId?: number,
    sedeId?: number,
    opts?: {
      // Modo IMPORTACIÓN de histórico: registra una Nota de venta (u otro
      // informal) YA existente sin generar correlativo nuevo. Preserva la
      // serie/correlativo originales vía `crearComprobanteImportado`.
      importado?: boolean;
      // Solo aplican en modo importado. Por defecto AMBOS FALSE (histórico):
      // no se toca inventario ni caja salvo que se activen explícitamente.
      afectarStock?: boolean;
      afectarCaja?: boolean;
      // Serie/correlativo del documento original (modo importado).
      serie?: string;
      correlativo?: string;
      // Sync offline (POST /sync/operaciones): la venta ya ocurrió en el
      // dispositivo en `realizadoEn`. Se respeta esa hora en comprobante, pagos
      // y kardex (para que caiga en el turno de caja correcto), el faltante de
      // stock no bloquea (solo avisa) y se guarda el uuid de origen.
      offline?: boolean;
      realizadoEn?: Date;
      origenSyncUuid?: string;
      // La nota sale del stock de una sede (la del pedido de la tienda), pero
      // la caja es del usuario que la emite: su turno puede estar en otra.
      // Presente (aunque sea undefined) = esa es la sede de la caja.
      sedeCajaId?: number;
    },
  ) {
    const importado = opts?.importado === true;
    const offline = opts?.offline === true;
    const realizadoEn = offline ? opts?.realizadoEn : undefined;
    const origenSyncUuid = offline ? opts?.origenSyncUuid : undefined;
    const avisosOffline: string[] = [];
    // En modo importado (histórico) los flags vienen APAGADOS por defecto.
    const afectarStockImport = opts?.afectarStock === true;
    const afectarCajaImport = opts?.afectarCaja === true;
    // ¿Se debe registrar el cobro en caja? Emisión normal: sí. Importado: solo
    // si se activó afectarCaja.
    const registrarEnCaja = !importado || afectarCajaImport;
    const {
      fechaEmision,
      formaPagoTipo,
      formaPagoMoneda,
      tipoMoneda,
      medioPago,
      clienteId,
      leyenda,
      detalles,
      observaciones,
      ordenCompraCliente,
      clienteName,
      tipoDoc,
      tipoOperacionId,
      adelanto,
      fechaRecojo,
      vuelto,
      fechaVencimientoCredito,
      cuotas,
      paymentDetails,
      splitPayments,
      montoDescuentoGlobal,
      tipoDetraccionId,
      medioPagoDetraccionId,
      cuentaBancoNacion,
      porcentajeDetraccion,
      montoDetraccion,
    } = input;

    // Caja obligatoria (si la empresa lo configuró). Las cotizaciones (COT)
    // están exentas — no mueven stock ni caja — y las importaciones tampoco.
    if (!importado && String(tipoDoc).toUpperCase() !== 'COT') {
      await this.exigirCajaAbiertaSiConfigurado(
        empresaId,
        usuarioId,
        opts && 'sedeCajaId' in opts ? opts.sedeCajaId : sedeId,
        realizadoEn,
      );
    }

    // ¿Este informal debe afectar (descontar) el stock del almacén?
    // - COT (Cotización): nunca descuenta.
    // - NP (Nota de Pedido): por defecto NO descuenta; solo si el usuario marcó
    //   "Descontar del stock ahora" (input.descontarStock === true). El stock
    //   real recién baja al convertir la NP a comprobante formal.
    // - Resto de informales (NV, TICKET, RH, CP, OT): siempre descuentan.
    // En modo importado el stock solo se toca si afectarStock === true. En
    // emisión normal se conserva la regla por tipo de documento.
    //
    // Conversión de una Orden de Trabajo o una Nota de pedido a Nota de venta:
    // no se cobra dos veces el adelanto que el origen ya metió a caja ni se
    // descuenta dos veces el stock. El descuento del origen se MIDE contra el
    // kardex (ver validarOrigenDeConversion).
    //
    // Solo cuenta como conversión si el origen es una orden o un pedido y sale
    // una Nota de venta: cualquier otro origen que mande el POS se emite como
    // siempre, sin vínculo.
    const comprobanteOrigenId = input.comprobanteOrigenId;
    const tipoDocOrigen =
      !importado && comprobanteOrigenId != null && tipoDoc === 'NV'
        ? (
            await this.prisma.comprobante.findFirst({
              where: { id: Number(comprobanteOrigenId), empresaId },
              select: { tipoDoc: true },
            })
          )?.tipoDoc
        : undefined;
    const esConversionDesdeOT =
      tipoDocOrigen != null && ORIGENES_DE_NOTA_DE_VENTA.includes(tipoDocOrigen);
    const conv = esConversionDesdeOT
      ? await this.validarOrigenDeConversion(
          Number(comprobanteOrigenId),
          empresaId,
          tipoDoc,
        )
      : null;
    const origenYaDescontoStock = conv?.origenYaDescontoStock ?? false;
    const montoYaCobradoEnOrigen = conv?.montoYaCobradoEnOrigen ?? 0;
    // La nota que sale de un pedido sigue siendo venta del asesor que lo
    // levantó, aunque la convierta administración: figura a su nombre, la ve
    // en sus listados y la comisión es suya. Si el POS manda otro vendedor
    // (cobranza en campo), manda ese.
    const vendedorDelPedido = vendedorHeredadoDelPedido(conv?.origen, {
      vendedorCampoId: input.vendedorCampoId,
      usuarioId,
    });
    const vendedorCampoIdFinal: number | undefined =
      input.vendedorCampoId ?? vendedorDelPedido?.id ?? undefined;
    const vendedorCampoNombreFinal: string | undefined =
      input.vendedorCampoId != null
        ? (input.vendedorCampoNombre ?? undefined)
        : (vendedorDelPedido?.nombre ?? input.vendedorCampoNombre ?? undefined);

    const afectaStock = importado
      ? afectarStockImport
      : !origenYaDescontoStock &&
        tipoDoc !== 'COT' &&
        (tipoDoc !== 'NP' || input.descontarStock === true);
    // Resolver cliente
    let finalClienteId: number | null = clienteId ?? null;
    if (clienteName === 'CLIENTES VARIOS') {
      const clienteVarios = await this.prisma.cliente.findFirst({
        where: {
          nombre: 'CLIENTES VARIOS',
          empresaId,
          estado: 'ACTIVO' as any,
        },
        select: { id: true },
      });
      if (!clienteVarios) {
        throw new BadRequestException(
          "No existe el cliente 'CLIENTES VARIOS' ACTIVO para esta empresa",
        );
      }
      finalClienteId = clienteVarios.id;
    } else if (!finalClienteId) {
      throw new BadRequestException('clienteId es requerido');
    }
    await exigirDeLaEmpresa(
      this.prisma,
      'cliente',
      [finalClienteId],
      empresaId,
      'El cliente no existe o no pertenece a la empresa',
    );
    await exigirDeLaEmpresa(
      this.prisma,
      'producto',
      (detalles || []).map((d: any) => d.productoId),
      empresaId,
      'Uno de los productos no existe o no pertenece a la empresa',
    );
    await this.exigirVendedorYListaDeLaEmpresa(empresaId, input);
    const {
      detalleFinal,
      mtoOperGravadas,
      mtoOpExoneradas,
      mtoOpInafectas,
      mtoOperExportacion,
      totalIGV,
    } = await this.cargarProductosYDetalles(
      // El descuento global se reparte entre las líneas ANTES de calcular el
      // IGV: si se resta recién al final, la base imponible queda en el monto
      // sin descontar y el desglose del ticket no cuadra con lo que se cobra.
      aplicarDescuentoGlobal(detalles, montoDescuentoGlobal),
      empresaId,
      tipoOperacionId,
    );
    await this.validarSeriesComprobante(
      detalleFinal,
      empresaId,
      afectaStock,
    );
    // Preventas: solo la nota de pedido que no descuenta stock puede llevar
    // líneas en preventa. En cualquier otro documento el flag se ignora.
    if (!importado && tipoDoc === 'NP' && !afectaStock) {
      await this.marcarLineasDePreventa(detalles, detalleFinal, empresaId);
    }
    const valorVenta = this.round2(
      mtoOperGravadas + mtoOpExoneradas + mtoOpInafectas + mtoOperExportacion,
    );
    const subTotal = this.round2(valorVenta + totalIGV);
    const descuentoGlobal = this.round2(
      Math.max(0, Number(montoDescuentoGlobal ?? 0)),
    );
    // El total ya sale de las líneas rebajadas; restarlo otra vez lo duplicaría.
    const mtoImpVenta = subTotal;
    const fecha = new Date(fechaEmision);

    // Validar tipoOperacionId si existe para evitar error de FK
    let tipoOperacionIdFinal: number | null = null;
    if (tipoOperacionId != null) {
      const to = await this.prisma.tipoOperacion.findUnique({
        where: { id: tipoOperacionId },
      });
      tipoOperacionIdFinal = to ? tipoOperacionId : null;
    }

    // Normalizar medio de pago a enum esperado (YAPE, PLIN, EFECTIVO, TRANSFERENCIA, TARJETA)
    const medioPagoFinal = (medioPago ?? '').toString().toUpperCase();
    const mediosPermitidos = [
      'YAPE',
      'PLIN',
      'EFECTIVO',
      'TRANSFERENCIA',
      'TARJETA',
      'MIXTO',
    ];
    // Izipay, Niubiz, Mercado Pago, BBVA QR: se guardan tal cual. Antes un medio
    // desconocido se reescribía a EFECTIVO y se sumaba al cajón.
    const medioPagoValido = mediosPermitidos.includes(medioPagoFinal)
      ? medioPagoFinal
      : (codigoMedioExtra(medioPagoFinal) ?? 'EFECTIVO');

    // Determinar estado y saldo según tipo de comprobante y condición de pago
    // PRIORIDAD:
    // 1. NP con adelanto → PAGO_PARCIAL
    // 2. OT con adelanto → PAGO_PARCIAL
    // 3. formaPagoTipo = CREDITO → PENDIENTE_PAGO (independiente del medioPago)
    // 4. medioPago al contado → COMPLETADO
    // 5. resto → PENDIENTE_PAGO
    const pagosAlContado = [
      'EFECTIVO',
      'YAPE',
      'PLIN',
      'TRANSFERENCIA',
      'TARJETA',
      'MIXTO',
    ];
    const esCreditoPorTipo = (formaPagoTipo ?? '').toUpperCase() === 'CREDITO';
    const adelantoNormalizado = adelanto ? Math.max(Number(adelanto), 0) : 0;
    let estadoPagoInicial = 'COMPLETADO' as any;
    let saldoInicial = 0;

    // PRIORIDAD 1: Informales con adelanto → PAGO_PARCIAL
    if (tipoDoc !== 'COT' && adelantoNormalizado > 0) {
      saldoInicial = Math.max(
        0,
        this.round2(mtoImpVenta - adelantoNormalizado),
      );
      estadoPagoInicial =
        saldoInicial > 0 ? ('PAGO_PARCIAL' as any) : ('COMPLETADO' as any);
    }
    // PRIORIDAD 3: formaPagoTipo = CREDITO → PENDIENTE_PAGO sin importar medioPago
    else if (esCreditoPorTipo) {
      estadoPagoInicial = 'PENDIENTE_PAGO' as any;
      saldoInicial = mtoImpVenta;
    }
    // PRIORIDAD 4: medioPago al contado → COMPLETADO
    else if (
      pagosAlContado.includes(medioPagoValido) ||
      codigoMedioExtra(medioPagoValido)
    ) {
      estadoPagoInicial = 'COMPLETADO' as any;
      saldoInicial = 0;
    }
    // PRIORIDAD 5: resto (TRANSFERENCIA, TARJETA sin crédito explícito) → PENDIENTE_PAGO
    else {
      estadoPagoInicial = 'PENDIENTE_PAGO' as any;
      saldoInicial = mtoImpVenta;
    }

    // Lo que el origen ya cobró baja el saldo de la nota. Solo toca el caso en
    // que la nota queda con saldo: si se emite al contado el cliente está
    // pagando el resto en este momento y la nota sale COMPLETADO igual.
    if (esConversionDesdeOT && montoYaCobradoEnOrigen > 0 && saldoInicial > 0) {
      // Se toma el MAYOR, no la suma: la pantalla de conversión ya manda el
      // adelanto del origen como `adelanto` de la nota, así que restar las dos
      // cosas descontaría el mismo pago dos veces y la nota nacería saldada.
      const yaCobrado = Math.max(adelantoNormalizado, montoYaCobradoEnOrigen);
      saldoInicial = Math.max(0, this.round2(mtoImpVenta - yaCobrado));
      estadoPagoInicial =
        saldoInicial > 0 ? ('PAGO_PARCIAL' as any) : ('COMPLETADO' as any);
    }

    const montoPagadoInicial =
      tipoDoc !== 'COT'
        ? adelantoNormalizado > 0
          ? Math.min(adelantoNormalizado, mtoImpVenta)
          : estadoPagoInicial === 'COMPLETADO'
            ? mtoImpVenta
            : 0
        : 0;
    // A caja entra solo lo que se cobra AHORA. El adelanto del origen ya entró
    // cuando se levantó: volver a registrarlo lo contaría dos veces en el
    // cierre de turno, en el flujo de caja y en la conciliación.
    const montoPagadoDeEmision = esConversionDesdeOT
      ? Math.max(0, this.round2(montoPagadoInicial - montoYaCobradoEnOrigen))
      : montoPagadoInicial;
    // En importado sin caja no se exige caja abierta (documento histórico).
    if (montoPagadoDeEmision > 0 && registrarEnCaja) {
      await this.validarDetallePago(
        paymentDetails,
        medioPagoValido,
        montoPagadoDeEmision,
        empresaId,
      );
    }

    // Si no viene sedeId, intentar usar la sede principal de la empresa
    let finalSedeId = sedeId;
    if (!finalSedeId) {
      const principal = await this.prisma.sede.findFirst({
        where: { empresaId, esPrincipal: true },
        select: { id: true },
      });
      if (principal) finalSedeId = principal.id;
    }

    // Crédito: normalizar cronograma de cuotas (o una única cuota a partir de
    // la fecha de vencimiento) para persistirlo igual que el path formal.
    // Defensivo: solo cuando llega información de cuotas o fecha, evitando
    // romper integraciones (sync) que crean crédito informal sin cronograma.
    const tieneInfoCredito =
      (Array.isArray(cuotas) && cuotas.length > 0) || !!fechaVencimientoCredito;
    const cuotasCredito =
      esCreditoPorTipo && saldoInicial > 0 && tieneInfoCredito
        ? this.normalizarCuotasCredito(
            saldoInicial,
            cuotas,
            fechaVencimientoCredito,
          )
        : null;

    const dataBase: any = {
      tipoOperacionId: tipoOperacionIdFinal ?? undefined,
      tipoDoc,
      fechaEmision: fecha,
      // Offline: creadoEn = hora real en el dispositivo (la caja liga las
      // ventas al turno por creadoEn/Pago.fecha) y rastro del uuid de origen.
      ...(realizadoEn ? { creadoEn: realizadoEn } : {}),
      ...(origenSyncUuid ? { origenSyncUuid } : {}),
      formaPagoTipo,
      formaPagoMoneda,
      tipoMoneda,
      // TC del día para comprobantes en USD (p.ej. Nota de Venta en dólares).
      // Sin esto, los reportes sumaban el monto en USD como si fuera soles.
      tipoCambio:
        String(tipoMoneda || 'PEN').toUpperCase() === 'USD' &&
        input.tipoCambio != null
          ? Number(input.tipoCambio)
          : 1,
      cuotas: cuotasCredito ?? Prisma.JsonNull,
      observaciones: observaciones ?? null,
      ordenCompraCliente: ordenCompraCliente ?? null,
      // La nota que sale de un pedido hereda su canal si el POS no manda otro.
      canalVenta:
        normalizarCanalVenta(input.canalVenta) ??
        (conv?.origen?.tipoDoc === 'NP'
          ? normalizarCanalVenta(conv.origen.canalVenta)
          : null),
      clienteId: finalClienteId,
      empresaId,
      sedeId: finalSedeId,
      usuarioId: usuarioId ?? undefined,
      // Cobranza en campo: vendedor de campo atribuido (denormalizado como en Pago).
      vendedorCampoId: vendedorCampoIdFinal,
      vendedorCampoNombre: vendedorCampoNombreFinal,
      mtoOperGravadas,
      mtoOperInafectas: mtoOpInafectas,
      mtoOperExoneradas: mtoOpExoneradas,
      mtoOperExportacion,
      medioPago: medioPagoValido,
      paymentDetails: paymentDetails ?? Prisma.JsonNull,
      mtoIGV: totalIGV,
      valorVenta,
      totalImpuestos: totalIGV,
      subTotal,
      mtoDescuentoGlobal: descuentoGlobal > 0 ? descuentoGlobal : 0,
      mtoImpVenta,
      estadoEnvioSunat: 'NO_APLICA' as string,
      estadoPago: estadoPagoInicial,
      saldo: saldoInicial,
      // Vínculo con el origen: es lo que hace que la orden o el pedido figure
      // como "convertido" y que no se pueda convertir dos veces.
      ...(esConversionDesdeOT
        ? { comprobanteOrigenId: Number(comprobanteOrigenId) }
        : {}),
      adelanto:
        tipoDoc !== 'COT' && adelantoNormalizado > 0
          ? adelantoNormalizado
          : esConversionDesdeOT && montoYaCobradoEnOrigen > 0
            ? montoYaCobradoEnOrigen
            : undefined,
      fechaRecojo:
        (tipoDoc === 'NP' || tipoDoc === 'OT') && fechaRecojo
          ? new Date(fechaRecojo)
          : undefined,
      fechaVencimientoCredito:
        esCreditoPorTipo && fechaVencimientoCredito
          ? new Date(fechaVencimientoCredito)
          : undefined,
      vuelto: vuelto != null ? Number(vuelto) : 0,
      // Campos de cotización
      cotizIncluirImagenes: input.cotizIncluirImagenes ?? false,
      cotizDescuento: input.cotizDescuento ?? 0,
      cotizVigencia: input.cotizVigencia ?? 7,
      cotizFirmante: input.cotizFirmante ?? null,
      cotizTerminos: input.cotizTerminos ?? null,
      cotizTipoPago: input.cotizTipoPago ?? 'CONTADO',
      cotizAdelanto: input.cotizAdelanto ?? 0,
      cotizMoneda: input.cotizMoneda ?? 'PEN',
      // Detracción (aplica también a cotizaciones de servicios afectos)
      tipoDetraccionId: tipoDetraccionId ?? undefined,
      medioPagoDetraccionId: medioPagoDetraccionId ?? undefined,
      cuentaBancoNacion: cuentaBancoNacion ?? null,
      porcentajeDetraccion: porcentajeDetraccion ?? undefined,
      montoDetraccion: montoDetraccion ?? undefined,
      detalles: { create: this.limpiarDetalleParaPersistencia(detalleFinal) },
      leyendas: {
        create: await this.construirLeyendas(empresaId, tipoDoc, leyenda),
      },
    };
    // Validar receta médica en backend si rubro farmacia/botica
    await this.validarRecetasSiFarmacia(detalles, empresaId);

    // Nota de venta de un pedido de la tienda (desde Pedidos o desde el punto
    // de venta): misma sede del pedido y su "vender sin stock".
    const ventaPedidoTienda = importado
      ? { permitirSinStock: false }
      : await this.reglasVentaDesdePedidoTienda(
          empresaId,
          input?.pedidoTiendaId,
          finalSedeId,
        );

    // En importado (histórico) NO se bloquea por stock insuficiente: el
    // inventario pudo variar por otras vías.
    // Preventas: al convertir un pedido en venta, lo que tiene apartado es
    // suyo. Se refresca su asignación ANTES de validar (después ya existe la
    // nota y el pedido deja de estar abierto).
    const origenPreventaId =
      conv?.origen?.tipoDoc === 'NP' ? Number(comprobanteOrigenId) : null;
    if (afectaStock && !importado) {
      if (origenPreventaId) {
        await this.preventas?.trasCambioDePedidos(empresaId, [origenPreventaId]);
      }
      await this.validarStockDisponibleParaVenta(detalleFinal, {
        empresaId,
        sedeId: finalSedeId,
        usuarioId,
        soloAvisar: offline,
        avisos: avisosOffline,
        permitirSinStock: ventaPedidoTienda.permitirSinStock,
        origenPreventaId,
      });
    }

    const comp = importado
      ? await this.crearComprobanteImportado(
          dataBase,
          String(opts?.serie ?? input.serie),
          Number(opts?.correlativo ?? input.correlativo),
          empresaId,
          tipoDoc,
        )
      : await this.crearComprobanteConReintento(
          dataBase,
          tipoDoc,
          null,
          empresaId,
          20,
          input?.claveIdempotencia,
        );

    if (montoPagadoDeEmision > 0 && registrarEnCaja) {
      await this.registrarPagosDeEmision({
        comprobanteId: comp.id,
        empresaId,
        usuarioId,
        medioPago: medioPagoValido,
        paymentDetails,
        splitPayments,
        montoPagado: montoPagadoDeEmision,
        documento: `${tipoDoc}-${comp.serie}-${comp.correlativo}`,
        fecha: realizadoEn ?? fecha,
      });
    }

    // Registrar movimientos de kardex (descuento de stock)
    if (afectaStock) {
      await this.ajustarStock(detalleFinal, {
        empresaId,
        comprobanteId: comp.id,
        concepto: `Venta ${tipoDoc} ${comp.serie}-${comp.correlativo}`,
        sedeId: finalSedeId,
        usuarioId,
        fecha: realizadoEn,
        origenSyncUuid,
        permitirSinStock: ventaPedidoTienda.permitirSinStock,
        origenPreventaId,
      });
      await this.registrarSeriesVendidas(comp.id, empresaId, finalSedeId);
    }

    // El envío que el asesor coordinó en el pedido sigue con la venta (ver
    // pedido-a-nota-venta.ts). La nota ya existe: si esto falla no se deshace
    // la venta, queda el aviso y el envío se puede volver a coordinar.
    if (conv?.origen?.tipoDoc === 'NP') {
      try {
        await mudarDespachoDelPedido(
          this.prisma as any,
          Number(comprobanteOrigenId),
          comp.id,
        );
      } catch (err: any) {
        this.logger.warn(
          `[crearInformal] No se pudo pasar el envío del pedido ${comprobanteOrigenId} a la nota ${comp.id}: ${err?.message}`,
        );
      }
    }

    // Registrar comisiones del vendedor (no bloqueante). En importado histórico
    // no se generan comisiones. La comisión se atribuye al vendedor apuntado
    // (vendedorCampoId); si no hay, cae al emisor (usuarioId).
    const vendedorComisionId = vendedorCampoIdFinal ?? usuarioId;
    // Si el origen ya generó comisión, la nota no vuelve a generarla: se
    // pagaría dos veces la misma venta.
    const origenYaGeneroComision = conv?.origenYaGeneroComision ?? false;
    if (
      vendedorComisionId &&
      this.comisionesService &&
      tipoDoc !== 'COT' &&
      !importado &&
      !origenYaGeneroComision
    ) {
      try {
        await this.comisionesService.registrarComisionesDesdeComprobante({
          comprobanteId: comp.id,
          empresaId,
          vendedorId: vendedorComisionId,
          fechaEmision: fecha,
          detalles: detalleFinal.map((d: any) => ({
            productoId: d.productoId ?? null,
            descripcion: d.descripcion,
            cantidad: d.cantidad,
            mtoPrecioUnitario: d.mtoPrecioUnitario,
          })),
        });
      } catch (err) {
        console.warn(
          '[crearInformal] Error al registrar comisiones:',
          err?.message,
        );
      }
    }

    // Lo que la app tiene que mostrarle al vendedor al sincronizar: el stock
    // que quedó negativo, el arqueo que no cuadró. Callarlo sería peor.
    if (offline && avisosOffline.length) {
      (comp as any).avisosOffline = avisosOffline;
    }
    return comp;
  }

  async actualizarCotizacion(id: number, input: any, empresaId: number) {
    const {
      fechaEmision,
      clienteId,
      leyenda,
      detalles,
      observaciones,
      ordenCompraCliente,
      clienteName,
      cotizVigencia,
      cotizTerminos,
      cotizTipoPago,
      cotizFirmante,
      cotizAdelanto,
      cotizIncluirImagenes,
      cotizDescuento,
      montoDescuentoGlobal,
      tipoOperacionId,
      tipoDetraccionId,
      medioPagoDetraccionId,
      cuentaBancoNacion,
      porcentajeDetraccion,
      montoDetraccion,
      tipoMoneda,
      cotizMoneda,
      formaPagoMoneda,
      tipoCambio,
    } = input;

    const comp = await this.prisma.comprobante.findFirst({
      where: { id, empresaId, tipoDoc: 'COT' },
    });
    if (!comp) {
      throw new NotFoundException('Cotización no encontrada');
    }

    // Resolver cliente
    let finalClienteId: number | null = clienteId ?? null;
    if (clienteName === 'CLIENTES VARIOS') {
      const clienteVarios = await this.prisma.cliente.findFirst({
        where: {
          nombre: 'CLIENTES VARIOS',
          empresaId,
          estado: 'ACTIVO' as any,
        },
        select: { id: true },
      });
      if (!clienteVarios) {
        throw new BadRequestException(
          "No existe el cliente 'CLIENTES VARIOS' ACTIVO",
        );
      }
      finalClienteId = clienteVarios.id;
    } else if (!finalClienteId) {
      throw new BadRequestException('clienteId es requerido');
    }
    await exigirDeLaEmpresa(
      this.prisma,
      'cliente',
      [finalClienteId],
      empresaId,
      'El cliente no existe o no pertenece a la empresa',
    );
    await exigirDeLaEmpresa(
      this.prisma,
      'producto',
      (detalles || []).map((d: any) => d.productoId),
      empresaId,
      'Uno de los productos no existe o no pertenece a la empresa',
    );

    const {
      detalleFinal,
      mtoOperGravadas,
      mtoOpExoneradas,
      mtoOpInafectas,
      mtoOperExportacion,
      totalIGV,
    } = await this.cargarProductosYDetalles(
      // Igual que en la venta: el descuento entra antes del IGV, para que el
      // PDF que ve el cliente declare el impuesto sobre lo que va a pagar.
      aplicarDescuentoGlobal(detalles, montoDescuentoGlobal),
      empresaId,
      tipoOperacionId,
    );
    const valorVenta = this.round2(
      mtoOperGravadas + mtoOpExoneradas + mtoOpInafectas + mtoOperExportacion,
    );
    const subTotal = this.round2(valorVenta + totalIGV);
    // Descuento global de la cotización: antes NO se aplicaba al actualizar, por eso
    // al reabrir/imprimir desde la lista el descuento salía en 0 y el total sin rebajar.
    const descuentoGlobal = this.round2(
      Math.max(0, Number(montoDescuentoGlobal ?? 0)),
    );
    const mtoImpVenta = subTotal;
    const fecha = new Date(fechaEmision);

    return this.prisma.$transaction(async (tx) => {
      // Eliminar detalles y leyendas antiguos
      await tx.detalleComprobante.deleteMany({ where: { comprobanteId: id } });
      await tx.leyenda.deleteMany({ where: { comprobanteId: id } });

      // Actualizar comprobante
      const updated = await tx.comprobante.update({
        where: { id },
        data: {
          fechaEmision: fecha,
          observaciones: observaciones ?? null,
          ordenCompraCliente: ordenCompraCliente ?? null,
          clienteId: finalClienteId,
          leyendas: {
            create: [
              {
                code: '1000',
                value: leyenda ?? `Son S/ ${mtoImpVenta.toFixed(2)} soles`,
              },
            ],
          },
          mtoOperGravadas,
          mtoOperInafectas: mtoOpInafectas,
          mtoOperExoneradas: mtoOpExoneradas,
          mtoOperExportacion,
          mtoIGV: totalIGV,
          valorVenta,
          totalImpuestos: totalIGV,
          subTotal,
          mtoImpVenta,
          mtoDescuentoGlobal: descuentoGlobal > 0 ? descuentoGlobal : 0,
          cotizVigencia: cotizVigencia ? Number(cotizVigencia) : null,
          cotizTerminos: cotizTerminos ?? null,
          // Forma de pago / firmante / adelanto / opciones de la cotización: antes NO
          // se persistían al ACTUALIZAR, por eso el cambio (p. ej. "Crédito 30 días")
          // no se reflejaba en el PDF/impresión. `undefined` = no cambiar (Prisma).
          cotizTipoPago: cotizTipoPago ?? undefined,
          cotizFirmante: cotizFirmante ?? undefined,
          cotizAdelanto: cotizAdelanto !== undefined ? Number(cotizAdelanto) : undefined,
          cotizIncluirImagenes: cotizIncluirImagenes ?? undefined,
          cotizDescuento: cotizDescuento !== undefined ? Number(cotizDescuento) : undefined,
          // Moneda: al editar la cotización se persiste el cambio de moneda (Soles/Dólares).
          // `undefined` = no cambiar (Prisma), para no pisar el valor si el front no lo envía.
          tipoMoneda: tipoMoneda ?? undefined,
          formaPagoMoneda: formaPagoMoneda ?? undefined,
          cotizMoneda: cotizMoneda ?? undefined,
          tipoCambio: tipoCambio ?? undefined,
          // Detracción: solo se sobreescribe si el frontend la envía;
          // `undefined` en Prisma = "no cambiar", así editar no borra la detracción existente.
          tipoOperacionId: tipoOperacionId ?? undefined,
          tipoDetraccionId: tipoDetraccionId ?? undefined,
          medioPagoDetraccionId: medioPagoDetraccionId ?? undefined,
          cuentaBancoNacion: cuentaBancoNacion ?? undefined,
          porcentajeDetraccion: porcentajeDetraccion ?? undefined,
          montoDetraccion: montoDetraccion ?? undefined,
          detalles: {
            createMany: {
              data: detalleFinal.map((d: any) => ({
                productoId: d.productoId,
                unidad: d.unidad,
                descripcion: d.descripcion,
                // Sin esto, editar la cotización borraba el detalle multilínea.
                detalleAdicional: d.detalleAdicional ?? null,
                cantidad: d.cantidad,
                mtoValorUnitario: d.mtoValorUnitario,
                mtoValorVenta: d.mtoValorVenta,
                mtoBaseIgv: d.mtoBaseIgv,
                porcentajeIgv: d.porcentajeIgv,
                igv: d.igv,
                totalImpuestos: d.totalImpuestos,
                mtoPrecioUnitario: d.mtoPrecioUnitario,
                factorIcbper: d.factorIcbper,
                icbper: d.icbper,
                tipAfeIgv: d.tipAfeIgv,
              })),
            },
          },
        },
      });
      return updated;
    });
  }

  private buildCotizacionPruebaWhere(params: {
    empresaId: number;
    sedeId?: number | null;
    usuarioId?: number | null;
    fechaInicio?: string;
    fechaFin?: string;
    search?: string;
  }): Prisma.ComprobanteWhereInput {
    const filters: Prisma.ComprobanteWhereInput[] = [];
    const search = String(params.search || '').trim();

    if (params.sedeId) filters.push({ sedeId: params.sedeId });
    if (params.usuarioId) filters.push({ usuarioId: params.usuarioId });

    if (params.fechaInicio || params.fechaFin) {
      const fechaEmision: Prisma.DateTimeFilter = {};
      if (params.fechaInicio) {
        fechaEmision.gte = new Date(`${params.fechaInicio}T00:00:00.000-05:00`);
      }
      if (params.fechaFin) {
        fechaEmision.lte = new Date(`${params.fechaFin}T23:59:59.999-05:00`);
      }
      filters.push({ fechaEmision });
    }

    if (search) {
      const searchAsNumber = Number(search);
      filters.push({
        OR: [
          { serie: { contains: search, mode: 'insensitive' } },
          ...(Number.isNaN(searchAsNumber)
            ? []
            : [{ correlativo: searchAsNumber }]),
          { cliente: { nombre: { contains: search, mode: 'insensitive' } } },
          // Empresas que registran clientes solo con celular (WhatsApp).
          { cliente: { telefono: { contains: search } } },
          { cliente: { nroDoc: { contains: search, mode: 'insensitive' } } },
        ],
      });
    }

    return {
      empresaId: params.empresaId,
      tipoDoc: 'COT',
      comprobantesDerivados: { none: {} },
      ...(filters.length ? { AND: filters } : {}),
    };
  }

  private async borrarCotizacionesPorIds(
    tx: Prisma.TransactionClient,
    ids: number[],
  ) {
    if (!ids.length) return;

    const movimientos = await tx.movimientoKardex.findMany({
      where: { comprobanteId: { in: ids } },
      select: { id: true },
    });
    const movimientoIds = movimientos.map((item) => item.id);

    if (movimientoIds.length) {
      await tx.movimientoKardexLote.deleteMany({
        where: { movimientoId: { in: movimientoIds } },
      });
    }

    await tx.productoSerie.updateMany({
      where: { comprobanteId: { in: ids } },
      data: { comprobanteId: null, detalleComprobanteId: null },
    });
    await tx.campanaMarketing.updateMany({
      where: { comprobanteId: { in: ids } },
      data: { comprobanteId: null },
    });
    await tx.movimientoKardex.deleteMany({
      where: { comprobanteId: { in: ids } },
    });
    await tx.comisionVendedor.deleteMany({
      where: { comprobanteId: { in: ids } },
    });
    await tx.whatsAppEnvio.deleteMany({
      where: { comprobanteId: { in: ids } },
    });
    await tx.envioDespacho.deleteMany({
      where: { comprobanteId: { in: ids } },
    });
    await tx.pago.deleteMany({ where: { comprobanteId: { in: ids } } });
    await tx.leyenda.deleteMany({ where: { comprobanteId: { in: ids } } });
    await tx.detalleComprobante.deleteMany({
      where: { comprobanteId: { in: ids } },
    });
    await tx.comprobante.deleteMany({ where: { id: { in: ids } } });
  }

  async eliminarCotizacion(id: number, empresaId: number) {
    const cotizacion = await this.prisma.comprobante.findFirst({
      where: { id, empresaId, tipoDoc: 'COT' },
      select: {
        id: true,
        serie: true,
        correlativo: true,
        _count: { select: { comprobantesDerivados: true } },
      },
    });

    if (!cotizacion) throw new NotFoundException('Cotización no encontrada');
    if (cotizacion._count.comprobantesDerivados > 0) {
      throw new BadRequestException(
        'Esta cotización ya fue convertida y no puede eliminarse',
      );
    }

    await this.prisma.$transaction((tx) =>
      this.borrarCotizacionesPorIds(tx, [id]),
    );

    return {
      eliminado: true,
      id,
      numero: `${cotizacion.serie}-${String(cotizacion.correlativo).padStart(8, '0')}`,
    };
  }

  async limpiarCotizacionesPrueba(params: {
    empresaId: number;
    sedeId?: number | null;
    usuarioId?: number | null;
    fechaInicio?: string;
    fechaFin?: string;
    search?: string;
    confirmar?: boolean;
  }) {
    if (!params.confirmar) {
      throw new BadRequestException(
        'Debes confirmar la limpieza de cotizaciones',
      );
    }

    const tieneFiltro = Boolean(
      params.sedeId ||
        params.usuarioId ||
        String(params.fechaInicio || '').trim() ||
        String(params.fechaFin || '').trim() ||
        String(params.search || '').trim(),
    );
    if (!tieneFiltro) {
      throw new BadRequestException(
        'Aplica al menos un filtro antes de limpiar cotizaciones',
      );
    }

    const where = this.buildCotizacionPruebaWhere(params);
    const candidatas = await this.prisma.comprobante.findMany({
      where,
      select: { id: true },
      take: 500,
      orderBy: { id: 'asc' },
    });
    const ids = candidatas.map((item) => item.id);

    await this.prisma.$transaction((tx) =>
      this.borrarCotizacionesPorIds(tx, ids),
    );

    return {
      eliminados: ids.length,
      limiteAplicado: ids.length === 500,
      mensaje:
        ids.length === 500
          ? 'Se eliminaron 500 cotizaciones. Ejecuta la limpieza nuevamente si quedan más resultados.'
          : 'Cotizaciones de prueba eliminadas correctamente',
    };
  }

  async crearOT(
    input: any,
    empresaId: number,
    usuarioId?: number,
    sedeId?: number,
  ) {
    const {
      productoId,
      cantidad,
      precioUnitario,
      adelanto,
      estadoOT,
      clienteId,
      clienteName,
      observaciones,
      fechaEmision,
      descuentoOT,
      descuentoPorcOT,
    } = input;

    // Validar producto
    const producto = await this.prisma.producto.findFirst({
      where: { id: productoId, OR: [{ empresaId }, { empresaId: null }] },
    });
    if (!producto) {
      throw new BadRequestException('Producto no encontrado');
    }

    // Resolver cliente
    let finalClienteId: number | null = clienteId ?? null;
    if (clienteName === 'CLIENTES VARIOS') {
      const clienteVarios = await this.prisma.cliente.findFirst({
        where: {
          nombre: 'CLIENTES VARIOS',
          empresaId,
          estado: 'ACTIVO' as any,
        },
        select: { id: true },
      });
      if (!clienteVarios) {
        throw new BadRequestException(
          "No existe el cliente 'CLIENTES VARIOS' ACTIVO para esta empresa",
        );
      }
      finalClienteId = clienteVarios.id;
    } else if (!finalClienteId) {
      throw new BadRequestException('clienteId es requerido');
    }
    await exigirDeLaEmpresa(
      this.prisma,
      'cliente',
      [finalClienteId],
      empresaId,
      'El cliente no existe o no pertenece a la empresa',
    );

    // Calcular totales
    const subTotalSinDescuento = this.round2(cantidad * precioUnitario);
    const descuentoMonto = descuentoOT
      ? this.round2(descuentoOT)
      : descuentoPorcOT
        ? this.round2((subTotalSinDescuento * (descuentoPorcOT || 0)) / 100)
        : 0;
    const mtoValorVenta = this.round2(subTotalSinDescuento - descuentoMonto);
    const adelantoNormalizado = adelanto ? Number(adelanto) : 0;
    const saldo = this.round2(mtoValorVenta - adelantoNormalizado);

    // Determinar estado de pago basado en adelanto
    let estadoPagoInicial = 'PENDIENTE_PAGO' as any;
    if (adelantoNormalizado > 0) {
      estadoPagoInicial =
        saldo > 0 ? ('PAGO_PARCIAL' as any) : ('COMPLETADO' as any);
    }

    // Obtener serie y correlativo
    const { serie, correlativo } = await this.obtenerSerieYCorrelativo(
      'OT',
      null,
      empresaId,
    );

    const fecha = fechaEmision ? new Date(fechaEmision) : new Date();

    // Crear comprobante OT
    const comp = await this.prisma.comprobante.create({
      data: {
        tipoDoc: 'OT',
        serie,
        correlativo,
        fechaEmision: fecha,
        clienteId: finalClienteId,
        empresaId,
        sedeId,
        usuarioId: usuarioId ?? undefined,
        mtoOperGravadas: mtoValorVenta,
        mtoIGV: 0,
        valorVenta: mtoValorVenta,
        totalImpuestos: 0,
        subTotal: mtoValorVenta,
        mtoImpVenta: mtoValorVenta,
        formaPagoTipo: 'CREDITO',
        formaPagoMoneda: 'PEN',
        tipoMoneda: 'PEN',
        estadoEnvioSunat: EstadoSunat.NO_APLICA,
        estadoPago: estadoPagoInicial,
        saldo: Math.max(0, saldo),
        estadoOT: estadoOT || 'PENDIENTE',
        adelanto: adelantoNormalizado,
        descuentoOT: descuentoMonto,
        descuentoPorcOT: descuentoPorcOT || 0,
        observaciones: observaciones ?? null,
        detalles: {
          create: [
            {
              productoId,
              unidad: 'UND',
              descripcion: producto.descripcion,
              cantidad,
              mtoValorUnitario: precioUnitario,
              mtoValorVenta,
              mtoBaseIgv: 0,
              porcentajeIgv: 0,
              igv: 0,
              totalImpuestos: 0,
              mtoPrecioUnitario: precioUnitario,
              // La del producto: con `10` fijo, convertir la OT a boleta la
              // emitía gravada aunque el producto fuera exonerado.
              tipAfeIgv: Number((producto as any).tipoAfectacionIGV ?? 10),
            },
          ],
        },
      },
      include: {
        cliente: { select: { id: true, nombre: true, nroDoc: true } },
        detalles: { include: { producto: true } },
      },
    });

    // Crear registro de pago automáticamente si hay adelanto
    if (adelantoNormalizado > 0) {
      await this.prisma.pago.create({
        data: {
          comprobanteId: comp.id,
          empresaId,
          monto: adelantoNormalizado,
          medioPago: 'EFECTIVO', // Por defecto para OT
          observacion: 'Pago adelantado registrado automáticamente',
          referencia: `OT-${serie}-${correlativo}`,
        },
      });
    }

    return comp;
  }

  /**
   * Cobranza en campo: reasigna el vendedor de campo atribuido a un comprobante
   * ya emitido (retroactivo). Es solo un dato interno de atribución — NO forma
   * parte del XML/UBL enviado a SUNAT, por lo que no requiere reenvío.
   */
  /**
   * Edita una Nota de Venta (NV) in-place: revierte los efectos de la versión
   * anterior (stock, pagos, comisiones) y aplica los nuevos, manteniendo el mismo
   * documento (id/serie/correlativo). Editable esté COMPLETADO o PENDIENTE de pago.
   * Bloquea si: no es NV, está ANULADO, ya fue convertida a un comprobante formal,
   * o tiene comisiones ya liquidadas (PAGADO).
   */
  async editarNotaVenta(
    comprobanteId: number,
    input: any,
    empresaId: number,
    usuarioId?: number,
    sedeId?: number,
  ) {
    const comp = await this.prisma.comprobante.findFirst({
      where: { id: comprobanteId, empresaId },
      include: { detalles: true },
    });
    if (!comp) throw new NotFoundException('Comprobante no encontrado');
    // Editables in-place: los comprobantes INFORMALES (no van a SUNAT). Las Boletas
    // y Facturas (01/03) ya emitidas NO se editan (se anulan y reemplazan), y las
    // cotizaciones (COT) tienen su propio flujo de edición.
    const TIPOS_INFORMALES_EDITABLES = ['NV', 'TICKET', 'NP', 'OT', 'RH', 'CP'];
    if (!TIPOS_INFORMALES_EDITABLES.includes(comp.tipoDoc))
      throw new BadRequestException(
        'Solo se pueden editar comprobantes informales (Nota de Venta, Ticket, Nota de Pedido, Orden de Trabajo, Recibo por Honorario, Comprobante de Pago).',
      );
    await this.exigirSinGuiaConStock(comp.id, comp.tipoDoc, comp.empresaId);
    await exigirOperacionLibre(this.prisma, {
      empresaId,
      referencias: operacionesDelDetalle(input?.paymentDetails),
      comprobanteIds: [comp.id],
    });
    if (comp.estadoEnvioSunat === 'ANULADO')
      throw new BadRequestException(
        'El comprobante está anulado y no puede editarse.',
      );

    // No editar si ya fue convertida a un comprobante formal (boleta/factura).
    const derivado = await this.formalQueContieneNota(comprobanteId);
    if (derivado)
      throw new BadRequestException(
        `No se puede editar: esta nota de venta ya fue convertida a ${derivado.serie}-${String(
          derivado.correlativo,
        ).padStart(8, '0')}.`,
      );

    // No editar si tiene comisiones ya liquidadas (PAGADO).
    const comisionPagada = await this.prisma.comisionVendedor.count({
      where: { comprobanteId, estado: 'PAGADO' },
    });
    if (comisionPagada > 0)
      throw new BadRequestException(
        'No se puede editar: esta nota de venta tiene comisiones ya liquidadas (PAGADO).',
      );

    const {
      fechaEmision,
      formaPagoTipo,
      medioPago,
      clienteId,
      clienteName,
      leyenda,
      detalles,
      observaciones,
      tipoOperacionId,
      montoDescuentoGlobal,
      paymentDetails,
      splitPayments,
      adelanto,
      vendedorCampoId,
      vendedorCampoNombre,
      cuotas,
      fechaVencimientoCredito,
      vuelto,
    } = input;

    if (!Array.isArray(detalles) || detalles.length === 0)
      throw new BadRequestException(
        'La nota de venta debe tener al menos un producto.',
      );

    const finalSedeId = sedeId ?? comp.sedeId ?? undefined;

    // Vendedor de campo: solo se cambia si la edición lo envía explícitamente.
    // Si no viene (p. ej. empresa sin "cobranza en campo", donde el selector no
    // se muestra), se PRESERVA el vendedor que ya tenía la nota — no se pierde
    // la atribución de la comisión al editar otros campos.
    const vendedorCampoIdFinal =
      vendedorCampoId !== undefined
        ? (vendedorCampoId ?? null)
        : comp.vendedorCampoId;
    const vendedorCampoNombreFinal =
      vendedorCampoId !== undefined
        ? (vendedorCampoNombre ?? null)
        : comp.vendedorCampoNombre;

    // Resolver cliente (permite cambiarlo)
    let finalClienteId: number = comp.clienteId;
    if (clienteName === 'CLIENTES VARIOS') {
      const cv = await this.prisma.cliente.findFirst({
        where: { nombre: 'CLIENTES VARIOS', empresaId, estado: 'ACTIVO' as any },
        select: { id: true },
      });
      if (cv) finalClienteId = cv.id;
    } else if (clienteId) {
      finalClienteId = Number(clienteId);
      if (finalClienteId !== comp.clienteId) {
        await exigirDeLaEmpresa(
          this.prisma,
          'cliente',
          [finalClienteId],
          empresaId,
          'El cliente no existe o no pertenece a la empresa',
        );
      }
    }
    await exigirDeLaEmpresa(
      this.prisma,
      'producto',
      (detalles || []).map((d: any) => d.productoId),
      empresaId,
      'Uno de los productos no existe o no pertenece a la empresa',
    );
    // Solo si la edición cambia el vendedor: el que ya tenía no se vuelve a revisar.
    if (vendedorCampoId != null && vendedorCampoId !== comp.vendedorCampoId) {
      await this.exigirVendedorYListaDeLaEmpresa(empresaId, { vendedorCampoId });
    }

    // Una NP (o una OT de `crearOT`) puede no haber descontado nunca: entonces
    // lo anterior no cuenta, y lo nuevo solo si se marcó "Descontar del stock
    // ahora". Ver stock-edicion-informal.ts.
    const { contarAnterior, contarNueva } = stockEnEdicion({
      tipoDoc: comp.tipoDoc,
      yaDescontoStock:
        (await this.prisma.movimientoKardex.count({
          where: { comprobanteId: comp.id, tipoMovimiento: 'SALIDA' },
        })) > 0,
      descontarStock: input.descontarStock,
    });

    // 1) Cantidades ANTERIORES por producto (para mover solo la diferencia en el
    // Kardex, sin registrar el par revertir+aplicar que ensucia el historial).
    const cantidadAnteriorPorProducto = new Map<number, number>();
    for (const d of contarAnterior ? comp.detalles : []) {
      if (d.productoId == null) continue;
      cantidadAnteriorPorProducto.set(
        d.productoId,
        (cantidadAnteriorPorProducto.get(d.productoId) ?? 0) + Number(d.cantidad),
      );
    }
    // REEMPLAZAR: la pantalla de edición es la fuente de verdad del pago. Se borran
    // pagos y comisiones (se recrean); también detalles/leyendas viejos. El stock se
    // ajusta por diferencia más abajo.
    // Los pagos viejos se leen antes de borrarlos para que lo ya cobrado
    // conserve su fecha (ver fecharPagosEdicion).
    // Con su voucher, N° de operación y cuenta: la pantalla de edición no los
    // manda de vuelta, y recrear el pago sin ellos borraba la prueba del cobro.
    const pagosAnteriores = await this.prisma.pago.findMany({
      where: { comprobanteId: comp.id },
      select: {
        monto: true,
        medioPago: true,
        fecha: true,
        usuarioId: true,
        comprobanteUrl: true,
        referencia: true,
        cuentaBancariaId: true,
        observacion: true,
        dirigidoA: true,
        vendedorId: true,
        vendedorNombre: true,
      },
    });
    // 2) Recomputar totales con los nuevos detalles
    const {
      detalleFinal,
      mtoOperGravadas,
      mtoOpExoneradas,
      mtoOpInafectas,
      mtoOperExportacion,
      totalIGV,
    } = await this.cargarProductosYDetalles(
      aplicarDescuentoGlobal(detalles, montoDescuentoGlobal),
      empresaId,
      tipoOperacionId,
    );
    const valorVenta = this.round2(
      mtoOperGravadas + mtoOpExoneradas + mtoOpInafectas + mtoOperExportacion,
    );
    const subTotal = this.round2(valorVenta + totalIGV);
    const descuentoGlobal = this.round2(
      Math.max(0, Number(montoDescuentoGlobal ?? 0)),
    );
    const mtoImpVenta = subTotal;

    // 3) Estado de pago / saldo a partir de LO INGRESADO en esta edición (reemplaza).
    //    El pago que se registra es exactamente lo que puso el usuario en el paso de
    //    pago (mixto/parcial). El exceso sobre el total es vuelto, no sobrepago.
    const medioPagoFinal = (medioPago ?? '').toString().toUpperCase();
    const mediosPermitidos = [
      'YAPE',
      'PLIN',
      'EFECTIVO',
      'TRANSFERENCIA',
      'TARJETA',
      'MIXTO',
    ];
    // Izipay, Niubiz, Mercado Pago, BBVA QR: se guardan tal cual. Antes un medio
    // desconocido se reescribía a EFECTIVO y se sumaba al cajón.
    const medioPagoValido = mediosPermitidos.includes(medioPagoFinal)
      ? medioPagoFinal
      : (codigoMedioExtra(medioPagoFinal) ?? 'EFECTIVO');
    const esCredito = (formaPagoTipo ?? '').toUpperCase() === 'CREDITO';
    const adelantoNorm = adelanto ? Math.max(Number(adelanto), 0) : 0;

    // Monto realmente ingresado (suma de líneas de pago; para crédito, el adelanto).
    const sumaLineasPago = (): number => {
      const arr =
        Array.isArray(splitPayments) && splitPayments.length > 0
          ? splitPayments
          : Array.isArray(paymentDetails?.splitPayments)
            ? paymentDetails.splitPayments
            : null;
      if (arr) {
        return this.round2(
          arr.reduce((s: number, l: any) => s + Number(l?.amount || 0), 0),
        );
      }
      if (paymentDetails && paymentDetails.amount != null) {
        return this.round2(Number(paymentDetails.amount));
      }
      return 0;
    };
    const montoIngresado = esCredito
      ? Math.min(adelantoNorm, mtoImpVenta)
      : Math.min(sumaLineasPago(), mtoImpVenta);
    // Nota que salió de una OT: la pantalla trae el adelanto de la OT dentro de
    // lo pagado. Cuenta para el saldo, pero ya entró a caja con la OT; registrarlo
    // otra vez lo duplicaba (LINNA MODA NV01-96).
    const cobradoEnOT = Math.min(
      await cobradoEnOrigenOT(this.prisma, comp.comprobanteOrigenId),
      mtoImpVenta,
    );
    const montoPagado = this.round2(Math.max(0, montoIngresado, cobradoEnOT));
    const saldo = this.round2(Math.max(0, mtoImpVenta - montoPagado));
    let estadoPago: any;
    if (montoPagado <= 0) estadoPago = 'PENDIENTE_PAGO';
    else if (montoPagado >= mtoImpVenta) estadoPago = 'COMPLETADO';
    else estadoPago = 'PAGO_PARCIAL';

    // 4) Calcular la DIFERENCIA de stock por producto (nueva − anterior):
    //    delta > 0 ⇒ hay que descontar más (SALIDA); delta < 0 ⇒ devolver (INGRESO);
    //    delta = 0 ⇒ no se genera movimiento. Así el Kardex solo refleja el cambio real.
    const cantidadNuevaPorProducto = new Map<number, number>();
    for (const d of contarNueva ? detalleFinal : []) {
      if (d.productoId == null) continue;
      cantidadNuevaPorProducto.set(
        d.productoId,
        (cantidadNuevaPorProducto.get(d.productoId) ?? 0) + Number(d.cantidad),
      );
    }
    const productosAfectados = new Set<number>([
      ...cantidadAnteriorPorProducto.keys(),
      ...cantidadNuevaPorProducto.keys(),
    ]);
    const detallesDescontar: any[] = [];
    const detallesReponer: any[] = [];
    for (const pid of productosAfectados) {
      const delta =
        (cantidadNuevaPorProducto.get(pid) ?? 0) -
        (cantidadAnteriorPorProducto.get(pid) ?? 0);
      if (delta > 0) detallesDescontar.push({ productoId: pid, cantidad: delta });
      else if (delta < 0)
        detallesReponer.push({ productoId: pid, cantidad: -delta });
    }

    // Validar disponibilidad solo del EXTRA a descontar (lo ya vendido no se revalida).
    if (detallesDescontar.length > 0) {
      await this.validarStockDisponibleParaVenta(detallesDescontar, {
        empresaId,
        sedeId: finalSedeId,
        usuarioId,
      });
    }

    // Preventas: el pedido editado conserva (o gana) sus líneas en preventa.
    // Se anotan los productos de antes: la edición borra y recrea las líneas.
    const paresPreventaAntes = this.paresPreventaDe(comp);
    if (comp.tipoDoc === 'NP' && !contarNueva) {
      await this.marcarLineasDePreventa(detalles, detalleFinal, empresaId);
    }

    // Recién ahora, validado todo, se borra lo viejo. Antes se borraba al
    // empezar: si faltaba stock, la nota quedaba sin productos ni pagos.
    await this.prisma.pago.deleteMany({ where: { comprobanteId: comp.id } });
    await this.prisma.comisionVendedor.deleteMany({
      where: { comprobanteId: comp.id },
    });
    await this.prisma.leyenda.deleteMany({ where: { comprobanteId: comp.id } });
    await this.prisma.detalleComprobante.deleteMany({
      where: { comprobanteId: comp.id },
    });

    // Cronograma de cuotas (solo si es crédito con saldo e info de cuotas/fecha).
    let cuotasCronograma: any = null;
    if (esCredito && saldo > 0) {
      const tieneInfoCredito =
        (Array.isArray(cuotas) && cuotas.length > 0) ||
        !!fechaVencimientoCredito;
      if (tieneInfoCredito) {
        cuotasCronograma = this.normalizarCuotasCredito(
          saldo,
          cuotas,
          fechaVencimientoCredito,
        );
      }
    }

    // 5) Actualizar el comprobante + recrear detalles (mismo id/serie/correlativo)
    await this.prisma.comprobante.update({
      where: { id: comp.id },
      data: {
        clienteId: finalClienteId,
        observaciones: observaciones ?? null,
        // La emisión queda como estaba; el ticket muestra además cuándo se editó
        // (DEMENVER NV01-13043: emitida 11:00, editada 11:51 y nadie lo notó).
        editadoEn: new Date(),
        // Si el POS no manda canal se deja el que tenía la nota.
        ...(input.canalVenta !== undefined
          ? { canalVenta: normalizarCanalVenta(input.canalVenta) }
          : {}),
        medioPago: medioPagoValido,
        paymentDetails: paymentDetails ?? Prisma.JsonNull,
        formaPagoTipo: formaPagoTipo ?? comp.formaPagoTipo,
        mtoOperGravadas,
        mtoOperInafectas: mtoOpInafectas,
        mtoOperExoneradas: mtoOpExoneradas,
        mtoOperExportacion,
        mtoIGV: totalIGV,
        valorVenta,
        totalImpuestos: totalIGV,
        subTotal,
        mtoDescuentoGlobal: descuentoGlobal > 0 ? descuentoGlobal : 0,
        mtoImpVenta,
        estadoPago,
        saldo,
        // El vuelto de ESTA cobranza (sobre el saldo), para que la reimpresión
        // no muestre el de la venta original. Clientes que no lo mandan: se deja.
        ...(vuelto != null && !esCredito
          ? { vuelto: this.round2(Math.max(0, Number(vuelto) || 0)) }
          : {}),
        adelanto: esCredito && adelantoNorm > 0 ? adelantoNorm : null,
        fechaVencimientoCredito:
          esCredito && fechaVencimientoCredito
            ? new Date(fechaVencimientoCredito)
            : null,
        cuotas: cuotasCronograma ?? Prisma.JsonNull,
        vendedorCampoId: vendedorCampoIdFinal ?? null,
        vendedorCampoNombre: vendedorCampoNombreFinal ?? null,
        detalles: {
          create: this.limpiarDetalleParaPersistencia(detalleFinal),
        },
        leyendas: {
          create: await this.construirLeyendas(
            empresaId,
            comp.tipoDoc,
            leyenda ?? '',
          ),
        },
      },
    });

    // 6) Ajustar stock SOLO por la diferencia (descontar el extra / devolver lo quitado),
    //    re-registrar el pago ingresado (reemplaza el anterior) y recrear la comisión.
    if (detallesDescontar.length > 0) {
      await this.ajustarStock(detallesDescontar, {
        empresaId,
        comprobanteId: comp.id,
        concepto: `Edición ${comp.tipoDoc} ${comp.serie}-${comp.correlativo}`,
        sedeId: finalSedeId,
        usuarioId,
      });
    }
    if (detallesReponer.length > 0) {
      await this.revertirStock(detallesReponer, {
        empresaId,
        comprobanteId: comp.id,
        concepto: `Edición ${comp.tipoDoc} ${comp.serie}-${comp.correlativo} (devolución por edición)`,
      });
    }
    // Preventas: se reparte de nuevo lo de antes y lo de ahora. No lanza.
    if (comp.tipoDoc === 'NP') {
      await this.preventas?.trasCambioDePedidos(empresaId, [comp.id], paresPreventaAntes);
    }
    if (montoPagado > 0) {
      await this.registrarPagosDeEmision({
        comprobanteId: comp.id,
        empresaId,
        usuarioId,
        medioPago: medioPagoValido,
        paymentDetails,
        splitPayments,
        montoPagado,
        documento: `${comp.tipoDoc}-${comp.serie}-${comp.correlativo}`,
        fecha: new Date(fechaEmision ?? comp.fechaEmision),
        pagosAnteriores,
        yaCobradoFuera: cobradoEnOT,
      });
    }
    const vendedorComisionId = vendedorCampoIdFinal ?? usuarioId;
    if (vendedorComisionId && this.comisionesService) {
      try {
        await this.comisionesService.registrarComisionesDesdeComprobante({
          comprobanteId: comp.id,
          empresaId,
          vendedorId: vendedorComisionId,
          fechaEmision: new Date(fechaEmision ?? comp.fechaEmision),
          detalles: detalleFinal.map((d: any) => ({
            productoId: d.productoId ?? null,
            descripcion: d.descripcion,
            cantidad: d.cantidad,
            mtoPrecioUnitario: d.mtoPrecioUnitario,
          })),
        });
      } catch (err: any) {
        console.warn(
          '[editarNotaVenta] Error al registrar comisiones:',
          err?.message,
        );
      }
    }

    // La copia del A4 en S3 (s3PdfUrl) quedó con los montos de antes de la
    // edición, y hay lectores que la usan tal cual (enlace de WhatsApp, API
    // ERP). Se rehace en segundo plano sobre la misma key; si falla, "Ver
    // PDF" igual la regenera porque las informales ya no se sirven cacheadas.
    if (comp.s3PdfUrl) {
      this.generarYSubirPdf(comp.id, { empresaId }, true).catch((err: any) =>
        this.logger.warn(
          `[editarNotaVenta] No se pudo refrescar el PDF ${comp.id}: ${err?.message}`,
        ),
      );
    }

    return this.prisma.comprobante.findUnique({
      where: { id: comp.id },
      include: { detalles: true },
    });
  }

  // Lo que se puede corregir del pago de una nota, y qué turnos ya cerraron.
  private async cargarCorreccionPago(comprobanteId: number, empresaId: number) {
    const comp = await this.prisma.comprobante.findFirst({
      where: { id: comprobanteId, empresaId },
      include: {
        pagos: {
          orderBy: { fecha: 'asc' },
          include: { cuentaBancaria: true },
        },
      },
    });
    if (!comp) throw new NotFoundException('Comprobante no encontrado');

    let motivoBloqueo: string | null = null;
    // Nota ya convertida: el método sale impreso en su boleta/factura, así que
    // no cambia; la cuenta y el N° de operación sí, que son datos internos del
    // cobro (IRBA 23-11: cobró a la cuenta equivocada y la nota ya era factura).
    let convertidaA: string | null = null;
    if (!['NV', 'TICKET', 'NP', 'OT', 'RH', 'CP'].includes(comp.tipoDoc)) {
      motivoBloqueo = 'Solo se corrige el método de pago de comprobantes informales.';
    } else if (comp.estadoEnvioSunat === 'ANULADO') {
      motivoBloqueo = 'El comprobante está anulado.';
    } else if (comp.pagos.length === 0) {
      motivoBloqueo = 'Este comprobante no tiene cobros registrados.';
    } else {
      const derivado = await this.formalQueContieneNota(comprobanteId);
      if (derivado) {
        convertidaA = `${derivado.serie}-${String(derivado.correlativo).padStart(8, '0')}`;
      }
    }

    // Los mismos turnos que arma el reporte: de la apertura al cierre, por sede.
    const desdeFecha = comp.pagos[0]?.fecha;
    const cierres = desdeFecha
      ? await this.prisma.movimientoCaja.findMany({
          where: {
            empresaId,
            ...(comp.sedeId ? { sedeId: comp.sedeId } : {}),
            tipoMovimiento: 'CIERRE',
            estado: 'ACTIVO',
            fecha: { gte: desdeFecha },
          },
          orderBy: { fecha: 'asc' },
          take: 100,
          include: {
            usuario: { select: { nombre: true } },
            movimientoVinculado: { select: { fecha: true } },
          },
        })
      : [];
    const turnos = await Promise.all(
      cierres.map(async (c) => {
        const apertura =
          c.movimientoVinculado ??
          (await this.prisma.movimientoCaja.findFirst({
            where: {
              empresaId,
              ...(c.sedeId ? { sedeId: c.sedeId } : {}),
              tipoMovimiento: 'APERTURA',
              estado: 'ACTIVO',
              fecha: { lte: c.fecha },
            },
            orderBy: { fecha: 'desc' },
            select: { fecha: true },
          }));
        return {
          desde: apertura?.fecha ?? c.fecha,
          hasta: c.fechaCierre ?? c.fecha,
          usuario: c.usuario?.nombre ?? null,
        };
      }),
    );

    return { comp, motivoBloqueo, convertidaA, turnos };
  }

  async obtenerCorreccionPago(comprobanteId: number, empresaId: number) {
    const { comp, motivoBloqueo, convertidaA, turnos } = await this.cargarCorreccionPago(
      comprobanteId,
      empresaId,
    );
    return {
      comprobanteId: comp.id,
      numero: `${comp.serie}-${String(comp.correlativo).padStart(8, '0')}`,
      motivoBloqueo,
      // Con valor, solo se corrigen cuenta y N° de operación (el método no).
      convertidaA,
      // Para que la pantalla de edición abierta no vuelva a guardar el método viejo.
      nota: {
        mtoImpVenta: comp.mtoImpVenta,
        saldo: comp.saldo,
        medioPago: comp.medioPago,
        paymentDetails: comp.paymentDetails,
      },
      pagos: comp.pagos.map((p) => {
        const turno = turnoQueContiene(p.fecha, turnos);
        return {
          id: p.id,
          monto: p.monto,
          fecha: p.fecha,
          medioPago: normalizarMedio(p.medioPago),
          cuentaBancariaId: p.cuentaBancariaId,
          cuentaBancariaLabel: etiquetaCuenta(p.cuentaBancaria),
          referencia: referenciaReal(p.referencia, comp),
          turnoCerrado: turno
            ? { fechaCierre: turno.hasta, usuario: turno.usuario }
            : null,
        };
      }),
    };
  }

  /**
   * Corrige método, cuenta y N° de operación de los cobros de una nota. No toca
   * monto ni fecha: el cobro sigue en el turno en que entró (ver
   * corregir-medio-pago.ts).
   */
  async corregirMedioPago(
    comprobanteId: number,
    empresaId: number,
    usuarioId: number | undefined,
    input: {
      lineas?: {
        pagoId: number;
        medioPago: string;
        cuentaBancariaId?: number | null;
        referencia?: string | null;
      }[];
      confirmarCajaCerrada?: boolean;
    },
  ) {
    const { comp, motivoBloqueo, convertidaA, turnos } = await this.cargarCorreccionPago(
      comprobanteId,
      empresaId,
    );
    if (motivoBloqueo) throw new BadRequestException(motivoBloqueo);

    const lineas = Array.isArray(input?.lineas) ? input.lineas : [];
    const documento = `${comp.serie}-${comp.correlativo}`;
    const cuentasEmpresa = await this.prisma.cuentaBancaria.findMany({
      where: { empresaId },
    });

    const cambios: {
      pago: (typeof comp.pagos)[number];
      medioPago: string;
      cuentaBancariaId: number | null;
      referencia: string;
    }[] = [];
    await exigirOperacionLibre(this.prisma, {
      empresaId,
      referencias: lineas.map((l) => l.referencia),
      comprobanteIds: [comprobanteId],
    });
    for (const linea of lineas) {
      const pago = comp.pagos.find((p) => p.id === Number(linea.pagoId));
      if (!pago) {
        throw new BadRequestException('El cobro no pertenece a este comprobante.');
      }
      const medioPago = normalizarMedio(linea.medioPago);
      if (!MEDIOS_CORREGIBLES.includes(medioPago)) {
        throw new BadRequestException(`Método de pago no válido: ${linea.medioPago}`);
      }
      if (convertidaA && medioPago !== normalizarMedio(pago.medioPago)) {
        throw new BadRequestException(
          `Esta nota ya se convirtió a ${convertidaA}: el método sale en ese comprobante y no se cambia. Solo se corrigen la cuenta y el N° de operación.`,
        );
      }

      let cuentaBancariaId: number | null = null;
      if (MEDIOS_CON_CUENTA.includes(medioPago)) {
        cuentaBancariaId = linea.cuentaBancariaId
          ? Number(linea.cuentaBancariaId)
          : await resolverCuentaVinculada(this.prisma, empresaId, medioPago);
        const activas = cuentasEmpresa.filter((c) => c.activo);
        if (!cuentaBancariaId && medioPago === 'TRANSFERENCIA' && activas.length > 0) {
          throw new BadRequestException(
            'El pago por transferencia requiere cuenta bancaria destino',
          );
        }
        // Si la cuenta no cambió se acepta aunque hoy esté inactiva: el cobro ya entró ahí.
        if (
          cuentaBancariaId &&
          cuentaBancariaId !== pago.cuentaBancariaId &&
          !activas.some((c) => c.id === cuentaBancariaId)
        ) {
          throw new BadRequestException(
            'La cuenta bancaria destino no pertenece a la empresa o está inactiva',
          );
        }
      }

      const anterior = referenciaReal(pago.referencia, comp);
      const referencia =
        medioPago === 'EFECTIVO'
          ? ''
          : linea.referencia === undefined
            ? anterior
            : String(linea.referencia ?? '').trim();

      if (
        medioPago === normalizarMedio(pago.medioPago) &&
        cuentaBancariaId === (pago.cuentaBancariaId ?? null) &&
        referencia === anterior
      ) {
        continue;
      }
      cambios.push({ pago, medioPago, cuentaBancariaId, referencia });
    }
    if (cambios.length === 0) {
      throw new BadRequestException('No hay cambios que guardar.');
    }

    const enCajaCerrada = cambios.filter((c) => turnoQueContiene(c.pago.fecha, turnos));
    if (enCajaCerrada.length > 0 && !input?.confirmarCajaCerrada) {
      throw new BadRequestException(
        'Ese cobro está en un turno de caja ya cerrado. Confirma que quieres corregirlo igual.',
      );
    }

    const usuario = usuarioId
      ? await this.prisma.usuario.findUnique({
          where: { id: usuarioId },
          select: { nombre: true },
        })
      : null;
    const hoy = new Date().toLocaleString('es-PE', {
      timeZone: 'America/Lima',
      dateStyle: 'short',
      timeStyle: 'short',
    });

    const finales = comp.pagos.map((p) => {
      const cambio = cambios.find((c) => c.pago.id === p.id);
      const cuentaBancariaId = cambio ? cambio.cuentaBancariaId : (p.cuentaBancariaId ?? null);
      const referencia = cambio ? cambio.referencia : referenciaReal(p.referencia, comp);
      return {
        monto: p.monto,
        medioPago: cambio ? cambio.medioPago : normalizarMedio(p.medioPago),
        cuentaBancariaId,
        cuentaBancariaLabel: etiquetaCuenta(
          cuentasEmpresa.find((c) => c.id === cuentaBancariaId),
        ),
        referencia: referencia || null,
      };
    });
    const corregido = comprobanteCorregido(comp, finales);

    await this.prisma.$transaction([
      ...cambios.map((c) => {
        const antes = normalizarMedio(c.pago.medioPago);
        // Queda a la vista en el historial: quién lo cambió, cuándo y de qué a qué.
        const nota =
          antes === c.medioPago
            ? `Datos del pago corregidos por ${usuario?.nombre ?? 'usuario'} el ${hoy}`
            : `Método corregido de ${antes} a ${c.medioPago} por ${usuario?.nombre ?? 'usuario'} el ${hoy}`;
        return this.prisma.pago.update({
          where: { id: c.pago.id },
          data: {
            medioPago: c.medioPago,
            cuentaBancariaId: c.cuentaBancariaId,
            referencia:
              c.referencia ||
              (referenciaReal(c.pago.referencia, comp) ? documento : c.pago.referencia) ||
              documento,
            observacion: [c.pago.observacion, nota].filter(Boolean).join(' · '),
          },
        });
      }),
      this.prisma.comprobante.update({
        where: { id: comp.id },
        data: {
          medioPago: corregido.medioPago,
          paymentDetails: corregido.paymentDetails,
          vuelto: corregido.vuelto,
          // El PDF guardado todavía dice el método anterior.
          s3PdfUrl: null,
        },
      }),
    ]);

    return this.obtenerCorreccionPago(comprobanteId, empresaId);
  }

  async actualizarVendedorCampo(
    empresaId: number,
    id: number,
    vendedorCampoId: number | null,
    rol?: string,
  ) {
    // Cualquier negocio puede corregir el vendedor de una venta ya emitida,
    // pero solo el administrador: mueve la comisión. Con cobranza en campo
    // la encargada (USUARIO_EMPRESA) también lo hace, como hasta ahora.
    if (rol === 'USUARIO_EMPRESA') {
      const emp = await this.prisma.empresa.findUnique({
        where: { id: empresaId },
        select: { cobranzaCampo: true },
      });
      if (!emp?.cobranzaCampo) {
        throw new ForbiddenException(
          'Solo el administrador puede cambiar el vendedor de una venta.',
        );
      }
    }

    const comp = await this.prisma.comprobante.findFirst({
      where: { id, empresaId },
      select: {
        id: true,
        usuarioId: true,
        fechaEmision: true,
        detalles: {
          select: {
            productoId: true,
            descripcion: true,
            cantidad: true,
            mtoPrecioUnitario: true,
          },
        },
      },
    });
    if (!comp) throw new NotFoundException('Comprobante no encontrado');

    // El nuevo vendedor debe pertenecer a esta empresa. El nombre sale de la
    // base, no del cliente: es el que se imprime en el PDF.
    let vendedorCampoNombre: string | null = null;
    if (vendedorCampoId != null) {
      const vend = await this.prisma.usuario.findFirst({
        where: { id: vendedorCampoId, empresaId },
        select: { id: true, nombre: true },
      });
      if (!vend) {
        throw new BadRequestException(
          'El vendedor seleccionado no pertenece a esta empresa',
        );
      }
      vendedorCampoNombre = vend.nombre?.trim() || null;
    }

    // Reasignar el vendedor MUEVE la comisión: se recalcula para el nuevo
    // vendedor (o el emisor si se quita). No se toca si ya fue liquidada.
    const comisiones = await this.prisma.comisionVendedor.findMany({
      where: { comprobanteId: id },
      select: { estado: true },
    });
    if (comisiones.length > 0) {
      if (comisiones.some((c) => c.estado === 'PAGADO')) {
        throw new BadRequestException(
          'No se puede reasignar el vendedor: este comprobante ya tiene comisiones liquidadas (PAGADO).',
        );
      }
      await this.prisma.comisionVendedor.deleteMany({
        where: { comprobanteId: id },
      });
      const nuevoVendedorId = vendedorCampoId ?? comp.usuarioId;
      if (nuevoVendedorId && this.comisionesService) {
        try {
          await this.comisionesService.registrarComisionesDesdeComprobante({
            comprobanteId: id,
            empresaId,
            vendedorId: nuevoVendedorId,
            fechaEmision: new Date(comp.fechaEmision),
            detalles: comp.detalles.map((d) => ({
              productoId: d.productoId ?? null,
              descripcion: d.descripcion,
              cantidad: Number(d.cantidad),
              mtoPrecioUnitario: Number(d.mtoPrecioUnitario),
            })),
          });
        } catch (err: any) {
          console.warn(
            '[actualizarVendedorCampo] Error al recalcular comisiones:',
            err?.message,
          );
        }
      }
    }

    return this.prisma.comprobante.update({
      where: { id },
      data: {
        vendedorCampoId: vendedorCampoId ?? null,
        vendedorCampoNombre,
        // El PDF guardado todavía dice el vendedor anterior.
        s3PdfUrl: null,
      },
      select: {
        id: true,
        vendedorCampoId: true,
        vendedorCampoNombre: true,
      },
    });
  }

  /** Para rutas que reciben solo el id: un comprobante ajeno responde igual que uno inexistente. */
  async asegurarDeLaEmpresa(comprobanteId: number, empresaId: number) {
    const comp = await this.prisma.comprobante.findFirst({
      where: { id: comprobanteId, empresaId },
      select: { id: true },
    });
    if (!comp) throw new NotFoundException('Comprobante no encontrado');
  }

  /** La nota de venta (no anulada) que salió de esta OT, si la hay. */
  private async notaDeLaOT(otId: number) {
    return this.prisma.comprobante.findFirst({
      where: {
        comprobanteOrigenId: otId,
        estadoEnvioSunat: { not: 'ANULADO' },
      },
      select: { id: true, serie: true, correlativo: true, saldo: true },
    });
  }

  async actualizarEstadoOT(
    comprobanteId: number,
    input: { estadoOT: string; fechaRecojo?: string },
    empresaId: number,
  ) {
    const comp = await this.prisma.comprobante.findFirst({
      where: { id: comprobanteId, empresaId },
    });
    if (!comp) throw new NotFoundException('Comprobante no encontrado');

    if (comp.tipoDoc !== 'OT') {
      throw new BadRequestException(
        'Este endpoint solo aplica a órdenes de trabajo (OT)',
      );
    }

    if (!esEstadoOT(input.estadoOT)) {
      throw new BadRequestException(
        `Estado debe ser uno de: ${ESTADOS_OT.join(', ')}`,
      );
    }
    if (comp.estadoPago === 'ANULADO') {
      throw new BadRequestException('La orden de trabajo está anulada');
    }

    if (input.estadoOT === 'ENTREGADO' && (comp.saldo ?? 0) > 0) {
      // Convertida: el saldo se cobra en la nota, no en la OT, así que manda el
      // saldo de la nota. Antes se miraba solo la OT, que nunca se actualiza, y
      // una orden cobrada entera en su NV no se podía entregar.
      const nota = await this.notaDeLaOT(comp.id);
      const saldoPendiente = nota ? Number(nota.saldo ?? 0) : Number(comp.saldo ?? 0);
      if (saldoPendiente > 0.009) {
        throw new BadRequestException(
          nota
            ? `No se puede marcar como entregado: ${nota.serie}-${nota.correlativo} tiene saldo pendiente`
            : 'No se puede marcar como entregado si hay saldo pendiente',
        );
      }
    }

    const data: any = { estadoOT: input.estadoOT };
    if (input.fechaRecojo) {
      data.fechaRecojo = new Date(input.fechaRecojo);
    }

    return this.prisma.comprobante.update({
      where: { id: comprobanteId },
      data,
    });
  }

  /**
   * Obtiene las estadísticas de uso de comprobantes SUNAT para una empresa
   * Solo cuenta Facturas (01) y Boletas (03) con estado EMITIDO o ANULADO
   */
  /**
   * Comprobantes de la empresa esperando a que SUNAT responda.
   *
   * Solo cuenta los que fallaron por RED: esos se reenvían solos y el
   * empresario no tiene nada que hacer. Los de datos o configuración quedan
   * fuera a propósito — ahí sí tiene que actuar, y mezclarlos bajo un cartel
   * de "tranquilo, es SUNAT" dejaría comprobantes sin emitir.
   */
  async incidenciaSunat(empresaId: number) {
    const atascados = await this.prisma.comprobante.findMany({
      where: {
        empresaId,
        estadoEnvioSunat: { in: ['FALLIDO_ENVIO', 'PENDIENTE'] },
        sunatErrorMsg: { startsWith: '[RED]' },
      },
      select: { serie: true, correlativo: true, creadoEn: true },
      orderBy: { creadoEn: 'asc' },
      take: 50,
    });

    return {
      // `activa` es lo único que mira la tienda para pintar el aviso: así el
      // cartel desaparece solo en cuanto el reintento los saca de la cola.
      activa: atascados.length > 0,
      cantidad: atascados.length,
      desde: atascados[0]?.creadoEn ?? null,
      comprobantes: atascados
        .slice(0, 10)
        .map((c) => `${c.serie ?? ''}-${c.correlativo ?? ''}`),
    };
  }

  async getUsageStats(empresaId: number, sedeId?: number) {
    // Obtener el plan de la empresa
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      include: { plan: true },
    });

    if (!empresa) {
      throw new NotFoundException('Empresa no encontrada');
    }

    const limiteMaximo = empresa.plan?.maxComprobantes ?? 100; // Default 100 if not set

    // Calcular inicio y fin del mes actual
    const now = new Date();
    const inicioMes = new Date(now.getFullYear(), now.getMonth(), 1);
    const finMes = new Date(
      now.getFullYear(),
      now.getMonth() + 1,
      0,
      23,
      59,
      59,
      999,
    );

    // Contar comprobantes SUNAT del mes actual
    // Facturas (01), Boletas (03), Notas Crédito (07), Notas Débito (08) con estado EMITIDO o ANULADO
    // + Guías de Remisión (tipoDocumento 09 y 31) con estado EMITIDO o ANULADO
    const ESTADOS_CONTABLES: EstadoSunat[] = [
      EstadoSunat.ENVIADO,
      EstadoSunat.EMITIDO,
      EstadoSunat.REGISTRADO,
      EstadoSunat.ANULADO,
    ];

    const [facturasYBoletas, guiasRemision] = await Promise.all([
      this.prisma.comprobante.count({
        where: {
          empresaId,
          ...(sedeId ? { sedeId } : {}),
          tipoDoc: { in: ['01', '03'] },
          estadoEnvioSunat: { in: ESTADOS_CONTABLES },
          creadoEn: { gte: inicioMes, lte: finMes },
        },
      }),
      this.prisma.guiaRemision.count({
        where: {
          empresaId,
          estadoSunat: { in: ESTADOS_CONTABLES },
          creadoEn: { gte: inicioMes, lte: finMes },
        },
      }),
    ]);

    const comprobantesEmitidos = facturasYBoletas + guiasRemision;

    const esIlimitado = limiteMaximo === 0;
    const porcentajeUso = esIlimitado
      ? 0
      : Math.round((comprobantesEmitidos / limiteMaximo) * 100);
    const puedeEmitir = esIlimitado || comprobantesEmitidos < limiteMaximo;
    const restantes = esIlimitado
      ? null
      : Math.max(0, limiteMaximo - comprobantesEmitidos);

    return {
      comprobantesEmitidos,
      facturasYBoletas,
      guiasRemision,
      limiteMaximo: esIlimitado ? null : limiteMaximo,
      esIlimitado,
      porcentajeUso,
      puedeEmitir,
      restantes,
      mesActual: inicioMes.toISOString().slice(0, 7),
      alerta80: !esIlimitado && porcentajeUso >= 80 && porcentajeUso < 100,
      limiteAlcanzado: !esIlimitado && porcentajeUso >= 100,
      plan: empresa.plan?.nombre || 'Sin plan',
    };
  }

  // ─── Helpers compartidos PDF informal ────────────────────────────────────

  /**
   * Leyendas del comprobante. Siempre va la 1000 (monto en letras); si la
   * empresa opera bajo la Ley de Amazonía (Ley 27037) se agrega además la 2000
   * del Catálogo 52, que es la que SUNAT espera para sustentar la exoneración
   * del IGV en la zona. Solo aplica a los documentos que van a SUNAT.
   */
  private async construirLeyendas(
    empresaId: number,
    tipoDoc: string,
    montoEnLetras: string,
  ): Promise<{ code: string; value: string }[]> {
    const leyendas = [{ code: '1000', value: montoEnLetras ?? '' }];
    if (!['01', '03', '07', '08'].includes(String(tipoDoc))) return leyendas;
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { leyAmazonia: true },
    });
    if (empresa?.leyAmazonia) {
      leyendas.push({
        code: '2000',
        value:
          'BIENES TRANSFERIDOS EN LA AMAZONIA REGION SELVA PARA SER CONSUMIDOS EN LA MISMA',
      });
    }
    return leyendas;
  }

  private async cargarComprobanteCompleto(id: number) {
    return this.prisma.comprobante.findUnique({
      where: { id },
      include: {
        cliente: { include: { tipoDocumento: true } },
        empresa: {
          include: {
            ubicacion: true,
            rubro: true,
            cuentasBancarias: {
              where: { activo: true },
              orderBy: { id: 'asc' },
            },
            usuarios: {
              where: { rol: 'ADMIN_EMPRESA' },
              select: { celular: true, email: true },
              orderBy: { id: 'asc' },
              take: 1,
            },
          },
        },
        detalles: { include: { producto: { select: { imagenUrl: true } } } },
        // La fecha de entrega programada se imprime en el ticket: el cliente se
        // lleva el papel y quiere saber cuándo le llega (negocio que despacha
        // por día de entrega).
        envioDespacho: {
          select: {
            fechaEstimada: true,
            turnoEnvio: true,
            celularDest: true,
            // Saldo contraentrega (utils de envio-despacho/saldo-contraentrega).
            transportista: true,
            montoCOD: true,
            tipoVentaReparto: true,
          },
        },
        // Necesarias para imprimir la leyenda de Ley de Amazonía (código 2000).
        leyendas: { select: { code: true, value: true } },
        tipoDetraccion: true,
        medioPagoDetraccion: true,
        usuario: { select: { nombre: true, celular: true, email: true } },
        // Desglose del pago MIXTO en documentos sin paymentDetails.splitPayments.
        pagos: { select: { medioPago: true, monto: true } },
      },
    });
  }

  private async buildPdfBufferInformal(
    id: number,
    formato: FormatoPdf = 'a4',
  ): Promise<{ buffer: Buffer; key: string }> {
    const full = await this.cargarComprobanteCompleto(id);
    if (!full) throw new NotFoundException('Comprobante no encontrado');

    const tipoDocMap: Record<string, string> = {
      '01': 'FACTURA',
      '03': 'BOLETA',
      '07': 'NOTA DE CRÉDITO',
      '08': 'NOTA DE DÉBITO',
      TICKET: 'TICKET',
      NV: 'NOTA DE VENTA',
      RH: 'RECIBO POR HONORARIOS',
      CP: 'COMPROBANTE DE PAGO',
      NP: 'NOTA DE PEDIDO',
      OT: 'ORDEN DE TRABAJO',
      COT: 'COTIZACIÓN',
    };
    const fecha = new Date(full.fechaEmision as any);
    // La condición de pago (CONTADO/CRÉDITO) depende de si la venta es a
    // crédito, NO del medio de pago. Una nota a crédito tiene medioPago
    // 'EFECTIVO' por defecto, pero formaPagoTipo=CREDITO / estadoPago pendiente
    // / saldo>0. Antes se calculaba solo por medioPago → salía "CONTADO".
    const estadoPagoUp = String((full as any).estadoPago || '').toUpperCase();
    const esVentaCredito =
      String((full as any).formaPagoTipo || '').toUpperCase() === 'CREDITO' ||
      ['PENDIENTE_PAGO', 'PAGO_PARCIAL'].includes(estadoPagoUp) ||
      Number((full as any).saldo || 0) > 0;
    const formaPago = esVentaCredito ? 'CRÉDITO' : 'CONTADO';

    const buildLogoDataUrl = (raw?: string | null): string | undefined => {
      if (!raw) return undefined;
      const t = raw.trim();
      if (t.startsWith('data:')) return t;
      if (/^https?:\/\//i.test(t) || t.startsWith('/')) return t;
      return `data:${t.startsWith('/9j/') ? 'image/jpeg' : 'image/png'};base64,${t}`;
    };
    // Los QR de pago (Yape/Plin) viven en un bucket S3 PRIVADO. Para que Puppeteer
    // pueda incrustarlos en el PDF (el que se comparte por WhatsApp) hay que darle una
    // URL firmada temporal — con la URL cruda daría 403 y el QR no aparecería.
    const signS3Url = async (raw?: string | null): Promise<string | undefined> => {
      try {
        if (!raw) return undefined;
        const idx = raw.indexOf('amazonaws.com/');
        if (idx === -1) return raw;
        const key = raw.substring(idx + 'amazonaws.com/'.length);
        return (await this.s3Service.getSignedGetUrl(key, 3600)) || raw;
      } catch {
        return raw ?? undefined;
      }
    };
    const yapeQrSigned = await signS3Url((full.empresa as any).yapeQrUrl);
    const plinQrSigned = await signS3Url((full.empresa as any).plinQrUrl);
    const formatCantidad = (value: any): string => {
      const cantidad = Number(value || 0);
      if (!Number.isFinite(cantidad)) return '0';
      if (Number.isInteger(cantidad)) return String(cantidad);
      return cantidad.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
    };

    // Descuento total por ítem (suma de líneas) para mostrarlo en el ticket. El precio de
    // lista se reconstruye sumando el descuento por unidad al precio ya rebajado.
    const totalDescuentoItems = full.detalles.reduce(
      (acc: number, d: any) => acc + Number(d.mtoDescuento || 0),
      0,
    );
    const isDocumentoFiscalPdf = ['01', '03', '07', '08'].includes(full.tipoDoc);
    const productos = full.detalles.map((d: any, i: number) => {
      const cantidad = Number(d.cantidad || 0);
      const descLinea = Number(d.mtoDescuento || 0);
      // P.U. de lista = precio ya rebajado + descuento prorrateado por unidad.
      const precioLista =
        cantidad > 0
          ? Number(d.mtoPrecioUnitario || 0) + descLinea / cantidad
          : Number(d.mtoPrecioUnitario || 0);
      return {
        index: i + 1,
        cantidad: formatCantidad(d.cantidad),
        unidadMedida: (d.unidad || 'NIU').toUpperCase(),
        descripcion: (d.descripcion || '').toUpperCase(),
        // Detalle multilínea bajo el título, en letra normal. En factura/boleta/
        // notas NO se imprime: el XML a SUNAT solo lleva `descripcion` y la
        // representación impresa no debe decir más que el XML sobre el ítem.
        detalleLineas: isDocumentoFiscalPdf ? [] : lineasDetalleAdicional(d.detalleAdicional),
        precioUnitario: precioLista.toFixed(2),
        total: Number((d.mtoPrecioUnitario || 0) * d.cantidad).toFixed(2),
        factorValor: Number(d.mtoPrecioUnitario) > 0 ? Number(d.mtoValorUnitario || 0) / Number(d.mtoPrecioUnitario) : 1,
        imagenUrl: buildLogoDataUrl(d.producto?.imagenUrl || d.imagenUrl),
        lotes:
          d.lotes?.map((l: any) => ({
            lote: l.lote,
            fechaVencimiento: l.fechaVencimiento
              ? new Date(l.fechaVencimiento).toLocaleDateString('es-PE')
              : '',
          })) || undefined,
      };
    });

    const mtoImpVenta = Number(full.mtoImpVenta || 0);
    const isDocumentoFiscal = ['01', '03', '07', '08'].includes(full.tipoDoc);

    // QR de SUNAT al pie (opt-in por empresa). Apunta al PDF en línea si ya
    // existe; si no, lleva la cadena normativa. Nunca rompe la generación.
    const qrSunat = await generarQrSunatDataUrl(full, full.empresa);
    const descuento = (
      Number((full as any).mtoDescuentoGlobal || 0) + totalDescuentoItems
    ).toFixed(2);

    // Retención del 3% de IGV.
    //
    // Antes esto se decidía buscando las palabras "RETENCIÓN" y "3%" dentro de
    // las observaciones, y el monto se recalculaba a mano. Resultado: una
    // factura podía irse a SUNAT con su retención y salir impresa sin una sola
    // línea, si las observaciones venían vacías. Ahora sale del dato guardado.
    const shouldShowRetention = esRetencion(full as any);
    const retencionMonto = montoRetenido(full as any);

    const ahora = new Date();
    const fechaImpresion =
      ahora.toLocaleDateString('es-PE') +
      ' ' +
      ahora.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' });

    const razonSocialEmpresa = String(
      full.empresa?.razonSocial || (full.empresa as any)?.nombreComercial || '',
    ).toUpperCase();
    // Monto realmente pagado vs saldo pendiente. En ventas al crédito el saldo
    // suele ser el total → pagado 0 y no debe mostrarse un medio de pago
    // cobrado (EFECTIVO) ni el total como "pagado".
    const saldoPendiente = Math.max(0, Number((full as any).saldo || 0));
    // Celular del cliente: el de su ficha; si no lo tiene, el que se anotó al
    // coordinar el envío de esta venta.
    const celularCliente = String(
      (full.cliente as any)?.telefono?.trim() ||
        (full as any)?.envioDespacho?.celularDest?.trim() ||
        '',
    );
    const montoPagado = Math.max(0, mtoImpVenta - saldoPendiente);
    // Nota de venta con envío contraentrega: el saldo lo paga el cliente al
    // recibir, no es un crédito (PUNTO FERRETERO, 03-12). Solo cambia lo que
    // se imprime; el saldo sigue por cobrar.
    const saldoContraentrega =
      full.tipoDoc === 'NV' &&
      saldoPendiente > 0 &&
      esEnvioContraentrega((full as any).envioDespacho);
    const formaPagoVisible = saldoContraentrega ? 'CONTRAENTREGA' : formaPago;
    const pdfData: any = {
      tipoMoneda: (full as any)?.tipoMoneda || 'PEN',
      tipoCambio: (full as any)?.tipoCambio ?? 1,
      nombreComercial: (full.empresa as any)?.nombreComercial
        ? String((full.empresa as any).nombreComercial).toUpperCase()
        : razonSocialEmpresa,
      razonSocial: razonSocialEmpresa,
      ruc: full.empresa?.ruc || '',
      direccion: (full.empresa?.direccion || '').toUpperCase(),
      rubro: full.empresa.rubro?.nombre?.toUpperCase() || '',
      ...contactoNegocio(full.empresa as any),
      paginaWeb: (full.empresa as any).paginaWeb || undefined,
      // Toggles configurables por empresa para el formato de cotización
      mostrarEmail: (full.empresa as any).cotizMostrarEmail !== false,
      mostrarCuentas: (full.empresa as any).cotizMostrarCuentas !== false,
      mostrarRazonSocial: (full.empresa as any).cotizMostrarRazonSocial !== false,
      logo: buildLogoDataUrl((full.empresa as any).logo),
      logoSize: (full.empresa as any).ticketLogoSize ?? 96,
      tipoDocumento: tipoDocMap[full.tipoDoc] || 'COMPROBANTE',
      serie: full.serie,
      correlativo: String(full.correlativo).padStart(8, '0'),
      fecha: fecha.toLocaleDateString('es-PE'),
      hora: fecha.toLocaleTimeString('es-PE', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      // Nota editada después de emitirse: la fecha de arriba es la de la venta
      // original, y esta línea dice cuándo se cambió (DEMENVER NV01-13043).
      editadoEnTicket: (full as any).editadoEn
        ? fechaHoraDelTicket(new Date((full as any).editadoEn))
        : undefined,
      clienteNombre: (full.cliente?.nombre || 'CLIENTES VARIOS').toUpperCase(),
      clienteTipoDoc:
        full.cliente?.tipoDocumento?.codigo === '6' ? 'RUC' : 'DNI',
      clienteNumDoc: full.cliente?.nroDoc || '',
      clienteDireccion: (full.cliente?.direccion || '-').toUpperCase(),
      // Celular del cliente y día de entrega: el ticket solo mostraba la fecha
      // de emisión, y el celular que salía arriba es el del negocio.
      clienteCelular: celularCliente,
      fechaEnvioProgramado: diaDeEnvio(
        (full as any)?.envioDespacho?.fechaEstimada,
      ),
      turnoEnvioProgramado: (full as any)?.envioDespacho?.turnoEnvio || '',
      clienteEmail: (full.cliente as any)?.email || undefined,
      clienteTelefono: celularCliente || undefined,
      productos,
      isDocumentoFiscal,
      mtoOperGravadas: Number(full.mtoOperGravadas || 0).toFixed(2),
      mtoIGV: Number(full.mtoIGV || 0).toFixed(2),
      mtoOperExoneradas: Number((full as any).mtoOperExoneradas || 0).toFixed(
        2,
      ),
      mtoOperInafectas: Number((full as any).mtoOperInafectas || 0).toFixed(2),
      mtoOperExportacion: Number((full as any).mtoOperExportacion || 0).toFixed(
        2,
      ),
      mtoImpVenta: mtoImpVenta.toFixed(2),
      descuento,
      totalEnLetras: numeroALetras(mtoImpVenta).toUpperCase(),
      formaPago: formaPagoVisible,
      etiquetaSaldo: saldoContraentrega ? 'SALDO CONTRAENTREGA' : undefined,
      medioPago:
        esVentaCredito && montoPagado <= 0
          ? '—'
          : (full.medioPago || 'EFECTIVO').toUpperCase(),
      pagosMixtos: lineasPagoMixto(full),
      vuelto: Number((full as any).vuelto || 0).toFixed(2),
      pagado: montoPagado.toFixed(2),
      // Nota editada que ya estaba cobrada: el vuelto es sobre el saldo, así
      // que se imprime lo pagado antes y lo recibido en la edición.
      ...cobroDeEdicion((full as any).paymentDetails, esVentaCredito),
      saldoPendiente:
        saldoPendiente > 0 ? saldoPendiente.toFixed(2) : undefined,
      // Venta con saldo por cobrar y algo ya cobrado: lo pagado es un adelanto.
      adelanto:
        saldoPendiente > 0 && montoPagado > 0 ? montoPagado.toFixed(2) : undefined,
      // Cobranza en campo: prioriza el vendedor de campo atribuido.
      vendedor: ((full as any).vendedorCampoNombre || full.usuario?.nombre || 'ADMIN').toUpperCase(),
      // Ley de Amazonía: leyenda 2000 del Catálogo 52, impresa junto a las
      // observaciones para sustentar la exoneración del IGV.
      leyendaAmazonia:
        (full as any).leyendas?.find((l: any) => l.code === '2000')?.value ||
        undefined,
      observaciones: full.observaciones
        ? full.observaciones.toUpperCase()
        : undefined,
      ordenCompraCliente: (full as any).ordenCompraCliente || undefined,
      shouldShowRetention,
      retencionMonto: retencionMonto.toFixed(2),
      // Base imponible de la retención: el importe TOTAL de la operación, con
      // IGV (S/3,100 de base → S/93 retenidos), no el subtotal gravado.
      retencionBase: baseRetencion(full as any).toFixed(2),
      retencionPorcentaje: porcentajeRetenido(full as any).toFixed(2),
      importeNeto: importeNetoACobrar(full as any).toFixed(2),
      qrCode: qrSunat,
      tipoDetraccion: full.tipoDetraccion
        ? `${full.tipoDetraccion.codigo} - ${full.tipoDetraccion.descripcion} (${full.tipoDetraccion.porcentaje}%)`
        : undefined,
      montoDetraccion: full.montoDetraccion
        ? Number(full.montoDetraccion).toFixed(2)
        : undefined,
      cuentaBancoNacion: full.cuentaBancoNacion || undefined,
      medioPagoDetraccion: full.medioPagoDetraccion
        ? `${full.medioPagoDetraccion.codigo} - ${full.medioPagoDetraccion.descripcion}`
        : undefined,
      yapeNumero: (full.empresa as any).yapeNumero || undefined,
      yapeQrUrl: buildLogoDataUrl(yapeQrSigned),
      plinNumero: (full.empresa as any).plinNumero || undefined,
      plinQrUrl: buildLogoDataUrl(plinQrSigned),
      usuario: 'ADMIN',
      // Perfil → Configuración → "Mostrar la marca del sistema": apaga el pie de
      // marca en ticket, A4/A5 y cotización.
      ocultarMarcaSistema: (full.empresa as any).mostrarMarcaSistema === false,
      ocultarUsuario: (full.empresa as any).mostrarUsuarioPdf === false,
      sistemaNombre: process.env.APP_NAME || 'Vendify',
      sistemaWeb: (
        process.env.APP_URL ||
        process.env.FRONTEND_URL ||
        'https://vendify.pe'
      )
        .replace(/^https?:\/\//, '')
        .replace(/\/$/, ''),
      fechaImpresion,
    };

    // Cuentas bancarias para el PDF (cotización y, si el formato las activa,
    // factura/boleta). Fuente primaria: tabla multi-cuenta; fallback: columnas legacy.
    const cuentasBancariasPdf = (() => {
      const cuentas = (
        ((full.empresa as any).cuentasBancarias || []) as any[]
      ).filter((c) => c.mostrarEnCotizacion !== false);
      // Fuente primaria: tabla multi-cuenta (Perfil → Cuentas Bancarias)
      if (cuentas.length > 0) {
        return cuentas.map((c) => ({
          banco: (c.banco || '').toUpperCase(),
          moneda: c.moneda === 'USD' ? 'DÓLARES' : 'SOLES',
          numeroCuenta: c.numeroCuenta || '',
          cci: c.cci || '',
          // Titular de la cuenta; si no se configuró, usa la razón social
          titular: (c.titular || razonSocialEmpresa || '').toUpperCase(),
        }));
      }
      // Fallback: columnas legacy de Empresa (Editar Empresa)
      const legacyBanco = (full.empresa as any).bancoNombre;
      if (legacyBanco) {
        return [
          {
            banco: String(legacyBanco).toUpperCase(),
            moneda: (full.empresa as any).monedaCuenta || 'SOLES',
            numeroCuenta: (full.empresa as any).numeroCuenta || '',
            cci: (full.empresa as any).cci || '',
            titular: razonSocialEmpresa || '',
          },
        ];
      }
      return [];
    })();

    let buffer: Buffer;
    if (full.tipoDoc === 'COT') {
      const usuarioNombre = (full as any).usuario?.nombre || '';
      // Moneda de la cotización (solo cotización, no afecta facturación SUNAT)
      const cotizEsUSD =
        String((full as any).cotizMoneda || 'PEN').toUpperCase() === 'USD';

      // Formato configurable de cotización (visibilidad + tamaño por elemento).
      // Debe reflejar EXACTAMENTE lo que respeta el componente de impresión del
      // frontend (cotizFormatoElementos.ts / elemCfg), para que "Ver PDF" e
      // "Imprimir" produzcan el mismo documento.
      const cotizElemDefaults: Record<string, number> = {
        logo: 150, nombreComercial: 20, direccion: 12, rubro: 12,
        razonSocial: 12, celular: 12, email: 12, web: 12,
        datosCliente: 12, datosCotizacion: 12, productos: 12, sonTexto: 18,
        observaciones: 12, detraccion: 12, opGravadas: 12, opExoneradas: 12,
        opInafectas: 12, opGratuitas: 12, subTotal: 12, descuentos: 12,
        igv: 12, montoTotal: 18, cuentas: 10, gracias: 10,
        // Web del sistema en el pie (interruptor propio, ver buildFiscalFormatoFc).
        marcaWeb: 10,
      };
      const rawFormatoCfg = ((full.empresa as any).cotizFormatoConfig ||
        {}) as Record<string, { visible?: boolean; size?: number }>;
      const fc: Record<
        string,
        { visible: boolean; size: number; texto?: string }
      > = {};
      for (const [k, def] of Object.entries(cotizElemDefaults)) {
        const c = rawFormatoCfg[k] || {};
        fc[k] = { visible: c.visible !== false, size: Number(c.size) || def };
      }
      // Web del sistema en el pie: OCULTA por defecto (white-label).
      fc.marcaWeb = {
        visible: rawFormatoCfg.marcaWeb?.visible === true,
        size: Number(rawFormatoCfg.marcaWeb?.size) || 10,
      };
      // QR de pago (Yape/Plin): OCULTO por defecto (igual que el frontend); solo se
      // muestra si se activó explícitamente en el formato de la cotización.
      fc.qrPagos = {
        visible: rawFormatoCfg.qrPagos?.visible === true,
        size: Number(rawFormatoCfg.qrPagos?.size) || 90,
      };
      // Precios unitarios SIN IGV (valor unitario / valor de venta). Opt-in, igual
      // que en el frontend: por defecto la cotización sigue mostrando el precio
      // con IGV incluido.
      fc.preciosSinIgv = {
        visible: (rawFormatoCfg as any).preciosSinIgv?.visible === true,
        size: 12,
      };

      // Cuando el formato pide precios sin IGV, la columna P.UNIT pasa a ser el
      // VALOR unitario y el importe de línea el VALOR de venta. El factor se saca
      // de la propia línea (mtoValorUnitario / mtoPrecioUnitario), así respeta la
      // afectación real de cada ítem (gravado 18%, exonerado/inafecto sin cambio)
      // sin asumir una tasa fija.
      const productosCotiz = fc.preciosSinIgv.visible
        ? productos.map((prod, i) => {
            const d: any = full.detalles[i];
            const pu = Number(d?.mtoPrecioUnitario || 0);
            const vu = Number(d?.mtoValorUnitario || 0);
            const factor = pu > 0 && vu > 0 ? vu / pu : 1;
            return {
              ...prod,
              precioUnitario: (Number(prod.precioUnitario) * factor).toFixed(2),
              total: (Number(prod.total) * factor).toFixed(2),
            };
          })
        : productos;

      // Cada línea del texto libre se imprime como un renglón aparte (el HTML
      // colapsa los saltos). Se usa para las observaciones y para el pie.
      const enLineas = (t: any): string[] =>
        String(t ?? '')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
      // Mensaje del pie configurable por empresa; vacío = el texto por defecto que
      // arma la propia plantilla con el nombre comercial.
      fc.gracias.texto = String(
        (rawFormatoCfg as any).gracias?.texto ?? '',
      ).trim();
      const graciasLineas = enLineas(fc.gracias.texto).map((l) =>
        l.toUpperCase(),
      );
      const observacionesLineas = enLineas(full.observaciones).map((l) =>
        l.toUpperCase(),
      );

      // SON: en letras alineado al frontend (decimales con "CON" + moneda).
      const sonBase = numeroALetras(mtoImpVenta)
        .toUpperCase()
        .replace(/ Y (\d{2}\/100)$/, ' CON $1');
      const sonMoneda = `${sonBase} ${
        cotizEsUSD ? 'DÓLARES AMERICANOS' : 'SOLES'
      }`;

      const cotizacionData = {
        ...pdfData,
        productos: productosCotiz,
        graciasLineas,
        observacionesLineas,
        monedaSimbolo: cotizEsUSD ? 'US$' : 'S/',
        monedaNombre: cotizEsUSD ? 'DÓLARES' : 'SOLES',
        fc,
        totalEnLetras: sonMoneda,
        descuentoValor: Number((full as any).mtoDescuentoGlobal || 0).toFixed(2),
        descuentoPct: Number((full as any).cotizDescuento || 0),
        // Contacto del negocio, no el de quien emite: la cotización de una
        // vendedora salía con su correo y celular.
        celular: (pdfData as any).celular,
        email: (pdfData as any).email,
        formaPago: (() => {
          // Robusto: acepta el código (CREDITO_30, CREDITO_15/45/90) y también datos
          // legacy guardados como texto ("CREDITO 30 DÍAS").
          const raw = String((full as any).cotizTipoPago || 'CONTADO').toUpperCase();
          const adelanto = (full as any).cotizAdelanto || 0;
          if (raw.startsWith('ADELANTO')) return `ADELANTO ${adelanto}%`;
          if (raw.includes('CREDITO') || raw.includes('CRÉDITO')) {
            const dias = raw.match(/\d+/)?.[0];
            return dias ? `CRÉDITO ${dias} DÍAS` : 'CRÉDITO';
          }
          return 'CONTADO';
        })(),
        subTotal: Number(full.subTotal || 0).toFixed(2),
        descuento: full.mtoDescuentoGlobal
          ? Number(full.mtoDescuentoGlobal).toFixed(2)
          : undefined,
        validez: full.cotizVigencia ? `${full.cotizVigencia} días` : '7 días',
        cotizTerminos: full.cotizTerminos || undefined,
        clienteEmail: (full.cliente as any)?.email || '-',
        clienteTelefono: (full.cliente as any)?.telefono || '-',
        cuentasBancarias: cuentasBancariasPdf,
        includeProductImages: !!(full as any).cotizIncluirImagenes,
        usuario: usuarioNombre
          ? `${usuarioNombre} ${fechaImpresion}`
          : fechaImpresion,
        sistemaUrl:
          process.env.APP_URL ||
          process.env.FRONTEND_URL ||
          'https://vendify.pe',
        sistemaNombre: process.env.APP_NAME || 'Vendify',
        // Perfil → Configuración → "Mostrar la marca del sistema" apagado.
        ocultarMarcaSistema: (full.empresa as any).mostrarMarcaSistema === false,
      };
      buffer = await this.pdfGenerator.generarPDFCotizacion(
        cotizacionData,
        formato === 'a5' ? 'a5' : 'a4',
      );
    } else {
      // Formato configurable de comprobante fiscal (visibilidad por elemento).
      // Debe reflejar lo mismo que respeta el frontend (comprobanteImprimir.tsx)
      // para que "Ver PDF" e "Imprimir" coincidan.
      const fcFiscal = buildFiscalFormatoFc(full.empresa, full.tipoDoc, formato);
      // Mensaje del pie propio (Configurar formato → Mensaje de agradecimiento);
      // vacío = el texto por defecto de la plantilla. Mismo criterio que el web.
      // Perfil de formato según el documento (el ticket de nota de venta entra
      // por acá y antes tomaba el de factura).
      const esInformalPdf = TIPOS_INFORMALES.includes(full.tipoDoc);
      const rawFiscalCfg = ((full.tipoDoc === '03'
        ? (full.empresa as any).boletaFormatoConfig
        : full.tipoDoc === 'COT'
          ? (full.empresa as any).cotizFormatoConfig
          : esInformalPdf
            ? (full.empresa as any).notaVentaFormatoConfig
            : (full.empresa as any).facturaFormatoConfig) || {}) as any;
      const graciasLineasFiscal = String(rawFiscalCfg.gracias?.texto ?? '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => l.toUpperCase());
      // Sub total = suma de operaciones (gravadas + exoneradas + inafectas).
      const subTotalFiscal = (
        Number(full.mtoOperGravadas || 0) +
        Number((full as any).mtoOperExoneradas || 0) +
        Number((full as any).mtoOperInafectas || 0)
      ).toFixed(2);
      buffer = await this.pdfGenerator.generarPDFComprobante(
        {
          ...pdfData,
          fc: fcFiscal,
          subTotal: subTotalFiscal,
          cuentasBancarias: cuentasBancariasPdf,
          graciasLineas: graciasLineasFiscal,
          // Ticket: tamaños configurados escalados a la fuente del térmico,
          // igual que la impresión web (antes el PDF del ticket los ignoraba).
          tpx: formato === 'ticket' ? buildTicketPx(rawFiscalCfg, !esInformalPdf && full.tipoDoc !== 'COT') : undefined,
        },
        formato,
      );
    }

    const keyBase = this.s3Service.generateComprobanteKey(
      full.empresaId,
      full.tipoDoc,
      full.serie,
      full.correlativo,
      'pdf',
    );
    // Cada tamaño se guarda con su propia key para no pisar el PDF A4, que es el
    // que queda referenciado en s3PdfUrl (correo, portal, contabilidad).
    const key =
      full.tipoDoc === 'COT' || formato === 'a4'
        ? keyBase
        : keyBase.replace(/\.pdf$/, `-${formato}.pdf`);
    return { buffer, key };
  }

  // ─── Wrapper público para el controller público ───────────────────────────
  async generarBufferPdf(
    id: number,
    formato: FormatoPdf = 'a4',
  ): Promise<{ buffer: Buffer; key: string }> {
    return this.buildPdfBufferInformal(id, formato);
  }

  // ─── Genera PDF, sube a S3 y devuelve URL permanente ─────────────────────
  async generarYSubirPdf(
    id: number,
    context?: { empresaId?: number; rol?: string },
    force = false,
    formato: FormatoPdf = 'a4',
  ): Promise<string> {
    const comprobante = await this.prisma.comprobante.findFirst({
      where: {
        id,
        ...(context?.rol === this.adminSistemaRole || !context?.empresaId
          ? {}
          : { empresaId: context.empresaId }),
      },
      select: { s3PdfUrl: true, tipoDoc: true },
    });

    if (!comprobante) throw new NotFoundException('Comprobante no encontrado');
    // Solo los comprobantes fiscales (no cambian después de emitidos) sirven el
    // PDF cacheado. Las informales y cotizaciones se editan, cobran y cambian de
    // saldo: con el A4 cacheado salía el total de antes de editar mientras el
    // ticket (siempre regenerado) ya mostraba el nuevo.
    const esCotizacion = comprobante.tipoDoc === 'COT';
    const esFiscal = ['01', '03', '07', '08'].includes(comprobante.tipoDoc);
    // s3PdfUrl guarda solo el A4 (es el que va al correo y a contabilidad); los
    // otros tamaños se regeneran y NO tocan esa columna.
    const esFormatoPrincipal = formato === 'a4' || esCotizacion;
    if (comprobante.s3PdfUrl && esFiscal && !force && esFormatoPrincipal)
      return comprobante.s3PdfUrl;

    let buffer: Buffer;
    let key: string;
    try {
      ({ buffer, key } = await this.buildPdfBufferInformal(id, formato));
    } catch (error: any) {
      // Log detallado para diagnosticar el 500 (antes se perdía en un error genérico).
      this.logger.error(
        `Error generando PDF del comprobante ${id}: ${error?.message}`,
        error?.stack,
      );
      throw new BadRequestException(
        `No se pudo generar el PDF del comprobante: ${error?.message || 'error desconocido'}`,
      );
    }

    if (this.s3Service.isEnabled()) {
      try {
        const url = await this.s3Service.uploadPDF(buffer, key);
        if (esFormatoPrincipal) {
          await this.prisma.comprobante.update({
            where: { id },
            data: { s3PdfUrl: url },
          });
        }
        return url;
      } catch (error) {
        this.logger.warn(
          `No se pudo subir PDF a S3: ${error.message}. Usando URL temporal.`,
        );
      }
    }

    return this.generarUrlPdfPublico(id, formato);
  }

  async obtenerXmlComprobante(
    empresaId: number,
    id: number,
  ): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const comprobante = await this.prisma.comprobante.findFirst({
      where: { id, empresaId },
      select: {
        tipoDoc: true,
        serie: true,
        correlativo: true,
        sunatXml: true,
      },
    });

    if (!comprobante?.sunatXml) {
      throw new BadRequestException('El comprobante no tiene XML disponible');
    }

    const correlativo = String(comprobante.correlativo).padStart(8, '0');
    return {
      buffer: Buffer.from(comprobante.sunatXml, 'utf8'),
      filename: `${comprobante.serie}-${correlativo}.xml`,
      contentType: 'application/xml',
    };
  }

  async obtenerCdrComprobante(
    empresaId: number,
    id: number,
  ): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const comprobante = await this.prisma.comprobante.findFirst({
      where: { id, empresaId },
      select: {
        serie: true,
        correlativo: true,
        sunatCdrZip: true,
      },
    });

    if (!comprobante?.sunatCdrZip) {
      throw new BadRequestException('El comprobante no tiene CDR disponible');
    }

    const buffer = Buffer.from(comprobante.sunatCdrZip, 'base64');
    const isXml = buffer.toString('utf8').trim().startsWith('<');
    const correlativo = String(comprobante.correlativo).padStart(8, '0');

    return {
      buffer,
      filename: `${comprobante.serie}-${correlativo}-CDR.${isXml ? 'xml' : 'zip'}`,
      contentType: isXml ? 'application/xml' : 'application/zip',
    };
  }

  // ─── URL pública con token HMAC (sin S3) ─────────────────────────────────

  private secretoPdf(): string {
    const secret = process.env.PDF_TOKEN_SECRET || process.env.JWT_SECRET;
    if (
      !secret ||
      (process.env.NODE_ENV === 'production' && secret.length < 32)
    ) {
      throw new Error(
        'PDF_TOKEN_SECRET o JWT_SECRET debe tener al menos 32 caracteres.',
      );
    }
    return secret;
  }

  generarUrlPdfPublico(id: number, formato: FormatoPdf = 'a4'): string {
    const base = process.env.BACKEND_URL || 'http://localhost:4001';
    // Con vencimiento (ver token-pdf-publico.ts); los enlaces viejos siguen valiendo.
    const token = generarTokenPdf(this.secretoPdf(), id);
    const sufijo = formato === 'a4' ? '' : `&formato=${formato}`;
    return `${base}/api/comprobante/${id}/pdf-publico?token=${token}${sufijo}`;
  }

  validarTokenPdf(id: number, token: string): boolean {
    return validarTokenPdf(this.secretoPdf(), id, token);
  }

  private getPlatformWhatsAppCredentials(): {
    token: string;
    phoneNumberId: string;
  } {
    const token =
      process.env.WHATSAPP_TOKEN || process.env.META_WHATSAPP_TOKEN || '';

    const phoneNumberId =
      process.env.WHATSAPP_PHONE_ID ||
      process.env.WHATSAPP_PHONE_NUMBER_ID ||
      process.env.META_WHATSAPP_PHONE_ID ||
      '';

    return { token, phoneNumberId };
  }

  private async getWhatsAppCredentials(empresaId: number): Promise<{
    token: string;
    phoneNumberId: string;
    source: 'PLATFORM' | 'EMPRESA';
  }> {
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: {
        whatsappProvider: true,
        whatsappApiToken: true,
        whatsappPhoneNumberId: true,
        whatsappActivo: true,
      },
    });

    if (!empresa?.whatsappActivo || empresa?.whatsappProvider === 'DISABLED') {
      throw new BadRequestException(
        'WhatsApp está deshabilitado para esta empresa.',
      );
    }

    if (empresa.whatsappProvider === 'EMPRESA') {
      if (!empresa.whatsappApiToken || !empresa.whatsappPhoneNumberId) {
        throw new BadRequestException(
          'WhatsApp propio no configurado. Agrega token y phone number ID de Meta para esta empresa.',
        );
      }

      return {
        token: leerSecreto(empresa.whatsappApiToken) as string,
        phoneNumberId: empresa.whatsappPhoneNumberId,
        source: 'EMPRESA',
      };
    }

    const platform = this.getPlatformWhatsAppCredentials();
    if (!platform.token || !platform.phoneNumberId) {
      throw new BadRequestException(
        'WhatsApp de plataforma no configurado. Agrega WHATSAPP_TOKEN y WHATSAPP_PHONE_NUMBER_ID en el .env.',
      );
    }

    return { ...platform, source: 'PLATFORM' };
  }

  private formatMetaWhatsAppError(metaPayload: any, fallback: string): string {
    const metaErr = metaPayload?.error || {};
    const type = metaErr?.type;
    const code = metaErr?.code;
    const subcode = metaErr?.error_subcode;
    const message = metaErr?.message || fallback;

    const tags = [
      type ? `type=${type}` : '',
      code !== undefined ? `code=${code}` : '',
      subcode !== undefined ? `subcode=${subcode}` : '',
    ].filter(Boolean);

    return `${tags.length ? `[Meta ${tags.join(', ')}] ` : ''}${message}`;
  }

  // ─── Enviar por WhatsApp (Meta Cloud API) ────────────────────────────────

  async enviarWhatsAppComprobante(
    id: number,
    celular: string,
    context?: { usuarioId?: number; empresaId?: number; rol?: string },
    /** Texto que escribió el negocio para acompañar el PDF; vacío = el de siempre. */
    mensaje?: string,
  ): Promise<void> {
    const comp = await this.cargarComprobanteCompleto(id);
    if (!comp) throw new NotFoundException('Comprobante no encontrado');
    if (
      context?.rol !== 'ADMIN_SISTEMA' &&
      context?.empresaId &&
      comp.empresaId !== context.empresaId
    ) {
      throw new NotFoundException('Comprobante no encontrado');
    }

    const { token, phoneNumberId, source } = await this.getWhatsAppCredentials(
      comp.empresaId,
    );

    const tipoDocMap: Record<string, string> = {
      TICKET: 'Ticket',
      NV: 'Nota de Venta',
      RH: 'Recibo por Honorarios',
      CP: 'Comprobante de Pago',
      NP: 'Nota de Pedido',
      OT: 'Orden de Trabajo',
      COT: 'Cotización',
    };
    const tipoPretty = tipoDocMap[comp.tipoDoc] || comp.tipoDoc;
    const serie = comp.serie;
    const correlativo = String(comp.correlativo).padStart(8, '0');
    const monto = `S/ ${Number(comp.mtoImpVenta || 0).toFixed(2)}`;
    const clienteNombre = comp.cliente?.nombre || 'Cliente';
    const empresaNombre = comp.empresa.razonSocial;

    const numero = celular.replace(/\D/g, '').replace(/^0+/, '');
    const to = numero.startsWith('51') ? numero : `51${numero}`;
    const filename = `${tipoPretty.replace(/ /g, '_')}_${serie}-${correlativo}.pdf`;
    const caption =
      mensaje?.trim() ||
      `Hola ${clienteNombre}, aquí está tu ${tipoPretty} ${serie}-${correlativo} por ${monto}.\n\nGracias por tu preferencia — ${empresaNombre}.`;

    // ── Paso 1: Obtener el buffer del PDF ────────────────────────────────────
    // Se regenera siempre antes de enviarlo al cliente: descargar comp.s3PdfUrl
    // a ciegas mandaba un PDF cacheado desde la primera vez que se generó, con
    // la plantilla y el branding de ese momento — aunque "Descargar PDF" en el
    // listado sí regenera y ya mostraba el formato y la marca correctos.
    const pdfUrlFresco = await this.generarYSubirPdf(id, context, true);
    const s3Res = await fetch(pdfUrlFresco);
    if (!s3Res.ok)
      throw new BadRequestException('No se pudo descargar el PDF generado');
    const pdfBuffer = Buffer.from(await s3Res.arrayBuffer());

    const apiBase = `https://graph.facebook.com/v25.0/${phoneNumberId}`;
    const authHeader = `Bearer ${token}`;

    // ── Paso 2: Subir el PDF a los servidores de Meta ────────────────────────
    // Así Meta nunca necesita descargar desde una URL pública nuestra.
    const formData = new FormData();
    formData.append('messaging_product', 'whatsapp');
    formData.append('type', 'application/pdf');
    formData.append(
      'file',
      new Blob([new Uint8Array(pdfBuffer)], { type: 'application/pdf' }),
      filename,
    );

    const uploadRes = await fetch(`${apiBase}/media`, {
      method: 'POST',
      headers: { Authorization: authHeader },
      body: formData,
    });

    if (!uploadRes.ok) {
      const uploadErr: any = await uploadRes.json().catch(() => ({}));
      const errorCode = uploadErr?.error?.code;
      const errorType = uploadErr?.error?.type;
      const errorSubcode = uploadErr?.error?.error_subcode;
      const formattedUploadError = this.formatMetaWhatsAppError(
        uploadErr,
        'No se pudo subir el PDF a WhatsApp',
      );

      if (
        errorType === 'OAuthException' ||
        errorCode === 190 ||
        errorSubcode === 463
      ) {
        throw new BadRequestException(
          `Error de autenticación en WhatsApp Cloud API. ${formattedUploadError}`,
        );
      }

      throw new BadRequestException(formattedUploadError);
    }

    const { id: mediaId } = (await uploadRes.json()) as { id: string };

    // ── Paso 3: Enviar el documento usando el media ID ────────────────────────
    const sendRes = await fetch(`${apiBase}/messages`, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'document',
        document: { id: mediaId, filename, caption },
      }),
    });

    if (!sendRes.ok) {
      const sendErr: any = await sendRes.json().catch(() => ({}));
      const errorCode = sendErr?.error?.code;
      const errorType = sendErr?.error?.type;
      const errorSubcode = sendErr?.error?.error_subcode;
      const formattedSendError = this.formatMetaWhatsAppError(
        sendErr,
        `Error al enviar WhatsApp (HTTP ${sendRes.status})`,
      );

      if (
        errorType === 'OAuthException' ||
        errorCode === 190 ||
        errorSubcode === 463
      ) {
        throw new BadRequestException(
          `Error de autenticación en WhatsApp Cloud API. ${formattedSendError}`,
        );
      }

      throw new BadRequestException(formattedSendError);
    }

    const sendPayload = (await sendRes.json().catch(() => null)) as {
      messages?: Array<{ id?: string }>;
    } | null;
    const mensajeId = sendPayload?.messages?.[0]?.id;
    if (context?.usuarioId) {
      await this.prisma.whatsAppEnvio.create({
        data: {
          comprobanteId: id,
          empresaId: comp.empresaId,
          usuarioId: context.usuarioId,
          numeroDestino: to,
          estado: 'ENVIADO',
          mensajeId,
          costoUSD: 0.01,
          incluyeXML: false,
        },
      });
    }

    this.logger.log(
      `✅ WhatsApp comprobante enviado (${source}) comprobanteId=${id} destino=${to}`,
    );
  }

  // ─── Enviar por email ─────────────────────────────────────────────────────

  async enviarEmailComprobante(
    id: number,
    destinatario: string,
    context?: { empresaId?: number; rol?: string },
  ): Promise<void> {
    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey) {
      throw new BadRequestException(
        'Correo no configurado. Agrega RESEND_API_KEY en el .env del backend.',
      );
    }

    const comp = await this.cargarComprobanteCompleto(id);
    if (!comp) throw new NotFoundException('Comprobante no encontrado');
    if (
      context?.rol !== this.adminSistemaRole &&
      context?.empresaId &&
      comp.empresaId !== context.empresaId
    ) {
      throw new NotFoundException('Comprobante no encontrado');
    }

    // Se regenera siempre antes de enviarlo por correo (mismo criterio que
    // enviarWhatsAppComprobante): descargar comp.s3PdfUrl a ciegas mandaba un
    // PDF cacheado desde la primera vez que se generó, con la plantilla y el
    // branding de ese momento — aunque "Descargar PDF" en el listado sí
    // regenera y ya mostraba el formato y la marca correctos.
    const pdfUrlFresco = await this.generarYSubirPdf(id, context, true);
    const s3Res = await fetch(pdfUrlFresco);
    if (!s3Res.ok)
      throw new BadRequestException('No se pudo descargar el PDF generado');
    const buffer = Buffer.from(await s3Res.arrayBuffer());

    const tipoDocMap: Record<string, string> = {
      TICKET: 'Ticket',
      NV: 'Nota de Venta',
      RH: 'Recibo por Honorarios',
      CP: 'Comprobante de Pago',
      NP: 'Nota de Pedido',
      OT: 'Orden de Trabajo',
      COT: 'Cotización',
    };
    const tipoPretty = tipoDocMap[comp.tipoDoc] || comp.tipoDoc;
    const serie = comp.serie;
    const correlativo = String(comp.correlativo).padStart(8, '0');
    // Respetar la moneda de la cotización (PEN → S/, USD → US$).
    // Los demás comprobantes se emiten en soles.
    const esUSD =
      comp.tipoDoc === 'COT' &&
      String((comp as any).cotizMoneda || 'PEN').toUpperCase() === 'USD';
    const monedaSimbolo = esUSD ? 'US$' : 'S/';
    const monto = `${monedaSimbolo} ${Number(comp.mtoImpVenta || 0).toFixed(2)}`;
    const empresaNombre = comp.empresa.razonSocial;
    const empresaRuc = comp.empresa.ruc ?? '';
    const empresaDireccion = comp.empresa.direccion ?? undefined;
    const clienteNombre = comp.cliente?.nombre || 'Cliente';
    const fecha = new Date(comp.fechaEmision).toLocaleDateString('es-PE', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
    const pdfUrl = pdfUrlFresco;

    const productos = (comp.detalles ?? []).map((item: any) => ({
      descripcion: item.descripcion,
      cantidad: Number(item.cantidad),
      unidad: item.unidad || undefined,
      precioUnitario: Number(
        item.mtoPrecioUnitario || item.mtoValorUnitario || 0,
      ).toFixed(2),
      total: Number(item.mtoValorVenta || 0).toFixed(2),
    }));

    const formaPago = (() => {
      if (comp.tipoDoc === 'COT') {
        const tipo = (comp as any).cotizTipoPago || 'CONTADO';
        const adelanto = (comp as any).cotizAdelanto || 0;
        const map: Record<string, string> = {
          CONTADO: 'Contado',
          CREDITO_30: 'Crédito 30 días',
          CREDITO_60: 'Crédito 60 días',
          CREDITO_90: 'Crédito 90 días',
        };
        return tipo === 'ADELANTO'
          ? `Adelanto ${adelanto}%`
          : map[tipo] || tipo;
      }
      return (comp as any).medioPago || undefined;
    })();

    const mtoOperGravadas = comp.mtoOperGravadas
      ? Number(comp.mtoOperGravadas).toFixed(2)
      : undefined;
    const mtoIGV = comp.mtoIGV ? Number(comp.mtoIGV).toFixed(2) : undefined;
    const descuento =
      comp.mtoDescuentoGlobal && Number(comp.mtoDescuentoGlobal) > 0
        ? Number(comp.mtoDescuentoGlobal).toFixed(2)
        : undefined;
    const empresaEmail =
      (comp as any).usuario?.email || (comp.empresa as any).email || undefined;
    const sistemaUrl =
      process.env.APP_URL || process.env.FRONTEND_URL || 'https://vendify.pe';
    const sistemaNombre = process.env.APP_NAME || 'Vendify';

    const { Resend } = await import('resend');
    const { render } = await import('@react-email/render');
    const { ComprobanteEmail } = await import('./emails/ComprobanteEmail.js');

    const html = await render(
      (ComprobanteEmail as any)({
        empresaNombre,
        empresaRuc,
        empresaDireccion,
        empresaEmail,
        tipoPretty,
        serie,
        correlativo,
        fecha,
        clienteNombre,
        monto,
        monedaSimbolo,
        pdfUrl,
        productos,
        formaPago,
        mtoOperGravadas,
        mtoIGV,
        descuento,
        sistemaUrl,
        sistemaNombre,
      }),
    );

    const resend = new Resend(resendKey);
    const fromEmail =
      process.env.RESEND_FROM_EMAIL ||
      process.env.MAIL_FROM ||
      'facturacion@vendify.pe';
    const { error } = await resend.emails.send({
      from: `${empresaNombre} <${fromEmail}>`,
      to: destinatario,
      subject: `${tipoPretty} ${serie}-${correlativo} — ${monto}`,
      html,
      attachments: [
        {
          filename: `${tipoPretty.replace(/ /g, '_')}_${serie}-${correlativo}.pdf`,
          content: buffer,
          contentType: 'application/pdf',
        },
      ],
    });

    if (error) {
      throw new BadRequestException(`Error al enviar correo: ${error.message}`);
    }
  }

  private readonly MAX_EXPORT_COMPROBANTES = 300;

  /**
   * Filtros de cliente y de producto de los listados (y de su exporte). El
   * producto padre trae sus variantes; uno que no es de la empresa no trae
   * nada. `idsProducto` sirve para mostrar a cuánto salió ese producto.
   */
  private async filtroProductoCliente(
    empresaId: number,
    productoId?: number | string | null,
    clienteId?: number | string | null,
  ): Promise<{ condiciones: any[]; idsProducto: number[] | null }> {
    const condiciones: any[] = [];
    const cliente = Number(clienteId);
    if (Number.isInteger(cliente) && cliente > 0) condiciones.push({ clienteId: cliente });
    const producto = Number(productoId);
    let idsProducto: number[] | null = null;
    if (Number.isInteger(producto) && producto > 0) {
      const p = await this.prisma.producto.findFirst({
        where: { id: producto, empresaId },
        select: { id: true, variantes: { select: { id: true } } },
      });
      idsProducto = p ? [p.id, ...p.variantes.map((v) => v.id)] : [-1];
      condiciones.push({ detalles: { some: { productoId: { in: idsProducto } } } });
    }
    return { condiciones, idsProducto };
  }

  // Construye el filtro Prisma compartido por exportación y regeneración masiva
  async exportarVentasPorProducto(params: {
    empresaId: number;
    sedeId?: number | null;
    usuarioId?: number | null;
    tipoComprobante: 'FORMAL' | 'INFORMAL' | 'COTIZACION' | 'TODOS';
    fechaInicio?: string;
    fechaFin?: string;
  }): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const where = await this.construirWhereComprobantesMasivo(params);
    // Lo vendido, no lo emitido: sin anulados, y una nota ya facturada no
    // suma (suma su boleta/factura). Con "TODOS" salían las dos y el Excel
    // duplicaba cada venta convertida. La facturada en parte suma lo que le
    // falta facturar, igual que en el dashboard.
    const vigentes = {
      AND: [where, { estadoEnvioSunat: { not: EstadoSunat.ANULADO } }],
    };
    const [comprobantes, enParte] = await Promise.all([
      this.prisma.comprobante.findMany({
        where: { AND: [vigentes, SIN_NOTAS_CONVERTIDAS] },
        select: { id: true },
      }),
      notasEnParteDe(this.prisma, vigentes),
    ]);
    const compIds = comprobantes.map((c) => c.id);

    const lineas = [
      ...(compIds.length
        ? await this.prisma.detalleComprobante.findMany({
            where: { comprobanteId: { in: compIds } },
            select: {
              productoId: true,
              descripcion: true,
              cantidad: true,
              mtoValorVenta: true,
              igv: true,
            },
          })
        : []),
      ...enParte.flatMap((n: any) => n.detalles ?? []),
    ];

    const filas = agregarVentasPorProducto(
      lineas.map((l: any) => ({
        productoId: l.productoId,
        descripcion: l.descripcion,
        cantidad: l.cantidad,
        valorSinIgv: l.mtoValorVenta,
        igv: l.igv,
      })),
    );
    const totales = totalesVentasPorProducto(filas);

    const aoa: any[][] = [
      ['Producto', 'Cantidad', 'Valor', 'Valor con IGV'],
      ...filas.map((f) => [f.producto, f.cantidad, f.valor, f.valorConIgv]),
      ['TOTAL', totales.cantidad, totales.valor, totales.valorConIgv],
    ];

    const ws = XLSXStyle.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 55 }, { wch: 12 }, { wch: 14 }, { wch: 16 }];
    const ultimaFila = aoa.length - 1;
    for (let r = 0; r < aoa.length; r++) {
      for (let c = 0; c < 4; c++) {
        const celda = ws[XLSXStyle.utils.encode_cell({ r, c })];
        if (!celda) continue;
        const esCabecera = r === 0;
        const esTotal = r === ultimaFila;
        celda.s = {
          font: { bold: esCabecera || esTotal },
          alignment: { horizontal: c === 0 ? 'left' : 'right', wrapText: c === 0 },
          ...(c >= 1 && r > 0 ? { numFmt: c === 1 ? '#,##0' : '#,##0.00' } : {}),
        };
      }
    }

    const wb = XLSXStyle.utils.book_new();
    XLSXStyle.utils.book_append_sheet(wb, ws, 'Ventas por producto');
    const buffer = XLSXStyle.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    return {
      buffer,
      filename: 'ventas-por-producto.xlsx',
      contentType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  private async construirWhereComprobantesMasivo(params: {
    empresaId: number;
    sedeId?: number | null;
    usuarioId?: number | null;
    tipoComprobante: 'FORMAL' | 'INFORMAL' | 'COTIZACION' | 'TODOS';
    fechaInicio?: string;
    fechaFin?: string;
    tipoDoc?: string;
    estado?: string;
    estadoPago?: string;
    /** CSV de ids (o arreglo): solo esos comprobantes (los elegidos o los visibles). */
    ids?: string | number[];
    /** Los mismos filtros de pantalla del listado (ver filtros-listado.ts). */
    search?: string;
    sinConvertir?: string | boolean;
    soloPendientesSunat?: string | boolean;
    estadoOT?: string;
    productoId?: number | string;
    clienteId?: number | string;
  }): Promise<any> {
    const {
      empresaId,
      usuarioId,
      tipoComprobante,
      fechaInicio,
      fechaFin,
      tipoDoc,
      estado,
      estadoPago,
    } = params;

    const tiposFormales = ['01', '03', '07', '08'];
    const tiposInformales = ['TICKET', 'NV', 'RH', 'CP', 'NP', 'OT'];
    const tiposCotizacion = ['COT'];
    let tiposPermitidos: string[];
    if (tipoComprobante === 'FORMAL') tiposPermitidos = tiposFormales;
    else if (tipoComprobante === 'COTIZACION') tiposPermitidos = tiposCotizacion;
    else if (tipoComprobante === 'TODOS')
      tiposPermitidos = [...tiposFormales, ...tiposInformales];
    else tiposPermitidos = tiposInformales;

    if (tipoDoc && !tiposPermitidos.includes(tipoDoc)) {
      throw new BadRequestException(
        `El tipo de documento debe ser uno de: ${tiposPermitidos.join(', ')}`,
      );
    }

    let adjustedFechaInicio: string | undefined;
    let adjustedFechaFin: string | undefined;
    if (fechaInicio)
      adjustedFechaInicio = new Date(
        `${fechaInicio}T00:00:00.000-05:00`,
      ).toISOString();
    if (fechaFin)
      adjustedFechaFin = new Date(
        `${fechaFin}T23:59:59.999-05:00`,
      ).toISOString();

    // Filtro de sede — para la sede principal incluir registros legacy (sedeId=null)
    let sedeFilter: any = {};
    if (params.sedeId) {
      const esPrincipal = await this.prisma.sede.findFirst({
        where: { empresaId, id: params.sedeId, esPrincipal: true },
        select: { id: true },
      });
      sedeFilter = esPrincipal
        ? { OR: [{ sedeId: params.sedeId }, { sedeId: null }] }
        : { sedeId: params.sedeId };
    }

    const normalizedEstado =
      typeof estado === 'string' && estado.trim().length > 0
        ? estado.trim().toUpperCase()
        : undefined;
    const validEstadosSunat = new Set(Object.values(EstadoSunat));
    const estadoSunatFilter =
      normalizedEstado && validEstadosSunat.has(normalizedEstado as EstadoSunat)
        ? (normalizedEstado as EstadoSunat)
        : undefined;

    // Notas elegidas: pueden venir de varias páginas o fechas, así que el
    // rango no aplica; sede, vendedor y tipos siguen acotando (permisos).
    const ids = idsDeExport(params.ids);

    // Filtros de pantalla: van dentro de AND para no pisar el OR de la sede
    // principal ni el del vendedor. Con ids no aplican: ya son las filas vistas.
    const filtrosPantalla: any[] = [];
    if (!ids.length) {
      const busqueda = alternativasBusquedaComprobante(params.search);
      if (busqueda.length) filtrosPantalla.push({ OR: busqueda });
      if (pideSinConvertir(params.sinConvertir) && tiposPermitidos.includes('NP')) {
        filtrosPantalla.push(PEDIDOS_SIN_CONVERTIR);
      }
      if (String(params.soloPendientesSunat) === 'true') {
        filtrosPantalla.push({
          estadoEnvioSunat: {
            in: [
              EstadoSunat.PENDIENTE,
              EstadoSunat.FALLIDO_ENVIO,
              EstadoSunat.RECHAZADO,
            ],
          },
        });
      }
      const condicionOT = filtroEstadoOT(params.estadoOT);
      if (condicionOT && tiposPermitidos.includes('OT')) {
        filtrosPantalla.push({ tipoDoc: 'OT' }, condicionOT);
      }
    }
    if (!ids.length) {
      filtrosPantalla.push(
        ...(await this.filtroProductoCliente(empresaId, params.productoId, params.clienteId)).condiciones,
      );
    }
    const delUsuario = ventasDelUsuario(usuarioId);

    return {
      empresaId,
      ...sedeFilter,
      ...(delUsuario.AND || filtrosPantalla.length
        ? { AND: [...(delUsuario.AND ?? []), ...filtrosPantalla] }
        : {}),
      tipoDoc: { in: tipoDoc ? [tipoDoc] : tiposPermitidos },
      ...(ids.length ? { id: { in: ids } } : {}),
      ...(!ids.length && (fechaInicio || fechaFin)
        ? {
            fechaEmision: {
              ...(adjustedFechaInicio ? { gte: adjustedFechaInicio } : {}),
              ...(adjustedFechaFin ? { lte: adjustedFechaFin } : {}),
            },
          }
        : {}),
      // Con "pendientes en SUNAT" manda ese filtro, igual que en el listado.
      ...(tipoComprobante === 'FORMAL' &&
      estadoSunatFilter &&
      (ids.length || String(params.soloPendientesSunat) !== 'true')
        ? { estadoEnvioSunat: estadoSunatFilter }
        : {}),
      ...(['INFORMAL', 'TODOS'].includes(tipoComprobante) && estadoPago
        ? filtroEstadoPagoNota(estadoPago)
        : {}),
    };
  }

  async exportarComprobantesPdf(params: {
    empresaId: number;
    sedeId?: number | null;
    usuarioId?: number | null;
    tipoComprobante: 'FORMAL' | 'INFORMAL' | 'COTIZACION' | 'TODOS';
    fechaInicio?: string;
    fechaFin?: string;
    tipoDoc?: string;
    estado?: string;
    estadoPago?: string;
    ids?: string;
    formato: 'zip' | 'pdf';
  }): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const { fechaInicio, fechaFin, formato } = params;

    const where = await this.construirWhereComprobantesMasivo(params);

    const comprobantesRaw = await this.prisma.comprobante.findMany({
      where,
      orderBy: [{ fechaEmision: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        serie: true,
        correlativo: true,
        tipoDoc: true,
        s3PdfUrl: true,
        estadoEnvioSunat: true,
        numDocAfectado: true,
        tipDocAfectado: true,
        motivo: { select: { codigo: true } },
      },
    });

    // Para comprobantes formales, aplicar las MISMAS reglas contables que el
    // Reporte (excluir ANULADOS y los pares NC de anulación 01/06 con su
    // documento afectado) para que el conteo coincida con el reporte.
    let comprobantes = comprobantesRaw;
    if (params.tipoComprobante === 'FORMAL') {
      const excluidos = new Set<string>();
      for (const c of comprobantesRaw) {
        if (
          c.tipoDoc === '07' &&
          c.motivo &&
          ['01', '06'].includes(c.motivo.codigo)
        ) {
          excluidos.add(`${c.tipoDoc}-${c.serie}-${c.correlativo}`);
          if (c.numDocAfectado) {
            excluidos.add(`${c.tipDocAfectado}-${c.numDocAfectado}`);
          }
        }
      }
      comprobantes = comprobantesRaw.filter((c) => {
        if ((c.estadoEnvioSunat as any) === 'ANULADO') return false;
        if (excluidos.has(`${c.tipoDoc}-${c.serie}-${c.correlativo}`)) {
          return false;
        }
        return true;
      });
    }

    if (comprobantes.length === 0) {
      throw new NotFoundException(
        'No se encontraron comprobantes en el rango y filtros seleccionados',
      );
    }
    if (comprobantes.length > this.MAX_EXPORT_COMPROBANTES) {
      throw new BadRequestException(
        `El rango seleccionado contiene ${comprobantes.length} comprobantes. Reduce el rango de fechas (máximo ${this.MAX_EXPORT_COMPROBANTES} por exportación).`,
      );
    }

    // Siempre reconstruye cada PDF con el diseño/datos vigentes y actualiza la
    // copia en S3 (best-effort), para que "Ver PDF" también quede al día.
    const CONCURRENCIA = 4;
    const generados: Array<{
      serie: string;
      correlativo: number;
      buffer: Buffer;
    }> = [];
    for (let i = 0; i < comprobantes.length; i += CONCURRENCIA) {
      const lote = comprobantes.slice(i, i + CONCURRENCIA);
      const resueltos = await Promise.all(
        lote.map(async (c) => {
          try {
            const { buffer, key } = await this.buildPdfBufferInformal(c.id);
            if (this.s3Service.isEnabled()) {
              try {
                const url = await this.s3Service.uploadPDF(buffer, key);
                await this.prisma.comprobante.update({
                  where: { id: c.id },
                  data: { s3PdfUrl: url },
                });
              } catch (e: any) {
                this.logger.warn(
                  `No se pudo persistir PDF regenerado del comprobante ${c.id}: ${e?.message}`,
                );
              }
            }
            return { serie: c.serie, correlativo: c.correlativo, buffer };
          } catch (error: any) {
            this.logger.warn(
              `No se pudo generar PDF del comprobante ${c.id} en exportación masiva: ${error?.message}`,
            );
            return null;
          }
        }),
      );
      generados.push(
        ...resueltos.filter(
          (r): r is { serie: string; correlativo: number; buffer: Buffer } =>
            r !== null,
        ),
      );
    }

    if (generados.length === 0) {
      throw new BadRequestException(
        'No se pudo generar ningún PDF de los comprobantes seleccionados',
      );
    }

    const baseNombre = `comprobantes_${fechaInicio || 'inicio'}_a_${fechaFin || 'fin'}`;

    if (formato === 'pdf') {
      const merged = await PDFDocument.create();
      for (const g of generados) {
        try {
          const doc = await PDFDocument.load(g.buffer);
          const paginas = await merged.copyPages(doc, doc.getPageIndices());
          paginas.forEach((p) => merged.addPage(p));
        } catch (error: any) {
          this.logger.warn(
            `No se pudo anexar PDF de ${g.serie}-${g.correlativo} al combinado: ${error?.message}`,
          );
        }
      }
      const bytes = await merged.save();
      return {
        buffer: Buffer.from(bytes),
        filename: `${baseNombre}.pdf`,
        contentType: 'application/pdf',
      };
    }

    // formato ZIP
    const archive = archiver('zip', { zlib: { level: 9 } });
    const chunks: Buffer[] = [];
    archive.on('data', (d: Buffer) => chunks.push(d));
    const terminado = new Promise<void>((resolve, reject) => {
      archive.on('end', () => resolve());
      archive.on('error', (err) => reject(err));
    });
    for (const g of generados) {
      const nombre = `${g.serie}-${String(g.correlativo).padStart(8, '0')}.pdf`;
      archive.append(g.buffer, { name: nombre });
    }
    await archive.finalize();
    await terminado;
    return {
      buffer: Buffer.concat(chunks),
      filename: `${baseNombre}.zip`,
      contentType: 'application/zip',
    };
  }

  /**
   * Exporta un RESUMEN (listado tipo reporte) de los comprobantes filtrados,
   * en Excel o PDF imprimible — pensado para el cierre de mes: cliente,
   * vendedor, medio/estado de pago y total, más la suma final (excluyendo
   * anulados). El PDF lleva una fila por comprobante; el Excel, una fila por
   * producto con los datos y totales de la venta repetidos en cada una.
   */
  async exportarResumenComprobantes(params: {
    empresaId: number;
    sedeId?: number | null;
    usuarioId?: number | null;
    tipoComprobante: 'FORMAL' | 'INFORMAL' | 'COTIZACION' | 'TODOS';
    fechaInicio?: string;
    fechaFin?: string;
    tipoDoc?: string;
    estado?: string;
    estadoPago?: string;
    ids?: string | number[];
    columnas?: string;
    formato: 'excel' | 'pdf';
    // Filtros de pantalla del listado: el archivo sale con lo que se ve.
    search?: string;
    sinConvertir?: string | boolean;
    soloPendientesSunat?: string | boolean;
    estadoOT?: string;
    productoId?: number | string;
    clienteId?: number | string;
    /** Filtros que no se pueden deducir acá (pestaña, "sale el"…), para la cabecera. */
    descripcionFiltros?: string;
    /**
     * Exporte del LISTADO de comprobantes: salen todas las filas que se ven,
     * también las NC que anularon un documento (que el resumen de ventas omite).
     * Esas NC se listan pero no restan: su documento ya figura anulado.
     */
    listado?: boolean;
  }): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const { fechaInicio, fechaFin, formato } = params;
    const where = await this.construirWhereComprobantesMasivo(params);

    // Tope del exporte: cada fila trae sus productos y pagos, y el PDF lo maqueta
    // Chromium entero en memoria. Pasado el tope se pide acotar en vez de dejar
    // la petición colgada o entregar un archivo cortado sin avisar.
    const tope = formato === 'pdf' ? MAX_FILAS_PDF : MAX_EXPORT_RESUMEN;

    // Columnas opcionales que el usuario dejó visibles en la tabla (CSV de keys).
    // Si no llega el parámetro, se exportan todas las opcionales (comportamiento
    // por defecto amigable).
    const colsVisibles: Set<string> | null =
      typeof params.columnas === 'string' && params.columnas.trim().length > 0
        ? new Set(
            params.columnas
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          )
        : null;
    const verCol = (key: string) => (colsVisibles ? colsVisibles.has(key) : true);

    const comprobantes = await this.prisma.comprobante.findMany({
      where,
      orderBy: [{ fechaEmision: 'asc' }, { id: 'asc' }],
      // Uno más que el tope: alcanza para saber si se pasó sin contar aparte.
      take: tope + 1,
      select: {
        id: true,
        fechaEmision: true,
        tipoDoc: true,
        serie: true,
        correlativo: true,
        medioPago: true,
        estadoPago: true,
        estadoEnvioSunat: true,
        mtoImpVenta: true,
        saldo: true,
        // En qué formal terminó la nota: la convertida no suma al TOTAL.
        ...SELECT_CONVERSION,
        // Cobranza en campo: vendedor de campo atribuido (se muestra en vez del usuario).
        vendedorCampoNombre: true,
        cliente: { select: { nombre: true, nroDoc: true } },
        usuario: { select: { nombre: true } },
        // Cobros: a quién se dirigió el pago (registrar cobro).
        pagos: {
          select: { dirigidoA: true, vendedorNombre: true },
          orderBy: { fecha: 'asc' },
        },
        // Despacho (para columnas de turno/celular/agencia/paquetes/repartidor).
        envioDespacho: {
          select: {
            estado: true,
            turnoEnvio: true,
            celularDest: true,
            agenciaDestino: true,
            nroPaquetes: true,
            repartidor: { select: { nombre: true } },
          },
        },
        // Productos (para la columna Productos del export).
        detalles: { select: { descripcion: true, cantidad: true } },
      },
    });

    if (comprobantes.length === 0) {
      throw new NotFoundException(
        'No se encontraron comprobantes en el rango y filtros seleccionados',
      );
    }
    if (comprobantes.length > tope) {
      throw new BadRequestException(
        formato === 'pdf'
          ? `Son más de ${tope} documentos: demasiados para un PDF. Acota el rango o los filtros, o exporta en Excel.`
          : `Son más de ${tope} documentos: acota el rango o los filtros para exportar.`,
      );
    }

    const empresa = await this.prisma.empresa.findUnique({
      where: { id: params.empresaId },
      select: { razonSocial: true, nombreComercial: true, ruc: true },
    });

    const TIPO_LABEL: Record<string, string> = {
      '01': 'Factura',
      '03': 'Boleta',
      '07': 'Nota Crédito',
      '08': 'Nota Débito',
      TICKET: 'Ticket',
      NV: 'Nota de Venta',
      NP: 'Nota de Pedido',
      RH: 'Recibo Honorarios',
      CP: 'Comp. de Pago',
      OT: 'Orden de Trabajo',
      COT: 'Cotización',
    };
    const ESTADO_PAGO_LABEL: Record<string, string> = {
      COMPLETADO: 'Pagado',
      PAGADO: 'Pagado',
      PAGO_PARCIAL: 'Parcial',
      PENDIENTE_PAGO: 'Pendiente',
      ANULADO: 'Anulado',
    };

    const fmtFecha = (d: Date) =>
      new Date(d).toLocaleString('es-PE', {
        timeZone: 'America/Lima',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

    // Etiqueta legible de "a quién fue dirigido el cobro" (dirigidoA del pago).
    const etiquetaDirigido = (d?: string | null, v?: string | null) => {
      const x = String(d ?? '').toUpperCase();
      if (x === 'VENDEDOR') return v ? `Vendedor: ${v}` : 'Vendedor';
      if (x === 'ADMINISTRADOR') return 'Administrador';
      if (x === 'EMPRESA') return 'Empresa';
      return '';
    };

    const SUNAT_LABEL: Record<string, string> = {
      ACEPTADO: 'Aceptado',
      EMITIDO: 'Aceptado',
      PENDIENTE: 'Pendiente',
      RECHAZADO: 'Rechazado',
      ANULADO: 'Anulado',
    };
    const DESPACHO_LABEL: Record<string, string> = {
      PREPARANDO: 'Preparando',
      CONFIRMADO: 'Confirmado',
      EN_CAMINO: 'En camino',
      EN_DESTINO: 'En destino',
      ENTREGADO: 'Entregado',
      DEVUELTO: 'Devuelto',
    };
    const TIPOS_SUNAT_EXPORT = ['01', '03', '07', '08'];

    // Una nota ya facturada se lista (es lo que se ve en pantalla) pero no
    // suma al TOTAL: ya suma su boleta/factura. Facturada en parte, suma lo
    // que le falta facturar.
    const sumaConvertida = await cuantoSumanLasConvertidas(
      this.prisma,
      comprobantes as any[],
    );

    const filas = comprobantes.map((c) => {
      const anulado = String(c.estadoEnvioSunat) === 'ANULADO';
      const convertidaEn = sumaConvertida.has((c as any).id) ? formalDeNota(c) : null;
      const dirigidos: string[] = [];
      for (const p of c.pagos ?? []) {
        const et = etiquetaDirigido(p.dirigidoA, p.vendedorNombre);
        if (et && !dirigidos.includes(et)) dirigidos.push(et);
      }
      const tieneDespacho = !!c.envioDespacho;
      return {
        fecha: fmtFecha(c.fechaEmision as any),
        tipo: TIPO_LABEL[c.tipoDoc] ?? c.tipoDoc,
        documento: `${c.serie}-${String(c.correlativo).padStart(8, '0')}`,
        cliente: c.cliente?.nombre ?? 'CLIENTES VARIOS',
        docCliente: c.cliente?.nroDoc ?? '',
        vendedor: c.vendedorCampoNombre ?? c.usuario?.nombre ?? '',
        cobroDirigidoA: dirigidos.join(', '),
        medioPago: c.medioPago ?? '',
        saldo: Number(c.saldo ?? 0),
        sunat: TIPOS_SUNAT_EXPORT.includes(c.tipoDoc)
          ? (SUNAT_LABEL[String(c.estadoEnvioSunat)] ??
            String(c.estadoEnvioSunat ?? ''))
          : '—',
        despacho: tieneDespacho
          ? (DESPACHO_LABEL[String(c.envioDespacho!.estado)] ??
            String(c.envioDespacho!.estado ?? ''))
          : '—',
        turno: tieneDespacho ? (c.envioDespacho!.turnoEnvio ?? '—') : '—',
        celular: tieneDespacho ? (c.envioDespacho!.celularDest ?? '—') : '—',
        agencia: tieneDespacho ? (c.envioDespacho!.agenciaDestino ?? '—') : '—',
        paquetes: tieneDespacho ? (c.envioDespacho!.nroPaquetes ?? '—') : '—',
        repartidor: tieneDespacho
          ? (c.envioDespacho!.repartidor?.nombre ?? '—')
          : '—',
        // Un producto por línea DENTRO de la misma celda (el Excel las muestra
        // gracias al wrapText que se aplica más abajo; el PDF las convierte a <br>).
        productos: (c.detalles ?? [])
          .map((d) => `${Number(d.cantidad)}x ${d.descripcion}`)
          .join('\n'),
        // Excel: una fila por producto (ver abajo). El PDF sigue usando `productos`.
        lineasProducto: (c.detalles ?? []).map(
          (d) => `${Number(d.cantidad)}x ${d.descripcion}`,
        ),
        totalUnidades: (c.detalles ?? []).reduce(
          (s, d) => s + Number(d.cantidad ?? 0),
          0,
        ),
        estadoPago: anulado
          ? 'Anulado'
          : convertidaEn
            ? `Convertida en ${convertidaEn.serie}-${String(convertidaEn.correlativo).padStart(8, '0')}`
            : (ESTADO_PAGO_LABEL[String(c.estadoPago)] ?? String(c.estadoPago ?? '')),
        total: Number(c.mtoImpVenta ?? 0),
        anulado,
        // Lo que aporta al TOTAL una nota ya facturada (0, o su saldo).
        sumaConvertida: sumaConvertida.get((c as any).id),
      };
    });
    const totalGeneral = filas
      .filter((f) => !f.anulado)
      .reduce((s, f) => s + (f.sumaConvertida ?? f.total), 0);

    // Con el filtro NV / NP el título dice cuál de los dos se exportó.
    const tituloTipo = pideSinConvertir(params.sinConvertir)
      ? 'Pedidos sin convertir'
      : params.tipoDoc === 'NP'
        ? 'Notas de pedido'
        : params.tipoDoc === 'NV'
          ? 'Notas de venta'
          : params.tipoComprobante === 'INFORMAL'
            ? 'Notas de venta y pedido'
            : params.tipoComprobante === 'FORMAL'
              ? 'Comprobantes'
              : 'Ventas';
    const filtrosTxt = [
      params.search?.trim() ? `Búsqueda: "${params.search.trim()}"` : '',
      limpiarDescripcionFiltros(params.descripcionFiltros),
    ]
      .filter(Boolean)
      .join(' · ');
    // Sin fechas (exporte por ids con "Todas" o "Sale el") el periodo no se
    // inventa: la cabecera lleva solo los filtros.
    const rango =
      [
        fechaInicio || fechaFin ? `${fechaInicio || '—'} al ${fechaFin || '—'}` : '',
        filtrosTxt,
      ]
        .filter(Boolean)
        .join(' · ') || 'Selección';
    const baseNombre = `${tituloTipo.toLowerCase().replace(/ /g, '_')}_${fechaInicio || 'inicio'}_a_${fechaFin || 'fin'}`;

    // Registro de columnas del export. Las FIJAS siempre salen; las OPCIONALES
    // solo si el usuario las dejó visibles en la tabla (parámetro `columnas`).
    // `key` debe coincidir con las keys del configurador de columnas del panel.
    type ColDef = {
      header: string;
      wch: number;
      get: (f: (typeof filas)[number]) => any;
      total?: boolean;
      // Celda multilínea: se exporta con wrapText para que los saltos de línea
      // se vean dentro de una sola celda.
      wrap?: boolean;
    };
    const columnasExport: ColDef[] = [
      { header: 'Fecha', wch: 17, get: (f) => f.fecha },
      { header: 'Tipo', wch: 14, get: (f) => f.tipo },
      { header: 'Documento', wch: 16, get: (f) => f.documento },
      { header: 'Cliente', wch: 34, get: (f) => f.cliente },
      { header: 'Doc. Cliente', wch: 13, get: (f) => f.docCliente },
      { header: 'Vendedor', wch: 20, get: (f) => f.vendedor },
      ...(verCol('dirigidoA')
        ? [{ header: 'Cobro dirigido a', wch: 22, get: (f: any) => f.cobroDirigidoA }]
        : []),
      ...(verCol('mpago')
        ? [{ header: 'Medio Pago', wch: 13, get: (f: any) => f.medioPago }]
        : []),
      ...(verCol('saldo')
        ? [{ header: 'Saldo S/', wch: 12, get: (f: any) => f.saldo }]
        : []),
      { header: 'Estado Pago', wch: 13, get: (f) => f.estadoPago },
      ...(verCol('sunat')
        ? [{ header: 'SUNAT', wch: 12, get: (f: any) => f.sunat }]
        : []),
      ...(verCol('despacho')
        ? [{ header: 'Despacho', wch: 13, get: (f: any) => f.despacho }]
        : []),
      ...(verCol('turno')
        ? [{ header: 'Turno', wch: 12, get: (f: any) => f.turno }]
        : []),
      ...(verCol('celular')
        ? [{ header: 'Celular', wch: 13, get: (f: any) => f.celular }]
        : []),
      ...(verCol('agencia')
        ? [{ header: 'Agencia', wch: 22, get: (f: any) => f.agencia }]
        : []),
      ...(verCol('paq')
        ? [{ header: 'Paquetes', wch: 10, get: (f: any) => f.paquetes }]
        : []),
      ...(verCol('repartidor')
        ? [{ header: 'Repartidor', wch: 20, get: (f: any) => f.repartidor }]
        : []),
      ...(verCol('productos')
        // Ancho generoso: los nombres reales rondan los 55 caracteres, y con una
        // columna angosta cada producto se parte en dos líneas y se pierde la
        // lectura de "un producto por línea".
        ? [{ header: 'Productos', wch: 55, get: (f: any) => f.productos, wrap: true }]
        : []),
      { header: 'Total S/', wch: 12, get: (f) => f.total, total: true },
    ];

    if (formato === 'excel') {
      // Pedido del cliente: en el Excel cada producto va en su propia fila. Los
      // datos de la venta (fecha, documento, cliente, etc.) se repiten en cada
      // fila del producto, y "Total Unid." / "Total S/" muestran los totales de
      // la venta completa, también repetidos. El TOTAL al pie sigue sumando una
      // sola vez por venta, así que no se infla por la repetición.
      // Si el usuario ocultó la columna Productos, se mantiene una fila por venta.
      type Fila = (typeof filas)[number];
      type ColExcel = Omit<ColDef, 'get'> & {
        get: (f: Fila, producto: string) => any;
      };
      const explotarPorProducto = columnasExport.some(
        (c) => c.header === 'Productos',
      );
      const columnasExcel: ColExcel[] = [];
      for (const col of columnasExport) {
        if (col.header === 'Productos') {
          columnasExcel.push({ ...col, get: (_f, producto) => producto });
          continue;
        }
        if (col.total) {
          columnasExcel.push({
            header: 'Total Unid.',
            wch: 12,
            get: (f) => f.totalUnidades,
          });
        }
        columnasExcel.push({ ...col, get: (f) => col.get(f) });
      }

      const headers = columnasExcel.map((c) => c.header);
      const rows = filas.flatMap((f) => {
        const productos =
          explotarPorProducto && f.lineasProducto.length
            ? f.lineasProducto
            : [f.productos];
        return productos.map((p) => columnasExcel.map((c) => c.get(f, p)));
      });
      // Fila TOTAL alineada bajo la columna de total; la etiqueta va a la
      // izquierda de "Total Unid." para no confundirla con las unidades.
      const idxTotal = columnasExcel.findIndex((c) => c.total);
      const totalRow = columnasExcel.map((c, i) =>
        c.total ? totalGeneral : i === idxTotal - 2 ? 'TOTAL (sin anulados)' : '',
      );
      const aoa = [
        [
          `${empresa?.nombreComercial || empresa?.razonSocial || ''} — ${tituloTipo} del ${rango}`,
        ],
        [],
        headers,
        ...rows,
        [],
        totalRow,
      ];
      // Se usa XLSXStyle (no XLSX) porque la edición community descarta `cell.s`
      // al escribir y necesitamos wrapText en la columna Productos.
      const ws = XLSXStyle.utils.aoa_to_sheet(aoa);
      ws['!cols'] = columnasExcel.map((c) => ({ wch: c.wch }));

      // Las filas de datos arrancan después de [título, línea vacía, cabeceras].
      const PRIMERA_FILA_DATOS = 3;

      // OJO: no se fija alto de fila a propósito. Un alto explícito se escribe
      // como customHeight="1", lo que DESACTIVA el autoajuste de Excel y recorta
      // el contenido: los nombres largos de producto ocupan varias líneas
      // visuales por el ajuste de palabra, no solo una por cada '\n'. Sin alto,
      // Excel calcula solo cuántas líneas necesita y se ve el producto completo.
      rows.forEach((_fila, i) => {
        const r = PRIMERA_FILA_DATOS + i;
        columnasExcel.forEach((colDef, c) => {
          const celda = ws[XLSXStyle.utils.encode_cell({ r, c })];
          if (!celda) return;
          // Alineación arriba en toda la fila: si una celda crece por el wrap,
          // el resto no queda flotando abajo.
          celda.s = {
            alignment: {
              vertical: 'top',
              ...(colDef.wrap ? { wrapText: true } : {}),
            },
          };
        });
      });

      const wb = XLSXStyle.utils.book_new();
      XLSXStyle.utils.book_append_sheet(wb, ws, tituloTipo.slice(0, 31));
      const buffer = XLSXStyle.write(wb, {
        type: 'buffer',
        bookType: 'xlsx',
      }) as Buffer;
      return {
        buffer,
        filename: `${baseNombre}.xlsx`,
        contentType:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }

    // PDF resumen imprimible (tabla)
    const esc = (s: string) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    // Mismas columnas que el Excel (respeta la configuración del usuario).
    const filasHtml = filas
      .map(
        (f) => `
        <tr${f.anulado ? ' style="color:#b91c1c;text-decoration:line-through;"' : ''}>
          ${columnasExport
            .map((c) =>
              c.total
                ? `<td class="num">${Number(c.get(f)).toFixed(2)}</td>`
                : `<td>${esc(String(c.get(f) ?? '')).replace(/\n/g, '<br>')}</td>`,
            )
            .join('')}
        </tr>`,
      )
      .join('');
    const theadHtml = columnasExport
      .map((c) =>
        c.total
          ? `<th class="num">${esc(c.header)}</th>`
          : `<th>${esc(c.header)}</th>`,
      )
      .join('');
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      * { font-family: Arial, Helvetica, sans-serif; box-sizing: border-box; }
      body { margin: 24px; color: #111827; font-size: 11px; }
      h1 { font-size: 16px; margin: 0 0 2px; }
      .sub { color: #6b7280; margin-bottom: 14px; }
      table { width: 100%; border-collapse: collapse; }
      th { background: #f3f4f6; text-align: left; padding: 6px 8px; border-bottom: 2px solid #d1d5db; font-size: 10px; text-transform: uppercase; }
      td { padding: 5px 8px; border-bottom: 1px solid #e5e7eb; }
      .num { text-align: right; white-space: nowrap; }
      tfoot td { font-weight: bold; border-top: 2px solid #111827; font-size: 12px; }
    </style></head><body>
      <h1>${esc(empresa?.nombreComercial || empresa?.razonSocial || '')} — ${esc(tituloTipo)}</h1>
      <div class="sub">RUC ${esc(empresa?.ruc || '')} · Periodo: ${esc(rango)} · ${filas.length} documento(s) · Generado: ${fmtFecha(new Date())}</div>
      <table>
        <thead><tr>${theadHtml}</tr></thead>
        <tbody>${filasHtml}</tbody>
        <tfoot><tr><td colspan="${columnasExport.length - 1}">TOTAL (sin anulados)</td><td class="num">S/ ${totalGeneral.toFixed(2)}</td></tr></tfoot>
      </table>
    </body></html>`;

    const buffer = await this.pdfGenerator.generarPdfDesdeHtml(html);
    return {
      buffer,
      filename: `${baseNombre}.pdf`,
      contentType: 'application/pdf',
    };
  }
}
