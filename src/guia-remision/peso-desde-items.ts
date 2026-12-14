/**
 * Peso bruto y bultos que se sugieren al armar la guía desde un comprobante.
 *
 * GONBAQUI 16-11: importaba la factura (265 KGM de glicerina) y la guía salía
 * con peso 0 y el ítem en NIU; tenía que volver a escribir el peso a mano.
 *
 * - Las líneas vendidas en una unidad de peso suman su cantidad convertida a kg.
 * - Las demás suman el peso del producto (`pesoGramos`) por la cantidad.
 * - Bultos: una línea en peso es un bulto (el cilindro, el saco); en unidades,
 *   cada unidad. Es solo una sugerencia que el usuario corrige.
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
  let bultos = 0;
  for (const l of lineas) {
    const cantidad = Number(l.cantidad) || 0;
    if (cantidad <= 0) continue;
    bultos += esUnidadDePeso(l.unidadMedida) ? 1 : Math.ceil(cantidad);
  }
  return bultos;
}
