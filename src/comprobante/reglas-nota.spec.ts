/**
 * Casos de demo.ropa (11-11-2026) que SUNAT aceptó y no debieron emitirse,
 * más los límites de cada motivo de nota de crédito.
 */
import { problemasNotaCredito, problemasNotaDebito } from './reglas-nota';

// F0A1-105: 2 zapatillas a S/ 55 + 1 tijera a S/ 46 = S/ 156.
const F105 = {
  estadoEnvioSunat: 'EMITIDO',
  clienteId: 590,
  mtoImpVenta: 156,
  detalles: [
    { productoId: 9169, cantidad: 2, mtoPrecioUnitario: 55 },
    { productoId: 30367, cantidad: 1, mtoPrecioUnitario: 46 },
  ],
};
const nc = (motivoCodigo: string, extra: any = {}) =>
  problemasNotaCredito({
    motivoCodigo,
    afectado: F105,
    clienteId: 590,
    detalles: [],
    previas: [],
    ...extra,
  });

describe('nota de crédito', () => {
  it('devolución por ítem dentro de lo vendido pasa', () => {
    expect(nc('07', { detalles: [{ productoId: 30367, cantidad: 1 }] })).toEqual([]);
  });

  it('FCA1-18: devolver 5 tijeras de 1 vendida (S/ 230 sobre S/ 156) se bloquea', () => {
    const p = nc('07', { detalles: [{ productoId: 30367, cantidad: 5 }] });
    expect(p.join(' ')).toMatch(/como máximo 1/);
    expect(p.join(' ')).toMatch(/S\/ 230\.00 .* S\/ 156\.00/);
  });

  it('lo devuelto en notas anteriores descuenta del máximo', () => {
    const previas = [{ motivoCodigo: '07', total: 46, detalles: [{ productoId: 30367, cantidad: 1 }] }];
    expect(nc('07', { detalles: [{ productoId: 30367, cantidad: 1 }], previas }).join(' ')).toMatch(
      /ya se devolvieron 1 .* como máximo 0/,
    );
  });

  it('anular entero un comprobante que ya tiene notas se bloquea', () => {
    const previas = [{ motivoCodigo: '04', total: 10, detalles: [] }];
    expect(nc('01', { previas }).join(' ')).toMatch(/ya tiene notas de crédito por S\/ 10\.00.*saldo \(S\/ 146\.00\)/);
    expect(nc('01')).toEqual([]);
  });

  it('descuento global por encima del saldo se bloquea', () => {
    const previas = [{ motivoCodigo: '05', total: 150, detalles: [] }];
    expect(nc('04', { montoDescuentoGlobal: 10, previas }).join(' ')).toMatch(/solo le quedan S\/ 6\.00/);
    expect(nc('04', { montoDescuentoGlobal: 6, previas })).toEqual([]);
  });

  it('corrección de descripción no cuenta como dinero devuelto', () => {
    const previas = [{ motivoCodigo: '03', total: 110, detalles: [] }];
    expect(nc('07', { detalles: [{ productoId: 9169, cantidad: 2 }], previas })).toEqual([]);
  });

  it('descuento por ítem: menor al precio y sin pasar la cantidad vendida', () => {
    expect(nc('05', { detalles: [{ productoId: 9169, cantidad: 2, nuevoValorUnitario: 5 }] })).toEqual([]);
    const p = nc('05', { detalles: [{ productoId: 9169, cantidad: 3, nuevoValorUnitario: 60 }] });
    expect(p.join(' ')).toMatch(/no puede pasar de lo vendido \(2\)/);
    expect(p.join(' ')).toMatch(/menor al precio \(S\/ 55\.00\)/);
  });

  it('otro cliente o un comprobante no aceptado por SUNAT se bloquean', () => {
    expect(nc('01', { clienteId: 484 }).join(' ')).toMatch(/mismo cliente/);
    expect(
      problemasNotaCredito({
        motivoCodigo: '01',
        afectado: { ...F105, estadoEnvioSunat: 'FALLIDO_ENVIO' },
        clienteId: 590,
        detalles: [],
        previas: [],
      }),
    ).toEqual([expect.stringMatching(/todavía no fue aceptado por SUNAT \(está FALLIDO_ENVIO\)/)]);
  });
});

describe('nota de débito', () => {
  const intereses = [{ cantidad: 1, nuevoValorUnitario: 11.8 }];

  it('intereses sobre una factura emitida pasan', () => {
    expect(
      problemasNotaDebito({ motivoTipo: 'DEBITO', afectado: F105, clienteId: 590, detalles: intereses }),
    ).toEqual([]);
  });

  it('FDA1-11: sobre una factura que no existe se bloquea', () => {
    expect(
      problemasNotaDebito({ motivoTipo: 'DEBITO', afectado: null, clienteId: 590, detalles: intereses }),
    ).toEqual(['No se encontró el comprobante que corrige esta nota de débito.']);
  });

  it('FDA1-12: con un motivo de nota de crédito se bloquea', () => {
    expect(
      problemasNotaDebito({ motivoTipo: 'CREDITO', afectado: F105, clienteId: 590, detalles: intereses }).join(' '),
    ).toMatch(/motivo de nota de débito/);
  });

  it('sin monto, anulado u otro cliente se bloquean', () => {
    const p = problemasNotaDebito({
      motivoTipo: 'DEBITO',
      afectado: { ...F105, estadoEnvioSunat: 'ANULADO' },
      clienteId: 484,
      detalles: [{ cantidad: 1, nuevoValorUnitario: 0 }],
    });
    expect(p.join(' ')).toMatch(/ya fue anulado/);
    expect(p.join(' ')).toMatch(/mismo cliente/);
    expect(p.join(' ')).toMatch(/monto mayor a 0/);
  });
});
