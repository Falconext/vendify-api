/**
 * Tabla del exporte del ranking de vendedores (Excel/PDF). El buscador de la
 * pantalla filtra en el navegador por nombre o correo: acá se aplica igual.
 */
import type { TablaExport } from '../common/export/exportar-tabla';

export function filtrarRanking<T extends { usuario?: { nombre?: string | null; email?: string | null } | null }>(
  ranking: T[],
  buscar?: string,
): T[] {
  const q = String(buscar ?? '').trim().toLowerCase();
  if (!q) return ranking;
  return ranking.filter(
    (v) =>
      (v.usuario?.nombre ?? '').toLowerCase().includes(q) ||
      (v.usuario?.email ?? '').toLowerCase().includes(q),
  );
}

export function tablaRankingVendedores(
  ranking: any[],
  filtros: { fechaInicio: string; fechaFin: string; sede?: string | null; buscar?: string },
): TablaExport {
  const filas = filtrarRanking(ranking, filtros.buscar).map((v) => ({
    posicion: v.posicion,
    vendedor: v.usuario?.nombre ?? 'Usuario eliminado',
    email: v.usuario?.email ?? '',
    comprobantes: Number(v.numComprobantes ?? 0),
    total: Number(v.totalVentas ?? 0),
    ticket: Number(v.ticketPromedio ?? 0),
    anterior: Number(v.totalVentasPeriodoAnterior ?? 0),
    // Sin ventas en el periodo anterior no hay porcentaje que mostrar.
    crecimiento: v.crecimientoPct === null || v.crecimientoPct === undefined ? '' : Number(v.crecimientoPct),
  }));
  return {
    titulo: 'Ranking de vendedores',
    subtitulo: [
      `Del ${filtros.fechaInicio} al ${filtros.fechaFin}`,
      filtros.sede ? `Sede: ${filtros.sede}` : 'Todas las sedes',
      filtros.buscar?.trim() ? `Búsqueda: "${filtros.buscar.trim()}"` : '',
      'Boletas y facturas no anuladas',
    ]
      .filter(Boolean)
      .join(' · '),
    hoja: 'Ranking',
    columnas: [
      { clave: 'posicion', titulo: '#', ancho: 5, tipo: 'numero' },
      { clave: 'vendedor', titulo: 'Vendedor', ancho: 28 },
      { clave: 'email', titulo: 'Correo', ancho: 28 },
      { clave: 'comprobantes', titulo: 'Comprobantes', ancho: 13, tipo: 'numero' },
      { clave: 'total', titulo: 'Total vendido S/', ancho: 16, tipo: 'moneda' },
      { clave: 'ticket', titulo: 'Ticket promedio S/', ancho: 17, tipo: 'moneda' },
      { clave: 'anterior', titulo: 'Periodo anterior S/', ancho: 18, tipo: 'moneda' },
      { clave: 'crecimiento', titulo: 'Crecimiento %', ancho: 14, tipo: 'numero' },
    ],
    filas,
    totales: {
      comprobantes: filas.reduce((s, f) => s + f.comprobantes, 0),
      total: filas.reduce((s, f) => s + f.total, 0),
      anterior: filas.reduce((s, f) => s + f.anterior, 0),
    },
  };
}
