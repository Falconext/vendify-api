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
