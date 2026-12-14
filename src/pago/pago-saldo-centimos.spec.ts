import { centimos } from './pago.service';

// IRBA NV01-33: 612.30 cobrado en 300 + 300 + 12.30 quedaba con saldo 8.9e-15 y "Parcial".
describe('Saldo en céntimos', () => {
  it('pagar en partes deja el saldo exactamente en 0', () => {
    let saldo = 612.3;
    for (const monto of [300, 300, 12.3]) saldo = centimos(saldo - monto);
    expect(saldo).toBe(0);
    expect(612.3 - 300 - 300 - 12.3).not.toBe(0); // sin redondear, no da 0
  });

  it('no deja de aceptar el último pago por un resto flotante', () => {
    expect(centimos(0.1 + 0.2)).toBe(0.3);
  });
});
