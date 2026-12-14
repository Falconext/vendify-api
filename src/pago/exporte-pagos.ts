/**
 * Tabla del exporte de Pagos (Excel/PDF): las mismas filas y columnas que el
 * historial de pagos en pantalla. Solo arma la tabla; el archivo lo hace
 * `common/export/exportar-tabla`.
 */
import type { ColumnaExport, TablaExport } from '../common/export/exportar-tabla';

const DIRIGIDO: Record<string, string> = {
  ADMINISTRADOR: 'Administrador',
  EMPRESA: 'Empresa',
  VENDEDOR: 'Vendedor',
};

export const COLUMNAS_PAGOS: ColumnaExport[] = [
  { clave: 'fecha', titulo: 'Fecha', ancho: 17, tipo: 'fechaHora' },
  { clave: 'documento', titulo: 'Comprobante', ancho: 16 },
  { clave: 'cliente', titulo: 'Cliente', ancho: 32 },
  { clave: 'docCliente', titulo: 'Doc. cliente', ancho: 13 },
  { clave: 'medioPago', titulo: 'Medio de pago', ancho: 15 },
  { clave: 'referencia', titulo: 'N° operación', ancho: 16 },
  { clave: 'dirigidoA', titulo: 'Dirigido a', ancho: 14 },
  { clave: 'vendedor', titulo: 'Vendedor', ancho: 18 },
  { clave: 'registro', titulo: 'Registró', ancho: 18 },
  { clave: 'observacion', titulo: 'Observación', ancho: 26 },
  { clave: 'monto', titulo: 'Monto S/', ancho: 12, tipo: 'moneda' },
];

export interface FiltrosPagosExport {
  fechaInicio?: string;
  fechaFin?: string;
  medioPago?: string;
  search?: string;
}

/** Rango y filtros, en una línea, para la cabecera del archivo. */
export function subtituloPagos(f: FiltrosPagosExport): string {
  return [
    f.fechaInicio || f.fechaFin ? `Del ${f.fechaInicio || '—'} al ${f.fechaFin || '—'}` : 'Todas las fechas',
    f.medioPago ? `Medio de pago: ${f.medioPago.toUpperCase()}` : '',
    f.search?.trim() ? `Búsqueda: "${f.search.trim()}"` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function tablaPagos(pagos: any[], filtros: FiltrosPagosExport = {}): TablaExport {
  const filas = pagos.map((p) => {
    const c = p.comprobante;
    return {
      fecha: p.fecha,
      documento: c ? `${c.serie}-${String(c.correlativo).padStart(8, '0')}` : '',
      cliente: c?.cliente?.nombre ?? '',
      docCliente: c?.cliente?.nroDoc ?? '',
      medioPago: p.medioPago ?? '',
      referencia: p.referencia ? String(p.referencia).toUpperCase() : '',
      dirigidoA: p.dirigidoA ? (DIRIGIDO[p.dirigidoA] ?? p.dirigidoA) : '',
      vendedor: p.vendedorNombre ?? '',
      registro: p.usuario?.nombre ?? '',
      observacion: p.observacion ?? '',
      monto: Number(p.monto ?? 0),
    };
  });
  return {
    titulo: 'Historial de pagos',
    subtitulo: subtituloPagos(filtros),
    hoja: 'Pagos',
    columnas: COLUMNAS_PAGOS,
    filas,
    totales: { monto: filas.reduce((s, f) => s + f.monto, 0) },
  };
}
