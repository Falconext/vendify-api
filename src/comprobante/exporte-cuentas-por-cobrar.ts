/**
 * Tabla del exporte de Cuentas por cobrar (Excel/PDF).
 *
 * La pantalla filtra por cliente y por vencimiento en el navegador (el listado
 * no los conoce), así que el exporte los aplica acá con la misma regla sobre el
 * mismo resultado de `cuentasPorCobrar`: sale lo que se ve.
 */
import type { ColumnaExport, TablaExport } from '../common/export/exportar-tabla';

const TIPO: Record<string, string> = {
  '01': 'Factura',
  '03': 'Boleta',
  '08': 'Nota de débito',
  TICKET: 'Ticket',
  NV: 'Nota de venta',
  RH: 'Recibo por honorarios',
  CP: 'Comprobante de pago',
  OT: 'Orden de trabajo',
};
const ESTADO: Record<string, string> = {
  PAGO_PARCIAL: 'Pago parcial',
  PENDIENTE_PAGO: 'Pendiente de pago',
};
const SITUACION: Record<string, string> = {
  VENCIDO: 'Vencido',
  POR_VENCER: 'Por vencer',
  AL_DIA: 'Al día',
};

export const SITUACIONES_COBRO = ['VENCIDO', 'POR_VENCER', 'AL_DIA'];

export interface FiltrosCxcExport {
  search?: string;
  fechaInicio?: string;
  fechaFin?: string;
  estadoPago?: string;
  /** Filtros de pantalla (los aplica el navegador en la lista). */
  clienteId?: number;
  vencimiento?: string;
}

/** Los dos filtros que la lista aplica en el navegador. */
export function filtrarCuentasPorCobrar<T extends { cliente?: { id?: number } | null; vencimiento?: { situacion?: string } }>(
  cuentas: T[],
  f: Pick<FiltrosCxcExport, 'clienteId' | 'vencimiento'>,
): T[] {
  const clienteId = Number(f.clienteId);
  const situacion = SITUACIONES_COBRO.includes(String(f.vencimiento)) ? String(f.vencimiento) : '';
  return cuentas.filter(
    (c) =>
      (!(clienteId > 0) || c.cliente?.id === clienteId) &&
      (!situacion || c.vencimiento?.situacion === situacion),
  );
}

/** "Vence en 5 días" / "12 días de atraso" / "Vence hoy". */
export function textoDias(dias: number): string {
  if (!Number.isFinite(dias)) return '';
  if (dias === 0) return 'Vence hoy';
  const n = Math.abs(dias);
  return dias < 0 ? `${n} día${n === 1 ? '' : 's'} de atraso` : `Vence en ${n} día${n === 1 ? '' : 's'}`;
}

export function tablaCuentasPorCobrar(cuentas: any[], filtros: FiltrosCxcExport = {}): TablaExport {
  const visibles = filtrarCuentasPorCobrar(cuentas, filtros);
  // PEN y USD no se suman en un mismo total: con dos monedas va una columna
  // "Moneda" y no se pone fila TOTAL.
  const monedas = new Set(visibles.map((c) => String(c.tipoMoneda || 'PEN').toUpperCase()));
  const unaMoneda = monedas.size <= 1;
  const moneda = [...monedas][0] ?? 'PEN';
  const simbolo = moneda === 'USD' ? 'US$' : 'S/';

  const filas = visibles.map((c) => ({
    fecha: c.fechaEmision,
    documento: `${c.serie}-${String(c.correlativo).padStart(8, '0')}`.toUpperCase(),
    tipo: TIPO[c.tipoDoc] ?? c.comprobante ?? c.tipoDoc,
    cliente: c.cliente?.nombre ?? 'Sin cliente',
    docCliente: c.cliente?.nroDoc ?? '',
    celular: c.cliente?.telefono ?? '',
    vendedor: c.vendedorCampoNombre ?? c.usuario?.nombre ?? '',
    sede: c.sede?.nombre ?? '',
    moneda: String(c.tipoMoneda || 'PEN').toUpperCase(),
    total: Number(c.mtoImpVenta ?? 0),
    saldo: Number(c.saldo ?? 0),
    vence: c.vencimiento?.fecha ?? '',
    plazo: c.vencimiento ? textoDias(Number(c.vencimiento.dias)) : '',
    situacion: SITUACION[c.vencimiento?.situacion] ?? '',
    estado: ESTADO[c.estadoPago] ?? c.estadoPago ?? '',
  }));

  const columnas: ColumnaExport[] = [
    { clave: 'fecha', titulo: 'Emisión', ancho: 11, tipo: 'fecha' },
    { clave: 'documento', titulo: 'Comprobante', ancho: 16 },
    { clave: 'tipo', titulo: 'Tipo', ancho: 15 },
    { clave: 'cliente', titulo: 'Cliente', ancho: 30 },
    { clave: 'docCliente', titulo: 'RUC / DNI', ancho: 13 },
    { clave: 'celular', titulo: 'Celular', ancho: 12 },
    { clave: 'vendedor', titulo: 'Vendedor', ancho: 16 },
    { clave: 'vence', titulo: 'Vence', ancho: 11, tipo: 'fecha' },
    { clave: 'plazo', titulo: 'Plazo', ancho: 17 },
    { clave: 'situacion', titulo: 'Situación', ancho: 11 },
    { clave: 'estado', titulo: 'Estado', ancho: 16 },
    ...(unaMoneda ? [] : [{ clave: 'moneda', titulo: 'Moneda', ancho: 8 } as ColumnaExport]),
    { clave: 'total', titulo: unaMoneda ? `Total ${simbolo}` : 'Total', ancho: 12, tipo: 'moneda' },
    { clave: 'saldo', titulo: unaMoneda ? `Saldo ${simbolo}` : 'Saldo', ancho: 12, tipo: 'moneda' },
  ];

  const subtitulo = [
    filtros.fechaInicio || filtros.fechaFin
      ? `Emitidos del ${filtros.fechaInicio || '—'} al ${filtros.fechaFin || '—'}`
      : 'Todas las fechas',
    ESTADO[String(filtros.estadoPago)] ? `Estado: ${ESTADO[String(filtros.estadoPago)]}` : '',
    SITUACION[String(filtros.vencimiento)] ? `Vencimiento: ${SITUACION[String(filtros.vencimiento)]}` : '',
    Number(filtros.clienteId) > 0 && visibles[0]?.cliente?.nombre ? `Cliente: ${visibles[0].cliente.nombre}` : '',
    filtros.search?.trim() ? `Búsqueda: "${filtros.search.trim()}"` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    titulo: 'Cuentas por cobrar',
    subtitulo,
    hoja: 'Cuentas por cobrar',
    columnas,
    filas,
    ...(unaMoneda
      ? {
          totales: {
            total: filas.reduce((s, f) => s + f.total, 0),
            saldo: filas.reduce((s, f) => s + f.saldo, 0),
          },
        }
      : {}),
  };
}
