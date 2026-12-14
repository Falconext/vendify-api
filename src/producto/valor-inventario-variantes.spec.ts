import { valorDeVariantes } from './valor-inventario-variantes';

// Pañales: S cuesta 7 y XL 10 (con IGV). Antes todo salía al costo del padre.
const neto = (c: number) => Number((c / 1.18).toFixed(4));
const TALLAS = [
  { stock: 20, costoPromedio: neto(7), stocks: [{ stock: 20, costoPromedio: null }, { stock: 0, costoPromedio: null }] },
  { stock: 8, costoPromedio: neto(10), stocks: [{ stock: 5, costoPromedio: neto(11) }, { stock: 3, costoPromedio: null }] },
];

describe('Valor de inventario con tallas', () => {
  it('todas las sedes: suma de cada talla con su costo global', () => {
    expect(valorDeVariantes(TALLAS, undefined, true)).toEqual({ stock: 28, valor: 20 * 7 + 8 * 10 });
  });

  it('con sede: stock y costo de esa sede (o el global si no tiene propio)', () => {
    const enSede = TALLAS.map((t) => ({ ...t, stocks: [t.stocks[0]] }));
    expect(valorDeVariantes(enSede, 18, true)).toEqual({ stock: 25, valor: 20 * 7 + 5 * 11 });
  });

  it('no gravado: sin IGV', () => {
    expect(valorDeVariantes([{ stock: 2, costoPromedio: 5, stocks: [] }], undefined, false)).toEqual({ stock: 2, valor: 10 });
  });

  it('sin variantes: null (la lista usa stock × costo del producto)', () => {
    expect(valorDeVariantes([], undefined, true)).toBeNull();
    expect(valorDeVariantes(undefined, 18, true)).toBeNull();
  });
});
