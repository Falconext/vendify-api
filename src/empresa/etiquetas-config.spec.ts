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

describe('rotuloConfigValida (rótulo de envío con diseño propio, GONBAQUI)', () => {
  const { rotuloConfigValida } = require('./etiquetas-config');
  it('guarda el diseño con su fondo de imagen y los datos a mostrar', () => {
    const cfg = { modo: 'marca', fondo: 'data:image/png;base64,AAAA', pie: 'COSMÉTICA · HOGAR', fragil: true };
    expect(rotuloConfigValida(cfg)).toEqual(cfg);
    expect(rotuloConfigValida(null)).toBeNull();
  });
  it('el fondo solo puede ser imagen y no puede ser enorme', () => {
    expect(() => rotuloConfigValida({ fondo: 'javascript:alert(1)' })).toThrow(/rótulo.*imagen/);
    expect(() => rotuloConfigValida({ fondo: `data:image/png;base64,${'A'.repeat(1_600_000)}` })).toThrow(/pesada/);
    expect(() => rotuloConfigValida([1])).toThrow(/rótulo/);
  });
});
