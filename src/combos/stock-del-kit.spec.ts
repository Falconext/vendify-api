import { stockDelKit } from './combos.service';

describe('stockDelKit', () => {
  const p = (stock: number, sedeStock?: number) => ({
    stock,
    stocks: sedeStock === undefined ? [] : [{ stock: sedeStock }],
  });

  it('es el mínimo de kits armables entre sus productos', () => {
    expect(stockDelKit([{ cantidad: 1, producto: p(10) }, { cantidad: 2, producto: p(7) }])).toBe(3);
  });

  it('con sede usa el stock de esa sede; sin fila en la sede es 0', () => {
    const items = [{ cantidad: 1, producto: p(50, 4) }, { cantidad: 1, producto: p(50) }];
    expect(stockDelKit(items, 1)).toBe(0);
    expect(stockDelKit([items[0]], 1)).toBe(4);
  });

  it('sin productos o con stock negativo no da negativo', () => {
    expect(stockDelKit([])).toBe(0);
    expect(stockDelKit([{ cantidad: 1, producto: p(-3) }])).toBe(0);
  });
});
