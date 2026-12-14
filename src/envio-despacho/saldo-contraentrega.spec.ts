import { esEnvioContraentrega } from './saldo-contraentrega';

describe('saldo contraentrega', () => {
  it('Shalom COD o monto a cobrar en destino', () => {
    expect(esEnvioContraentrega({ transportista: 'SHALOM_COD' })).toBe(true);
    expect(esEnvioContraentrega({ transportista: 'SHALOM_PRO', montoCOD: 1790 })).toBe(true);
  });

  it('reparto propio que cobra al entregar', () => {
    expect(esEnvioContraentrega({ transportista: 'PROPIOS', tipoVentaReparto: 'CONTRAENTREGA' })).toBe(true);
    expect(esEnvioContraentrega({ transportista: 'PROPIOS', tipoVentaReparto: 'CONTRAENTREGA_CAMBIO' })).toBe(true);
  });

  it('envío sin cobro, sin envío o ya rendido: no', () => {
    expect(esEnvioContraentrega({ transportista: 'SHALOM_PRO', montoCOD: 0 })).toBe(false);
    expect(esEnvioContraentrega({ transportista: 'PROPIOS', tipoVentaReparto: 'SOLO_ENTREGA' })).toBe(false);
    expect(esEnvioContraentrega(null)).toBe(false);
    expect(esEnvioContraentrega({ transportista: 'PROPIOS', tipoVentaReparto: 'CONTRAENTREGA', cobroConfirmadoEn: new Date() })).toBe(false);
  });
});
