import { codigosEnDescripcion } from './vincular-producto-compra';

describe('códigos dentro de la descripción de la factura', () => {
  it('PUNTO FERRETERO: encuentra CUT-60P', () => {
    expect(codigosEnDescripcion('CORTADORA DE PLASMA CUT-60P REDBO')).toEqual(['CUT-60P']);
  });
  it('códigos con barra, punto y código de barras', () => {
    expect(codigosEnDescripcion('Cortadora IPC1012/220V (220V) 7750885001234')).toEqual(['IPC1012/220V', '220V', '7750885001234']);
  });
  it('palabras sueltas o números cortos no son códigos', () => {
    expect(codigosEnDescripcion('TALADRO PERCUTOR 13 MM 800 W')).toEqual([]);
  });
});
