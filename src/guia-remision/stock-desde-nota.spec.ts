import { debeDescontarDesdeOrigen, motivoDeBaja } from './stock-desde-nota';

describe('stock de la guía desde su documento', () => {
  it('nota de pedido sin descontar: la guía descuenta', () => {
    expect(debeDescontarDesdeOrigen({ tipoDoc: 'NP', estadoEnvioSunat: 'NO_APLICA' }, 0)).toBe(true);
  });
  it('nota de pedido que ya descontó (casilla u otra guía): no vuelve a descontar', () => {
    expect(debeDescontarDesdeOrigen({ tipoDoc: 'NP' }, 3)).toBe(false);
  });
  it('factura, boleta y nota de venta ya descontaron al emitirse', () => {
    for (const t of ['01', '03', 'NV', 'COT']) expect(debeDescontarDesdeOrigen({ tipoDoc: t }, 0)).toBe(false);
  });
  it('nota anulada o sin origen: nada', () => {
    expect(debeDescontarDesdeOrigen({ tipoDoc: 'NP', estadoEnvioSunat: 'ANULADO' }, 0)).toBe(false);
    expect(debeDescontarDesdeOrigen(null, 0)).toBe(false);
  });
  it('la baja pide motivo', () => {
    expect(() => motivoDeBaja('')).toThrow('motivo');
    expect(() => motivoDeBaja('  ')).toThrow();
    expect(motivoDeBaja('  Retorno   de mercadería ')).toBe('Retorno de mercadería');
  });
});
