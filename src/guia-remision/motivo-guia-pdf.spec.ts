import { motivoTrasladoPdf } from './motivo-guia-pdf';

const M = { '01': 'VENTA', '13': 'OTROS', '04': 'TRASLADO ENTRE ESTABLECIMIENTOS DE LA MISMA EMPRESA' };

describe('motivoTrasladoPdf', () => {
  it('Otros lleva la descripción, como la recibe SUNAT', () => {
    expect(motivoTrasladoPdf('13', ' servicio ', M)).toBe('OTROS: SERVICIO');
  });
  it('Otros sin descripción queda en OTROS', () => {
    expect(motivoTrasladoPdf('13', '', M)).toBe('OTROS');
    expect(motivoTrasladoPdf('13', null, M)).toBe('OTROS');
  });
  it('los demás motivos no muestran las observaciones', () => {
    expect(motivoTrasladoPdf('01', 'entregar en puerta 2', M)).toBe('VENTA');
    expect(motivoTrasladoPdf('04', null, M)).toBe('TRASLADO ENTRE ESTABLECIMIENTOS DE LA MISMA EMPRESA');
  });
  it('sin motivo cae en VENTA, como antes', () => {
    expect(motivoTrasladoPdf(undefined, null, M)).toBe('VENTA');
  });
});
