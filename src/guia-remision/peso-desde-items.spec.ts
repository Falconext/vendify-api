import { bultosSugeridos, pesoSugeridoKg } from './peso-desde-items';

describe('Peso y bultos sugeridos para la guía (GONBAQUI 16-11)', () => {
  it('265 KGM de glicerina: 265 kg en un bulto', () => {
    const lineas = [{ cantidad: 265, unidadMedida: 'KGM' }];
    expect(pesoSugeridoKg(lineas)).toBe(265);
    expect(bultosSugeridos(lineas)).toBe(1);
  });

  it('convierte toneladas, gramos y libras', () => {
    expect(pesoSugeridoKg([{ cantidad: 2, unidadMedida: 'TNE' }])).toBe(2000);
    expect(pesoSugeridoKg([{ cantidad: 500, unidadMedida: 'grm' }])).toBe(0.5);
    expect(pesoSugeridoKg([{ cantidad: 10, unidadMedida: 'LBR' }])).toBe(4.536);
  });

  it('en unidades usa el peso del producto; sin peso no suma', () => {
    const lineas = [
      { cantidad: 4, unidadMedida: 'NIU', pesoGramos: 1500 },
      { cantidad: 3, unidadMedida: 'NIU' },
      { cantidad: 1.5, unidadMedida: 'KGM' },
    ];
    expect(pesoSugeridoKg(lineas)).toBe(7.5);
    expect(bultosSugeridos(lineas)).toBe(1);
  });

  it('cantidades como texto (Decimal de Prisma)', () => {
    expect(pesoSugeridoKg([{ cantidad: '12.5', unidadMedida: 'KGM' }])).toBe(12.5);
    expect(bultosSugeridos([{ cantidad: '2.5', unidadMedida: 'NIU' }])).toBe(1);
    expect(bultosSugeridos([{ cantidad: 0, unidadMedida: 'NIU' }])).toBe(0);
  });
});

describe('peso de una unidad de la línea vendida (PUNTO FERRETERO, 03-12)', () => {
  const { pesoGramosDeLinea } = jest.requireActual('./peso-desde-items');
  // Kit: cortadora (20 kg) + 2 máscaras (0.5 kg c/u).
  const items = [{ productoId: 1, cantidad: 1, pesoGramos: 20000 }, { productoId: 2, cantidad: 2, pesoGramos: 500 }];
  const componentes = (_id: number, quitados: unknown, agregados: unknown) => {
    const q = Array.isArray(quitados) ? quitados : [];
    const base = items.filter((i) => !q.includes(i.productoId)).map((i) => ({ cantidad: i.cantidad, pesoGramos: i.pesoGramos }));
    const extra = (Array.isArray(agregados) ? agregados : []).map((a: any) => ({ cantidad: a.cantidad, pesoGramos: a.pesoGramos ?? 1000 }));
    return [...base, ...extra];
  };

  it('producto suelto: su peso', () => {
    expect(pesoGramosDeLinea({ productoPesoGramos: 20000 }, componentes)).toBe(20000);
  });

  it('kit en una línea: la suma de sus componentes', () => {
    expect(pesoGramosDeLinea({ comboId: 9 }, componentes)).toBe(21000);
  });

  it('kit sin lo que el cliente quitó y con lo que agregó', () => {
    expect(pesoGramosDeLinea({ comboId: 9, kitQuitados: [2] }, componentes)).toBe(20000);
    expect(pesoGramosDeLinea({ comboId: 9, kitAgregados: [{ productoId: 3, cantidad: 1 }] }, componentes)).toBe(22000);
  });

  it('paquete vendido como una línea: sus unidades reales', () => {
    expect(pesoGramosDeLinea({ productoPesoGramos: 250, unidadesPorPaquete: 10 }, componentes)).toBe(2500);
  });

  it('sin peso cargado: null, no se inventa', () => {
    expect(pesoGramosDeLinea({ productoPesoGramos: null }, componentes)).toBeNull();
    expect(pesoGramosDeLinea({ comboId: 9 }, () => [{ cantidad: 1, pesoGramos: null }])).toBeNull();
  });

  it('y el total de la guía suma cada línea por su cantidad', () => {
    expect(pesoSugeridoKg([{ cantidad: 2, pesoGramos: pesoGramosDeLinea({ comboId: 9 }, componentes) }, { cantidad: 1, pesoGramos: 1500 }])).toBe(43.5);
  });
});
