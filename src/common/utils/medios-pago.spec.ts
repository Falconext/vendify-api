import {
  codigoMedioExtra,
  grupoCajaDeMedio,
  mediosExtraValidos,
  mediosVinculablesValidos,
} from './medios-pago';
import { esEfectivo } from '../../caja/reparto-deposito';
import { resolverCuentaVinculada } from './cuenta-vinculada.util';

describe('Medios de pago adicionales', () => {
  it('ninguno nuevo cuenta como efectivo en la caja', () => {
    for (const m of ['IZIPAY LINK', 'IZIPAY WEB', 'NIUBIZ POS', 'MERCADO PAGO', 'BBVA QR']) {
      expect(grupoCajaDeMedio(m)).not.toBe('EFECTIVO');
      expect(esEfectivo(m)).toBe(false);
    }
    expect(grupoCajaDeMedio('NIUBIZ POS')).toBe('TARJETA');
    expect(grupoCajaDeMedio('BBVA QR')).toBe('TRANSFERENCIA');
  });

  it('los de siempre no cambian', () => {
    expect(grupoCajaDeMedio('Efectivo')).toBe('EFECTIVO');
    expect(grupoCajaDeMedio(null)).toBe('EFECTIVO');
    expect(grupoCajaDeMedio('yape')).toBe('YAPE');
    expect(grupoCajaDeMedio('CARD')).toBe('TARJETA');
    expect(esEfectivo('EFECTIVO')).toBe(true);
  });

  it('acepta el código escrito de varias formas', () => {
    expect(codigoMedioExtra('izipay_link')).toBe('IZIPAY LINK');
    expect(codigoMedioExtra('Mercado-Pago')).toBe('MERCADO PAGO');
    expect(codigoMedioExtra('PAYPAL')).toBeNull();
  });

  it('la configuración guarda solo medios conocidos y sin repetir', () => {
    expect(mediosExtraValidos(['niubiz pos', 'NIUBIZ POS', 'PAYPAL', 'YAPE'])).toEqual(['NIUBIZ POS']);
    expect(mediosExtraValidos('NIUBIZ POS')).toEqual([]);
    expect(mediosVinculablesValidos(['YAPE', 'mercado pago', 'EFECTIVO'])).toEqual(['YAPE', 'MERCADO PAGO']);
  });

  it('cada medio abona en la cuenta que lo tiene en su lista (BCP: Yape, Niubiz y Mercado Pago)', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 7 });
    expect(await resolverCuentaVinculada({ cuentaBancaria: { findFirst } }, 1, 'Niubiz POS')).toBe(7);
    expect(findFirst.mock.calls[0][0].where.OR).toEqual([
      { mediosPagoVinculados: { has: 'NIUBIZ POS' } },
      { medioPagoVinculado: 'NIUBIZ POS' },
    ]);
    expect(await resolverCuentaVinculada({ cuentaBancaria: { findFirst } }, 1, 'EFECTIVO')).toBeNull();
  });
});
