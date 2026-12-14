/**
 * Peso bruto y bultos que se sugieren al armar la guía desde un comprobante.
 *
 * GONBAQUI 16-11: importaba la factura (265 KGM de glicerina) y la guía salía
 * con peso 0 y el ítem en NIU; tenía que volver a escribir el peso a mano.
 *
 * - Las líneas vendidas en una unidad de peso suman su cantidad convertida a kg.
 * - Las demás suman el peso del producto (`pesoGramos`) por la cantidad.
 * - Bultos: 1. GONBAQUI 17-11: casi siempre va todo en un paquete y a veces lo
 *   dividen en dos; contar cada unidad daba 42 bultos para 42 kg en NIU.
 */
const KG_POR_UNIDAD: Record<string, number> = {
  KGM: 1,
  TNE: 1000,
  GRM: 0.001,
  LBR: 0.45359237,
};

export type LineaConPeso = {
  cantidad: number | string;
  unidadMedida?: string | null;
  pesoGramos?: number | string | null;
};

export const esUnidadDePeso = (unidad?: string | null) =>
  !!unidad && String(unidad).toUpperCase() in KG_POR_UNIDAD;

export function pesoSugeridoKg(lineas: LineaConPeso[]): number {
  let kg = 0;
  for (const l of lineas) {
    const cantidad = Number(l.cantidad) || 0;
    const unidad = String(l.unidadMedida || '').toUpperCase();
    if (unidad in KG_POR_UNIDAD) kg += cantidad * KG_POR_UNIDAD[unidad];
    else if (Number(l.pesoGramos) > 0) kg += (cantidad * Number(l.pesoGramos)) / 1000;
  }
  return Math.round(kg * 1000) / 1000;
}

export function bultosSugeridos(lineas: LineaConPeso[]): number {
  return lineas.some((l) => Number(l.cantidad) > 0) ? 1 : 0;
}

/** Lo mínimo de una línea vendida para saber cuánto pesa una unidad de ella. */
export type LineaVendida = {
  productoPesoGramos?: number | string | null;
  comboId?: number | null;
  kitQuitados?: unknown;
  kitAgregados?: unknown;
  unidadesPorPaquete?: number | null;
};

/**
 * Peso (g) de UNA unidad de la línea vendida, para la guía de remisión.
 *
 * PUNTO FERRETERO (03-12): al hacer la guía desde la nota de venta el peso no
 * salía en los combos. Un kit vendido como una línea ("KIT: …") no tiene
 * producto propio, así que su peso es la suma de sus componentes (sin los que
 * el cliente quitó y con los que agregó). Un paquete vendido como una línea
 * pesa sus unidades reales. Si nada tiene peso cargado, null (no se inventa).
 */
export function pesoGramosDeLinea(
  linea: LineaVendida,
  componentesDelKit: (comboId: number, quitados: unknown, agregados: unknown) => { cantidad: number; pesoGramos: number | null }[],
): number | null {
  if (linea.comboId != null && (linea.productoPesoGramos == null || linea.productoPesoGramos === '')) {
    const comps = componentesDelKit(Number(linea.comboId), linea.kitQuitados, linea.kitAgregados);
    const g = comps.reduce((s, c) => s + (Number(c.pesoGramos) > 0 ? Number(c.cantidad) * Number(c.pesoGramos) : 0), 0);
    return g > 0 ? Math.round(g * 1000) / 1000 : null;
  }
  const g = Number(linea.productoPesoGramos);
  if (!(g > 0)) return null;
  const porPaquete = Number(linea.unidadesPorPaquete) > 1 ? Number(linea.unidadesPorPaquete) : 1;
  return g * porPaquete;
}
