/**
 * Precio que ve el comprador en la tienda virtual. Fuente única en el servidor
 * para todo lo que tiene que cuadrar con lo que muestra la tienda: las líneas
 * del pedido (y con ellas el cupón, el cobro con tarjeta y la nota de venta),
 * el orden por precio y el filtro/rango de precios del catálogo.
 *
 * Es la misma regla que la tienda (frontend templates/shared/pricing.ts,
 * `getProductPricing`): la oferta cuenta si es > 0, menor al precio regular y
 * está dentro de sus fechas (ambas opcionales). Las fechas llegan a la tienda
 * como instantes ISO y se comparan como instantes, así que el resultado no
 * depende de la zona horaria de quien compra ni del servidor.
 *
 * Lo que la tienda NO aplica tampoco se aplica acá (si no, el cobro dejaría de
 * coincidir con lo que se mostró):
 *   - variantes: la API pública solo expone su `precioUnitario` y la tienda
 *     cobra ese (no hereda la oferta del padre ni muestra una propia);
 *   - presentaciones: `precioPaquete` o, sin él, el unitario REGULAR × unidades
 *     (ver `precioDePresentacion` en tienda.service);
 *   - precio de sede y listas de precio: la tienda muestra el precio general.
 */

export interface PrecioConOferta {
  precioUnitario?: unknown;
  precioOferta?: unknown;
  fechaInicioOferta?: Date | string | null;
  fechaFinOferta?: Date | string | null;
}

const fecha = (v: unknown): Date | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * ¿La oferta está dentro de sus fechas? Ambas son opcionales. Es la regla de
 * vigencia de la tienda, el SEO, el ERP y el piso de precio del cajero.
 */
export function ofertaEnFechas(
  inicioOferta: unknown,
  finOferta: unknown,
  ahora = new Date(),
): boolean {
  const inicio = fecha(inicioOferta);
  const fin = fecha(finOferta);
  if (inicio && inicio > ahora) return false;
  if (fin && fin < ahora) return false;
  return true;
}

/** La oferta de `p` está vigente en `ahora` y es una rebaja real. */
export function ofertaVigente(p: PrecioConOferta, ahora = new Date()): boolean {
  const regular = Number(p.precioUnitario ?? 0) || 0;
  if (p.precioOferta == null) return false;
  const oferta = Number(p.precioOferta);
  if (!(oferta > 0) || !(oferta < regular)) return false;
  return ofertaEnFechas(p.fechaInicioOferta, p.fechaFinOferta, ahora);
}

/** Oferta vigente o, si no la hay, el precio regular. */
export function precioComprador(p: PrecioConOferta, ahora = new Date()): number {
  return ofertaVigente(p, ahora)
    ? Number(p.precioOferta)
    : Number(p.precioUnitario ?? 0) || 0;
}

/**
 * Unitario de una línea del pedido antes de elegir presentación: el producto
 * con su oferta vigente; una variante, a su propio precio (lo que muestra la
 * tienda al elegirla).
 */
export function precioLineaTienda(
  producto: PrecioConOferta,
  opciones: { esVariante: boolean },
  ahora = new Date(),
): number {
  return opciones.esVariante
    ? Number(producto.precioUnitario ?? 0) || 0
    : precioComprador(producto, ahora);
}

/** El precio que ve el comprador está dentro de [min, max] (ambos opcionales). */
export function precioEnRango(
  precio: number,
  rango: { min?: number; max?: number },
): boolean {
  if (rango.min != null && Number.isFinite(rango.min) && precio < rango.min) return false;
  if (rango.max != null && Number.isFinite(rango.max) && precio > rango.max) return false;
  return true;
}
