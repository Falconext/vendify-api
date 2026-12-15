/**
 * Cuánto cuesta hacer una unidad del producto final con su receta y qué margen
 * deja frente a su precio de venta. Usa el costo promedio de cada insumo, el
 * mismo que toma la orden de producción al calcular sus costos (costo por unidad
 * de la receta × cantidad base).
 */
export type ComponenteCosteo = {
  cantidadBase: unknown;
  productoInsumo?: { costoPromedio?: unknown } | null;
};

export type CosteoReceta = {
  costoTotal: number;
  costoPorUnidad: number;
  precioVenta: number;
  margenPorcentaje: number | null;
  insumosSinCosto: number;
};

const n = (v: unknown) => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};

const r2 = (v: number) => Math.round(v * 100) / 100;

export function costearReceta(
  componentes: ComponenteCosteo[],
  rendimientoObjetivo: unknown,
  precioVenta: unknown,
): CosteoReceta {
  const costoTotal = componentes.reduce(
    (acc, c) => acc + n(c.cantidadBase) * n(c.productoInsumo?.costoPromedio),
    0,
  );
  const rinde = n(rendimientoObjetivo);
  const costoPorUnidad = rinde > 0 ? costoTotal / rinde : 0;
  const precio = n(precioVenta);
  return {
    costoTotal: r2(costoTotal),
    costoPorUnidad: r2(costoPorUnidad),
    precioVenta: r2(precio),
    // Sin precio de venta no hay margen que mostrar (no es 100% ni -∞).
    margenPorcentaje:
      precio > 0 ? r2(((precio - costoPorUnidad) / precio) * 100) : null,
    insumosSinCosto: componentes.filter(
      (c) => n(c.productoInsumo?.costoPromedio) <= 0,
    ).length,
  };
}

/** Código libre para la copia: REC-001-COPIA, REC-001-COPIA-2… */
export function codigoDeCopia(codigo: string, usados: Set<string>): string {
  const base = `${codigo.trim().toUpperCase()}-COPIA`;
  if (!usados.has(base)) return base;
  for (let i = 2; ; i++) {
    const candidato = `${base}-${i}`;
    if (!usados.has(candidato)) return candidato;
  }
}
