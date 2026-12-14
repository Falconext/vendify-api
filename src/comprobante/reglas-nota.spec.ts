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

  it('sin saldo lo dice así, no con un monto negativo', () => {
    const previas = [{ motivoCodigo: '07', total: 296, detalles: [] }];
    const p = nc('04', { montoDescuentoGlobal: 5, previas }).join(' ');
    expect(p).toMatch(/ya no le queda nada por acreditar: sus notas de crédito suman S\/ 296\.00 de un total de S\/ 156\.00/);
    expect(p).not.toMatch(/-/);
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

describe('motivos de nota de crédito 08 a 13', () => {
  it('bonificación (08): unidades dentro de lo vendido', () => {
    expect(nc('08', { detalles: [{ productoId: 9169, cantidad: 1 }] })).toEqual([]);
    expect(nc('08', { detalles: [{ productoId: 9169, cantidad: 3 }] }).join(' ')).toMatch(/bonificar como máximo 2/);
  });

  it('disminución en el valor (09): monto por unidad menor al precio', () => {
    expect(nc('09', { detalles: [{ productoId: 30367, cantidad: 1, nuevoValorUnitario: 6 }] })).toEqual([]);
    expect(nc('09', { detalles: [] }).join(' ')).toMatch(/Elige los productos/);
  });

  it('otros conceptos (10): un monto mayor a 0 y dentro del saldo', () => {
    expect(nc('10', { montoDescuentoGlobal: 20 })).toEqual([]);
    expect(nc('10', { montoDescuentoGlobal: 0 }).join(' ')).toMatch(/monto de la nota/);
    expect(nc('10', { montoDescuentoGlobal: 200 }).join(' ')).toMatch(/solo le quedan S\/ 156\.00/);
  });

  it('ajuste de exportación (11) solo sobre una factura de exportación', () => {
    const det = [{ productoId: 9169, cantidad: 1, nuevoValorUnitario: 5 }];
    expect(nc('11', { detalles: det }).join(' ')).toMatch(/factura de exportación/);
    const exportacion = { ...F105, detalles: F105.detalles.map((d) => ({ ...d, tipAfeIgv: 40 })) };
    expect(nc('11', { detalles: det, afectado: exportacion })).toEqual([]);
  });

  describe('corrección de cuotas y fechas (13)', () => {
    const credito = { ...F105, tipoDoc: '01', formaPagoTipo: 'Credito' };
    const n13 = (extra: any) => nc('13', { afectado: credito, fechaEmision: '2026-11-12', ...extra });

    it('una factura a crédito con cuotas válidas pasa y no cuenta como dinero', () => {
      const cuotas = [
        { monto: 100, fechaVencimiento: '2026-12-15' },
        { monto: 56, fechaVencimiento: '2027-01-15' },
      ];
      expect(n13({ cuotas })).toEqual([]);
      // Una corrección de cuotas previa no resta del saldo: es una nota en 0.
      const previas = [{ motivoCodigo: '13', total: 0, detalles: [] }];
      expect(n13({ cuotas, previas })).toEqual([]);
    });

    it('sobre boleta o factura al contado no aplica (SUNAT 3259)', () => {
      const c = [{ monto: 10, fechaVencimiento: '2026-12-15' }];
      expect(n13({ afectado: { ...credito, tipoDoc: '03' }, cuotas: c }).join(' ')).toMatch(/solo se hace sobre una factura/);
      expect(n13({ afectado: { ...credito, formaPagoTipo: 'Contado' }, cuotas: c }).join(' ')).toMatch(/factura al crédito/);
    });

    it('sin cuotas, cuotas vencidas o que pasan lo pendiente se bloquean', () => {
      expect(n13({ cuotas: [] }).join(' ')).toMatch(/al menos una cuota/);
      const p = n13({
        cuotas: [
          { monto: 0, fechaVencimiento: '2026-11-01' },
          { monto: 200, fechaVencimiento: '' },
        ],
      }).join(' ');
      expect(p).toMatch(/cuota 1 necesita un monto/);
      expect(p).toMatch(/cuota 1 tiene que vencer después de hoy/);
      expect(p).toMatch(/cuota 2 necesita una fecha/);
      expect(p).toMatch(/suman S\/ 200\.00 .* S\/ 156\.00 por cobrar/);
    });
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

  it('ajuste de exportación (11) solo sobre una factura de exportación', () => {
    expect(
      problemasNotaDebito({ motivoCodigo: '11', motivoTipo: 'DEBITO', afectado: F105, clienteId: 590, detalles: intereses }).join(' '),
    ).toMatch(/factura de exportación/);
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
