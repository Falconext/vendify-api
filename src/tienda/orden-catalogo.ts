/**
 * Orden del catálogo de la tienda virtual (`GET /public/store/:slug/products?sort=`).
 *
 * El orden se aplica en el servidor sobre TODO el catálogo filtrado, no sobre
 * la página cargada: así "Cargar más" sigue el mismo orden. Cada orden termina
 * desempatando por id para que una página nunca repita ni salte productos.
 *
 *   relevancia   (por defecto) destacados primero, luego por nombre
 *   precio_asc   precio que ve el comprador (oferta vigente o regular)
 *   precio_desc
 *   nuevos       los últimos creados primero
 *   nombre_asc
 *   mas_vendidos unidades vendidas en los últimos 90 días (comprobantes no
 *                anulados), sumando las de sus variantes
 *
 * Un valor desconocido cae a `relevancia`: un enlace viejo o mal escrito no
 * debe romper la tienda.
 */

export const SORTS_CATALOGO = [
  'relevancia',
  'precio_asc',
  'precio_desc',
  'nuevos',
  'nombre_asc',
  'mas_vendidos',
] as const;

export type SortCatalogo = (typeof SORTS_CATALOGO)[number];

/** Nombres que ya usan las plantillas en la URL (`?sort=price-asc`, …). */
const ALIAS: Record<string, SortCatalogo> = {
  relevance: 'relevancia',
  'price-asc': 'precio_asc',
  'price-desc': 'precio_desc',
  'name-asc': 'nombre_asc',
  new: 'nuevos',
  newest: 'nuevos',
  novedades: 'nuevos',
  'best-sellers': 'mas_vendidos',
  bestsellers: 'mas_vendidos',
};

export function normalizarSortCatalogo(valor: unknown): SortCatalogo {
  if (typeof valor !== 'string') return 'relevancia';
  const v = valor.trim().toLowerCase();
  if ((SORTS_CATALOGO as readonly string[]).includes(v))
    return v as SortCatalogo;
  // hasOwn: `__proto__`/`constructor` no son alias.
  return Object.prototype.hasOwnProperty.call(ALIAS, v)
    ? ALIAS[v]
    : 'relevancia';
}

/** `enStock=true|1`: solo productos con stock que la tienda puede vender. */
export function parseEnStock(valor: unknown): boolean {
  if (typeof valor !== 'string') return valor === true;
  const v = valor.trim().toLowerCase();
  return v === 'true' || v === '1';
}

/** Días de ventas que cuentan para "Más vendidos". */
export const DIAS_MAS_VENDIDOS = 90;

export interface CandidatoCatalogo {
  id: number;
  descripcion?: string | null;
  precioUnitario?: unknown;
  precioOferta?: unknown;
  fechaInicioOferta?: Date | string | null;
  fechaFinOferta?: Date | string | null;
  creadoEn?: Date | string | null;
  destacado?: boolean | null;
}

const fecha = (v: unknown): Date | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Precio que ve el comprador. Misma regla que la tienda (frontend
 * templates/shared/pricing.ts): la oferta cuenta si es > 0, menor al precio
 * regular y está dentro de sus fechas (ambas opcionales).
 */
export function precioComprador(
  p: CandidatoCatalogo,
  ahora = new Date(),
): number {
  const regular = Number(p.precioUnitario ?? 0) || 0;
  if (p.precioOferta == null) return regular;
  const oferta = Number(p.precioOferta);
  if (!(oferta > 0) || !(oferta < regular)) return regular;
  const inicio = fecha(p.fechaInicioOferta);
  const fin = fecha(p.fechaFinOferta);
  if (inicio && inicio > ahora) return regular;
  if (fin && fin < ahora) return regular;
  return oferta;
}

const nombre = (p: CandidatoCatalogo) => String(p.descripcion ?? '');
const comparaNombre = (a: CandidatoCatalogo, b: CandidatoCatalogo) =>
  nombre(a).localeCompare(nombre(b), 'es', {
    sensitivity: 'base',
    numeric: true,
  });
const tiempo = (v: unknown) => fecha(v)?.getTime() ?? 0;

/**
 * Ordena en memoria (no muta). `ventas`: unidades por id de producto, solo
 * para `mas_vendidos`. Siempre desempata por id ascendente (en `nuevos`,
 * descendente: el id también es el orden de creación).
 */
export function ordenarCatalogo<T extends CandidatoCatalogo>(
  productos: readonly T[],
  sort: SortCatalogo,
  opciones: { ventas?: Map<number, number>; ahora?: Date } = {},
): T[] {
  const ahora = opciones.ahora ?? new Date();
  const ventas = opciones.ventas ?? new Map<number, number>();
  const precios = new Map<number, number>();
  const precio = (p: T) => {
    let v = precios.get(p.id);
    if (v === undefined) {
      v = precioComprador(p, ahora);
      precios.set(p.id, v);
    }
    return v;
  };
  const porId = (a: T, b: T) => a.id - b.id;
  const comparadores: Record<SortCatalogo, (a: T, b: T) => number> = {
    relevancia: (a, b) =>
      Number(!!b.destacado) - Number(!!a.destacado) ||
      comparaNombre(a, b) ||
      porId(a, b),
    precio_asc: (a, b) =>
      precio(a) - precio(b) || comparaNombre(a, b) || porId(a, b),
    precio_desc: (a, b) =>
      precio(b) - precio(a) || comparaNombre(a, b) || porId(a, b),
    nuevos: (a, b) => tiempo(b.creadoEn) - tiempo(a.creadoEn) || b.id - a.id,
    nombre_asc: (a, b) => comparaNombre(a, b) || porId(a, b),
    mas_vendidos: (a, b) =>
      (ventas.get(b.id) ?? 0) - (ventas.get(a.id) ?? 0) ||
      Number(!!b.destacado) - Number(!!a.destacado) ||
      comparaNombre(a, b) ||
      porId(a, b),
  };
  return [...productos].sort(comparadores[sort]);
}

/**
 * Orden que Prisma puede hacer en la base sin cargar todo el catálogo. Los
 * demás (precio con oferta vigente, más vendidos) se ordenan en memoria.
 */
export function ordenEnBase(
  sort: SortCatalogo,
): Array<Record<string, 'asc' | 'desc'>> | null {
  switch (sort) {
    case 'relevancia':
      return [{ destacado: 'desc' }, { descripcion: 'asc' }, { id: 'asc' }];
    case 'nombre_asc':
      return [{ descripcion: 'asc' }, { id: 'asc' }];
    case 'nuevos':
      return [{ creadoEn: 'desc' }, { id: 'desc' }];
    default:
      return null;
  }
}

/** Tipos que no son una venta (o la corrigen) para "Más vendidos". */
export const TIPOS_NO_VENTA = ['07', '08', 'COT', 'OT'];

/** Notas que, ya convertidas a boleta/factura, cuentan por su formal (dashboard). */
export const TIPOS_INFORMALES = ['NP', 'OT', 'COT', 'TICKET', 'NV', 'RH', 'CP'];
