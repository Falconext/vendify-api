import { costoDeSede } from '../kardex/costo-sede';

/**
 * Valor de inventario de un producto con tallas/colores: la suma de cada
 * variante (su stock × su costo), no el stock total × el costo del padre.
 *
 * Con costos distintos por talla (pañales S a S/7, XL a S/10) el valor con el
 * costo del padre salía mal en la lista de productos y en su total. Con sede,
 * el stock y el costo de esa sede, igual que la columna Costo.
 *
 * El costo va CON IGV si el producto es gravado, redondeado a 2 decimales por
 * unidad: la misma regla que usa el total de la lista ("de bolsillo").
 */
type FilaSede = { stock?: unknown; costoPromedio?: unknown } | null | undefined;
type Variante = { stock?: unknown; costoPromedio?: unknown; stocks?: FilaSede[] | null };

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function valorDeVariantes(
  variantes: Variante[] | null | undefined,
  sedeId: number | null | undefined,
  esGravado: boolean,
): { stock: number; valor: number } | null {
  if (!Array.isArray(variantes) || variantes.length === 0) return null;
  let stock = 0;
  let valor = 0;
  for (const v of variantes) {
    const filas = Array.isArray(v.stocks) ? v.stocks : [];
    const fila = sedeId ? filas[0] : undefined;
    const stockV = sedeId
      ? num(fila?.stock)
      : filas.length > 0
        ? filas.reduce((s, f) => s + num(f?.stock), 0)
        : num(v.stock);
    const costoNeto = sedeId
      ? costoDeSede(fila?.costoPromedio, v.costoPromedio)
      : num(v.costoPromedio);
    const costo = esGravado ? parseFloat((costoNeto * 1.18).toFixed(2)) : costoNeto;
    stock += stockV;
    valor += stockV * costo;
  }
  return { stock, valor: Math.round(valor * 100) / 100 };
}
