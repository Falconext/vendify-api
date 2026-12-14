import { esCode128Imprimible, simbologiaDeCodigo } from './codigo-imprimible.util';

describe('con qué código se imprime la etiqueta', () => {
  it('un EAN-13 válido sigue saliendo como EAN-13', () => {
    expect(simbologiaDeCodigo('2000000471228')).toBe('EAN13');
  });

  it('el código propio del negocio sale como Code 128', () => {
    for (const c of ['1124', '260115', '79080825703526', 'EL0622', ' 1124 ']) {
      expect(simbologiaDeCodigo(c)).toBe('CODE128');
    }
  });

  it('13 dígitos con el verificador mal no se pierden', () => {
    expect(simbologiaDeCodigo('2000000471229')).toBe('CODE128');
  });

  it('sin código, o con algo que un lector no lee, no hay etiqueta', () => {
    expect(simbologiaDeCodigo(null)).toBeNull();
    expect(simbologiaDeCodigo('   ')).toBeNull();
    expect(simbologiaDeCodigo('niño-1')).toBeNull();
    expect(esCode128Imprimible('1'.repeat(25))).toBe(false);
    expect(esCode128Imprimible('1'.repeat(24))).toBe(true);
  });
});
