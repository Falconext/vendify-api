import { convertidoEnEtiqueta, etiquetaDocumento } from './metodos-pago';

describe('metodos-pago', () => {
  it('etiqueta el documento con el correlativo a 8 dígitos', () => {
    expect(etiquetaDocumento({ tipoDoc: '01', serie: 'F0A1', correlativo: 17 })).toBe('01 F0A1-00000017');
  });

  it('dice en qué formal terminó una nota convertida', () => {
    const nota = { comprobantesDerivados: [{ id: 2, tipoDoc: '01', serie: 'F0A1', correlativo: 17 }], consolidadoEn: null };
    expect(convertidoEnEtiqueta(nota)).toBe('01 F0A1-00000017');
  });

  it('también cuando la nota se facturó junto con otras', () => {
    const nota = { comprobantesDerivados: [], consolidadoEn: { formal: { id: 3, tipoDoc: '03', serie: 'B001', correlativo: 5 } } };
    expect(convertidoEnEtiqueta(nota)).toBe('03 B001-00000005');
  });

  it('null si la nota no se convirtió', () => {
    expect(convertidoEnEtiqueta({ comprobantesDerivados: [], consolidadoEn: null })).toBeNull();
  });
});
