import { codigoDeCopia, costearReceta } from './costeo-receta';

describe('costearReceta', () => {
  it('costo por unidad = suma de insumos ÷ rendimiento, y margen sobre el precio', () => {
    const r = costearReceta(
      [
        { cantidadBase: 2, productoInsumo: { costoPromedio: 3.5 } },
        { cantidadBase: 0.5, productoInsumo: { costoPromedio: '10' } },
      ],
      4,
      5,
    );
    expect(r.costoTotal).toBe(12);
    expect(r.costoPorUnidad).toBe(3);
    expect(r.margenPorcentaje).toBe(40);
    expect(r.insumosSinCosto).toBe(0);
  });

  it('cuenta los insumos sin costo y no inventa margen sin precio', () => {
    const r = costearReceta(
      [{ cantidadBase: 1, productoInsumo: { costoPromedio: null } }],
      1,
      0,
    );
    expect(r.costoTotal).toBe(0);
    expect(r.insumosSinCosto).toBe(1);
    expect(r.margenPorcentaje).toBeNull();
  });

  it('margen negativo cuando cuesta más de lo que se vende', () => {
    const r = costearReceta(
      [{ cantidadBase: 1, productoInsumo: { costoPromedio: 15 } }],
      1,
      10,
    );
    expect(r.margenPorcentaje).toBe(-50);
  });

  it('rendimiento cero no divide entre cero', () => {
    expect(
      costearReceta([{ cantidadBase: 1, productoInsumo: { costoPromedio: 1 } }], 0, 5)
        .costoPorUnidad,
    ).toBe(0);
  });
});

describe('codigoDeCopia', () => {
  it('usa -COPIA y numera si ya existe', () => {
    expect(codigoDeCopia('rec-001', new Set())).toBe('REC-001-COPIA');
    expect(
      codigoDeCopia('REC-001', new Set(['REC-001-COPIA', 'REC-001-COPIA-2'])),
    ).toBe('REC-001-COPIA-3');
  });
});
