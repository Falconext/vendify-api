/**
 * Una línea a S/ 0 que no es gratuita (HENKO, 30-11: "2 BUFANDAS REGALO" a
 * S/ 0 con afectación 10). La nota de venta la acepta, pero SUNAT rechaza la
 * boleta o factura entera (3105, sin tributo en la línea) y el número queda
 * rechazado: reintentarlo da 1032. Se frena antes de numerar.
 *
 * Un regalo se emite marcado como gratuito (Catálogo 07: 11-16, 21, 31-37),
 * con su valor referencial, o se quita del comprobante.
 */

/** Gratuitas (Catálogo 07): su precio de venta es 0 y llevan tributo GRA. */
export const esAfectacionGratuita = (afectacion: number) =>
  (afectacion >= 11 && afectacion <= 16) || afectacion === 21 || (afectacion >= 31 && afectacion <= 37);

export interface LineaConValor {
  descripcion?: string | null;
  tipAfeIgv: number | string;
  mtoValorVenta: number | string;
}

/** Las líneas a S/ 0 que SUNAT rechazaría. */
export function lineasACero<T extends LineaConValor>(lineas: T[]): T[] {
  return lineas.filter(
    (l) => !esAfectacionGratuita(Number(l.tipAfeIgv)) && !(Math.round(Number(l.mtoValorVenta) * 100) > 0),
  );
}

export function mensajeLineasACero(lineas: LineaConValor[]): string {
  const nombres = lineas.map((l) => String(l.descripcion ?? '').trim()).filter(Boolean);
  return (
    `SUNAT no acepta productos a S/ 0 en una boleta o factura${nombres.length ? `: ${nombres.join(', ')}` : ''}. ` +
    'Quítalos o márcalos como gratuitos (regalo, bonificación) antes de emitir.'
  );
}

/**
 * Un regalo también necesita su valor (IRBA, 12-12: NV a S/ 0 de campaña →
 * boleta con los productos marcados "Gratuito – Publicidad" pero en S/ 0).
 * SUNAT pide el valor referencial de la línea gratuita para calcularle el
 * tributo GRA; en 0 rechaza con el mismo 3105 y quema el número.
 *
 * Si la línea llega en 0, se toma el precio del producto en el catálogo: no
 * se cobra igual, solo se declara cuánto vale.
 */
export function valorReferencialGratuito(precio: number, precioCatalogo: unknown): number {
  if (Number(precio) > 0) return Number(precio);
  const catalogo = Number(precioCatalogo);
  return catalogo > 0 ? catalogo : 0;
}

/** Las gratuitas que siguen sin valor referencial (ítem libre o producto sin precio). */
export function gratuitasSinValor<T extends LineaConValor>(lineas: T[]): T[] {
  return lineas.filter(
    (l) => esAfectacionGratuita(Number(l.tipAfeIgv)) && !(Math.round(Number(l.mtoValorVenta) * 100) > 0),
  );
}

export function mensajeGratuitasSinValor(lineas: LineaConValor[]): string {
  const nombres = lineas.map((l) => String(l.descripcion ?? '').trim()).filter(Boolean);
  return (
    `SUNAT pide el valor de los productos gratuitos${nombres.length ? `: ${nombres.join(', ')}` : ''}. ` +
    'Ponles su precio normal: al estar marcados como gratuitos no se cobran, solo se declara cuánto valen.'
  );
}
