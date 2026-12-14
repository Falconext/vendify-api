import { etiquetasConfigValida } from './etiquetas-config';

describe('configuración de etiquetas de la empresa', () => {
  it('acepta la cuadrícula con un diseño de fondo en imagen', () => {
    const cfg = { columnas: 3, altoMm: 48.3, fondo: 'data:image/jpeg;base64,/9j/AAAA' };
    expect(etiquetasConfigValida(cfg)).toEqual(cfg);
  });

  it('null la borra', () => {
    expect(etiquetasConfigValida(null)).toBeNull();
  });

  it('rechaza un fondo que no es imagen', () => {
    expect(() => etiquetasConfigValida({ fondo: 'data:text/html;base64,PHNjcmlwdD4=' })).toThrow(/imagen/);
    expect(() => etiquetasConfigValida({ fondo: 'javascript:alert(1)' })).toThrow(/imagen/);
  });

  it('rechaza listas y textos', () => {
    expect(() => etiquetasConfigValida([1, 2])).toThrow();
    expect(() => etiquetasConfigValida('hola')).toThrow();
  });

  it('rechaza una imagen demasiado pesada', () => {
    expect(() => etiquetasConfigValida({ fondo: `data:image/png;base64,${'A'.repeat(1_600_000)}` })).toThrow(/pesada/);
  });
});
