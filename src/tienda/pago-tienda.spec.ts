import { minimoAPagar, PagoTiendaInvalido, porcentajeAdelanto, validarPagoTienda } from './pago-tienda';

describe('Pago de la tienda web', () => {
  const voucher = { voucherKey: 'https://b.s3.amazonaws.com/vouchers-tienda/9/x.webp', nroOperacion: '12345678' };

  it('sin configurar nada sigue como antes: efectivo y adelanto libre', () => {
    expect(validarPagoTienda({ aceptaEfectivo: true }, { medioPago: 'EFECTIVO', adelanto: 0 }, 100)).toEqual({ adelanto: 0, conVoucher: false });
    expect(validarPagoTienda({}, { medioPago: 'YAPE', adelanto: 0 }, 100).adelanto).toBe(0);
  });

  it('con efectivo apagado el servidor ya no acepta contra entrega', () => {
    expect(() => validarPagoTienda({ aceptaEfectivo: false }, { medioPago: 'EFECTIVO' }, 100)).toThrow(PagoTiendaInvalido);
  });

  it('pago obligatorio: sin captura o sin N° de operación no hay pedido', () => {
    const r = { tiendaExigePago: true };
    expect(() => validarPagoTienda(r, { medioPago: 'YAPE' }, 100)).toThrow(/captura/);
    expect(() => validarPagoTienda(r, { medioPago: 'YAPE', voucherKey: 'k', nroOperacion: '12' }, 100)).toThrow(/operación/);
    expect(() => validarPagoTienda({ ...r, aceptaEfectivo: true }, { medioPago: 'EFECTIVO' }, 100)).toThrow(/contra entrega/);
  });

  it('pago obligatorio sin adelanto: queda pagado el total aunque mande menos', () => {
    expect(validarPagoTienda({ tiendaExigePago: true }, { medioPago: 'TRANSFERENCIA', adelanto: 10, ...voucher }, 250)).toEqual({ adelanto: 250, conVoucher: true });
  });

  it('con adelanto mínimo: acepta desde el mínimo y rechaza menos', () => {
    const r = { tiendaExigePago: true, tiendaAdelantoMinimoPct: 30 };
    expect(validarPagoTienda(r, { medioPago: 'PLIN', adelanto: 30, ...voucher }, 100)).toEqual({ adelanto: 30, conVoucher: true });
    expect(validarPagoTienda(r, { medioPago: 'PLIN', ...voucher }, 100).adelanto).toBe(100);
    expect(() => validarPagoTienda(r, { medioPago: 'PLIN', adelanto: 29.5, ...voucher }, 100)).toThrow('El adelanto mínimo es S/ 30.00.');
  });

  it('tarjeta, Mercado Pago y crédito no piden captura', () => {
    for (const medio of ['TARJETA', 'MERCADO_PAGO', 'CREDITO']) {
      expect(validarPagoTienda({ tiendaExigePago: true }, { medioPago: medio }, 100).conVoucher).toBe(false);
    }
  });

  it('el mínimo redondea hacia arriba al céntimo y el % fuera de rango es "total"', () => {
    expect(minimoAPagar(99.99, { tiendaAdelantoMinimoPct: 30 })).toBe(30);
    expect(porcentajeAdelanto(0)).toBeNull();
    expect(porcentajeAdelanto(100)).toBeNull();
    expect(porcentajeAdelanto('40')).toBe(40);
  });
});
