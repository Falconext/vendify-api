/**
 * Tablas del exporte de Finanzas › Clientes (Excel/PDF): el ranking de
 * clientes —con el mismo buscador de la pantalla, que filtra por nombre,
 * documento o ciudad— y las ciudades que más compran.
 */
import type { TablaExport } from '../common/export/exportar-tabla';

export function filtrarClientes<T extends { nombre: string; nroDoc?: string | null; ciudad: string }>(
  clientes: T[],
  buscar?: string,
): T[] {
  const q = String(buscar ?? '').trim().toLowerCase();
  if (!q) return clientes;
  return clientes.filter(
    (c) =>
      c.nombre.toLowerCase().includes(q) ||
      (c.nroDoc ?? '').includes(q) ||
      c.ciudad.toLowerCase().includes(q),
  );
}

export function tablasClientes(
  analisis: { periodo?: { label?: string }; clientes?: any[]; ciudades?: any[] },
  filtros: { sede?: string | null; buscar?: string } = {},
): { clientes: TablaExport; ciudades: TablaExport } {
  const periodo = [
    analisis.periodo?.label ? `Periodo: ${analisis.periodo.label}` : '',
    filtros.sede ? `Sede: ${filtros.sede}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const filasClientes = filtrarClientes(analisis.clientes ?? [], filtros.buscar).map((c, i) => ({
    posicion: i + 1,
    nombre: c.nombre,
    nroDoc: c.nroDoc ?? '',
    ciudad: c.ciudad,
    compras: Number(c.compras ?? 0),
    ingreso: Number(c.ingreso ?? 0),
    ticket: Number(c.ticketPromedio ?? 0),
    primera: c.primeraCompra,
    ultima: c.ultimaCompra,
    meses: Number(c.mesesActivos ?? 0),
    dias: c.diasDesdeUltima ?? '',
  }));
  const filasCiudades = (analisis.ciudades ?? []).map((c) => ({
    ciudad: c.ciudad,
    departamento: c.departamento ?? '',
    provincia: c.provincia ?? '',
    compras: Number(c.compras ?? 0),
    clientes: Number(c.clientes ?? 0),
    ingreso: Number(c.ingreso ?? 0),
    participacion: Number(c.participacion ?? 0),
  }));
  return {
    clientes: {
      titulo: 'Clientes que más compran',
      subtitulo: [periodo, filtros.buscar?.trim() ? `Búsqueda: "${filtros.buscar.trim()}"` : '']
        .filter(Boolean)
        .join(' · '),
      hoja: 'Clientes',
      columnas: [
        { clave: 'posicion', titulo: '#', ancho: 5, tipo: 'numero' },
        { clave: 'nombre', titulo: 'Cliente', ancho: 34 },
        { clave: 'nroDoc', titulo: 'RUC / DNI', ancho: 13 },
        { clave: 'ciudad', titulo: 'Ciudad', ancho: 20 },
        { clave: 'compras', titulo: 'Compras', ancho: 9, tipo: 'numero' },
        { clave: 'ingreso', titulo: 'Total comprado S/', ancho: 16, tipo: 'moneda' },
        { clave: 'ticket', titulo: 'Ticket promedio S/', ancho: 16, tipo: 'moneda' },
        { clave: 'primera', titulo: 'Primera compra', ancho: 13, tipo: 'fecha' },
        { clave: 'ultima', titulo: 'Última compra', ancho: 13, tipo: 'fecha' },
        { clave: 'meses', titulo: 'Meses activos', ancho: 12, tipo: 'numero' },
        { clave: 'dias', titulo: 'Días sin comprar', ancho: 14, tipo: 'numero' },
      ],
      filas: filasClientes,
      totales: {
        compras: filasClientes.reduce((s, f) => s + f.compras, 0),
        ingreso: filasClientes.reduce((s, f) => s + f.ingreso, 0),
      },
    },
    ciudades: {
      titulo: 'Ciudades que más compran',
      subtitulo: periodo,
      hoja: 'Ciudades',
      columnas: [
        { clave: 'ciudad', titulo: 'Ciudad', ancho: 26 },
        { clave: 'provincia', titulo: 'Provincia', ancho: 18 },
        { clave: 'departamento', titulo: 'Departamento', ancho: 18 },
        { clave: 'clientes', titulo: 'Clientes', ancho: 10, tipo: 'numero' },
        { clave: 'compras', titulo: 'Compras', ancho: 10, tipo: 'numero' },
        { clave: 'ingreso', titulo: 'Total S/', ancho: 14, tipo: 'moneda' },
        { clave: 'participacion', titulo: 'Participación %', ancho: 14, tipo: 'numero' },
      ],
      filas: filasCiudades,
      totales: {
        compras: filasCiudades.reduce((s, f) => s + f.compras, 0),
        ingreso: filasCiudades.reduce((s, f) => s + f.ingreso, 0),
      },
    },
  };
}
