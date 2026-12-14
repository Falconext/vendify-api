/**
 * Filtros del listado de comprobantes que también usa su exporte.
 *
 * Estaban escritos dentro de `listar`, y el exporte (`exportar-resumen`) armaba
 * su propio `where` sin ellos: uno buscaba "ana" en pantalla, exportaba, y el
 * Excel salía con todas las notas del mes. Acá viven una sola vez, para que
 * lista y exporte no puedan divergir.
 */
import { EstadoSunat } from '@prisma/client';
import { NOTA_SIN_CONVERTIR } from './convertidos';

/**
 * Búsqueda por serie, correlativo o cliente (documento, nombre o celular).
 * Devuelve la lista de alternativas para un `OR`; vacía si no hay búsqueda.
 */
export function alternativasBusquedaComprobante(search?: string | null): any[] {
  const texto = String(search ?? '').trim();
  if (!texto) return [];
  return [
    { serie: { contains: texto, mode: 'insensitive' } },
    ...(Number.isNaN(+texto) ? [] : [{ correlativo: parseInt(texto, 10) }]),
    { cliente: { nroDoc: { contains: texto, mode: 'insensitive' } } },
    { cliente: { nombre: { contains: texto, mode: 'insensitive' } } },
    // Empresas que registran clientes solo con celular (WhatsApp).
    { cliente: { telefono: { contains: texto } } },
  ];
}

/**
 * "Pedidos sin convertir": notas de pedido vigentes que todavía no pasaron a
 * nota de venta, boleta ni factura. Es el mismo criterio con que la lista
 * pinta "CONVERTIDA" (cualquier derivado, o facturada junto con otras) y con
 * que se calcula lo comprometido en pedidos.
 */
export const PEDIDOS_SIN_CONVERTIR = {
  tipoDoc: 'NP',
  estadoEnvioSunat: { not: EstadoSunat.ANULADO },
  ...NOTA_SIN_CONVERTIR,
};

/** `?sinConvertir=true` (llega como texto por query o como booleano por body). */
export const pideSinConvertir = (valor: unknown): boolean =>
  valor === true || String(valor ?? '').toLowerCase() === 'true';

/** Tope de comprobantes de un exporte por ids (lo que hay en pantalla). */
export const MAX_IDS_EXPORT = 5000;

/**
 * Ids de comprobante de un exporte: acepta el CSV de la query (`1,2,3`) o el
 * arreglo del body. Descarta lo que no sea un entero positivo y los repetidos.
 */
export function idsDeExport(valor: unknown, tope: number = MAX_IDS_EXPORT): number[] {
  const crudos: unknown[] = Array.isArray(valor)
    ? valor
    : String(valor ?? '').split(',');
  const ids = new Set<number>();
  for (const c of crudos) {
    const n = typeof c === 'number' ? c : Number(String(c).trim());
    if (Number.isInteger(n) && n > 0) ids.add(n);
    if (ids.size >= tope) break;
  }
  return [...ids];
}

/**
 * Línea de filtros que escribe el navegador para la cabecera del archivo
 * ("Pestaña: Con despacho · Búsqueda: ana"). Es texto libre del cliente: se
 * limpia y se acorta; el HTML del PDF lo escapa aparte.
 */
export function limpiarDescripcionFiltros(valor: unknown): string {
  return String(valor ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}
