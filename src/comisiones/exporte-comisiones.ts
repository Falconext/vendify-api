/**
 * Tablas del exporte de comisiones (Excel/PDF): resumen por vendedor y detalle
 * por línea. Solo ARMA tablas con lo que ya calculó el servicio: acá no se
 * calcula ni se recalcula ninguna comisión.
 */
import type { ColumnaExport, TablaExport } from '../common/export/exportar-tabla';

const TIPO: Record<string, string> = {
  '01': 'Factura',
  '03': 'Boleta',
  NV: 'Nota de venta',
  NP: 'Nota de pedido',
  TICKET: 'Ticket',
};
const ESTADO: Record<string, string> = { PAGADO: 'Pagado', PENDIENTE: 'Pendiente' };

export interface PeriodoComisiones {
  mes?: number | null;
  anio?: number | null;
  fechaInicio?: string | null;
  fechaFin?: string | null;
}

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Setiembre', 'Octubre', 'Noviembre', 'Diciembre'];

/** "Del 2026-11-01 al 2026-11-15" o "Noviembre 2026". */
export function etiquetaPeriodo(p: PeriodoComisiones): string {
  if (p.fechaInicio && p.fechaFin) {
    return p.fechaInicio === p.fechaFin ? `Día ${p.fechaInicio}` : `Del ${p.fechaInicio} al ${p.fechaFin}`;
  }
  const mes = Number(p.mes);
  return mes >= 1 && mes <= 12 ? `${MESES[mes - 1]} ${p.anio ?? ''}`.trim() : '';
}

/** Para el nombre del archivo: `2026-11-01_a_2026-11-15` o `2026-11`. */
export function sufijoPeriodo(p: PeriodoComisiones): string {
  if (p.fechaInicio && p.fechaFin) return `${p.fechaInicio}_a_${p.fechaFin}`;
  return `${p.anio ?? ''}-${String(p.mes ?? '').padStart(2, '0')}`;
}

const COLUMNAS_DETALLE: ColumnaExport[] = [
  { clave: 'fecha', titulo: 'Fecha venta', ancho: 12, tipo: 'fecha' },
  { clave: 'comprobante', titulo: 'Comprobante', ancho: 16 },
  { clave: 'tipo', titulo: 'Tipo', ancho: 13 },
  { clave: 'producto', titulo: 'Producto / concepto', ancho: 40 },
  { clave: 'cantidad', titulo: 'Cant.', ancho: 8, tipo: 'numero' },
  { clave: 'totalVenta', titulo: 'Total venta S/', ancho: 14, tipo: 'moneda' },
  { clave: 'comision', titulo: 'Comisión S/', ancho: 13, tipo: 'moneda' },
  { clave: 'estado', titulo: 'Estado', ancho: 11 },
];

const filaDetalle = (c: any, vendedor?: { nombre?: string; dni?: string | null }) => ({
  vendedor: vendedor?.nombre ?? '',
  dni: vendedor?.dni ?? '',
  fecha: c.comprobante?.fechaEmision,
  comprobante: c.comprobante
    ? `${c.comprobante.serie}-${String(c.comprobante.correlativo).padStart(8, '0')}`
    : '',
  tipo: TIPO[c.comprobante?.tipoDoc] ?? c.comprobante?.tipoDoc ?? '',
  producto: c.descripcion ?? c.motivo ?? '',
  cantidad: Number(c.cantidad ?? 0),
  totalVenta: Number(c.comprobante?.mtoImpVenta ?? 0),
  comision: Number(c.montoComision ?? 0),
  estado: ESTADO[c.estado] ?? c.estado ?? '',
});

const suma = (filas: Array<{ comision: number }>) => filas.reduce((s, f) => s + f.comision, 0);

/**
 * "Comisiones del equipo": resumen por vendedor + detalle. `vendedorId` es el
 * filtro de vendedor de la pantalla.
 */
export function tablasComisionesEquipo(
  resumen: PeriodoComisiones & { vendedores?: any[] },
  vendedorId?: number | null,
): { resumen: TablaExport; detalle: TablaExport } {
  const vendedores = (resumen.vendedores ?? []).filter(
    (v) => (!vendedorId || v.vendedor?.id === vendedorId) && (v.comisiones?.length ?? 0) > 0,
  );
  const periodo = etiquetaPeriodo(resumen);
  const subtitulo = [periodo, vendedorId && vendedores[0] ? `Vendedor: ${vendedores[0].vendedor.nombre}` : '']
    .filter(Boolean)
    .join(' · ');
  const filasResumen = vendedores.map((v) => ({
    vendedor: v.vendedor?.nombre ?? '',
    dni: v.vendedor?.dni ?? '',
    lineas: Number(v.cantidadVentas ?? 0),
    total: Number(v.totalComision ?? 0),
    pagado: Number(v.totalPagado ?? 0),
    pendiente: Number(v.totalPendiente ?? 0),
  }));
  const filasDetalle = vendedores.flatMap((v) =>
    (v.comisiones ?? []).map((c: any) => filaDetalle(c, v.vendedor)),
  );
  return {
    resumen: {
      titulo: 'Comisiones del equipo',
      subtitulo,
      hoja: 'Por vendedor',
      columnas: [
        { clave: 'vendedor', titulo: 'Vendedor', ancho: 30 },
        { clave: 'dni', titulo: 'DNI', ancho: 11 },
        { clave: 'lineas', titulo: 'Líneas con comisión', ancho: 18, tipo: 'numero' },
        { clave: 'total', titulo: 'Comisión S/', ancho: 14, tipo: 'moneda' },
        { clave: 'pagado', titulo: 'Pagado S/', ancho: 13, tipo: 'moneda' },
        { clave: 'pendiente', titulo: 'Pendiente S/', ancho: 14, tipo: 'moneda' },
      ],
      filas: filasResumen,
      totales: {
        lineas: filasResumen.reduce((s, f) => s + f.lineas, 0),
        total: filasResumen.reduce((s, f) => s + f.total, 0),
        pagado: filasResumen.reduce((s, f) => s + f.pagado, 0),
        pendiente: filasResumen.reduce((s, f) => s + f.pendiente, 0),
      },
    },
    detalle: {
      titulo: 'Detalle de comisiones',
      subtitulo,
      hoja: 'Detalle',
      columnas: [
        { clave: 'vendedor', titulo: 'Vendedor', ancho: 26 },
        { clave: 'dni', titulo: 'DNI', ancho: 11 },
        ...COLUMNAS_DETALLE,
      ],
      filas: filasDetalle,
      totales: { comision: suma(filasDetalle) },
    },
  };
}

/** "Mis comisiones" (o las de un vendedor): solo el detalle, con sus totales. */
export function tablaComisionesVendedor(
  datos: PeriodoComisiones & { totalPagado?: number; totalPendiente?: number; comisiones?: any[] },
  vendedor?: string | null,
): TablaExport {
  const filas = (datos.comisiones ?? []).map((c) => filaDetalle(c));
  return {
    titulo: vendedor ? `Comisiones de ${vendedor}` : 'Mis comisiones',
    subtitulo: [
      etiquetaPeriodo(datos),
      `Pagado: S/ ${Number(datos.totalPagado ?? 0).toFixed(2)}`,
      `Pendiente: S/ ${Number(datos.totalPendiente ?? 0).toFixed(2)}`,
    ]
      .filter(Boolean)
      .join(' · '),
    hoja: 'Comisiones',
    columnas: COLUMNAS_DETALLE,
    filas,
    totales: { comision: suma(filas) },
  };
}
