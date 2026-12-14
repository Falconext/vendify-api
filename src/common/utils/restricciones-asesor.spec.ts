import {
  exigirFechaDeHoy,
  exigirNroOperacionEnCobros,
  exigirRestriccionesDeEmision,
  lineasDeCobro,
} from './restricciones-asesor';

const asesora = { rol: 'USUARIO_EMPRESA', exigirNroOperacion: true, sinFechaRetroactiva: true };
const sinMarcas = { rol: 'USUARIO_EMPRESA' };
const admin = { ...asesora, rol: 'ADMIN_EMPRESA' };
// 08-12-2026 10:00 en Lima.
const ahora = new Date('2026-12-08T15:00:00Z');

describe('restricciones de asesor en la emisión', () => {
  describe('N° de operación', () => {
    const yapeSinNumero = { tipoDoc: 'NV', paymentDetails: { mode: 'SIMPLE', method: 'YAPE', amount: 50 } };

    it('bloquea el Yape sin número', () => {
      expect(() => exigirRestriccionesDeEmision(asesora, { ...yapeSinNumero, fechaEmision: new Date().toISOString() })).toThrow(/N° de operación/);
    });
    it('deja pasar el Yape con número', () => {
      expect(() =>
        exigirNroOperacionEnCobros(asesora, lineasDeCobro({ paymentDetails: { ...yapeSinNumero.paymentDetails, referencia: '00123456' } })),
      ).not.toThrow();
    });
    it('la referencia automática del documento no cuenta como número', () => {
      expect(() =>
        exigirNroOperacionEnCobros(asesora, lineasDeCobro({ paymentDetails: { ...yapeSinNumero.paymentDetails, referencia: 'NP01-12' } })),
      ).toThrow();
    });
    it('efectivo y montos en 0 no piden número', () => {
      expect(() => exigirNroOperacionEnCobros(asesora, lineasDeCobro({ paymentDetails: { method: 'EFECTIVO', amount: 50 } }))).not.toThrow();
      expect(() => exigirNroOperacionEnCobros(asesora, lineasDeCobro({ tipoDoc: 'NV', paymentDetails: { mode: 'MIXTO', splitPayments: [{ method: 'YAPE', amount: 0 }] } }))).not.toThrow();
    });
    it('en el pago mixto revisa cada línea', () => {
      const dto = { paymentDetails: { mode: 'MIXTO', splitPayments: [{ method: 'EFECTIVO', amount: 20 }, { method: 'PLIN', amount: 30 }] } };
      expect(() => exigirNroOperacionEnCobros(asesora, lineasDeCobro(dto))).toThrow();
    });
    it('sin detalle de pago usa el medio y el adelanto', () => {
      expect(() => exigirNroOperacionEnCobros(asesora, lineasDeCobro({ tipoDoc: 'NP', medioPago: 'TRANSFERENCIA', adelanto: 40 }))).toThrow();
    });
    it('el pedido sin adelanto y el crédito sin pago inicial no cobran nada', () => {
      const yape = { mode: 'SIMPLE', method: 'YAPE', amount: 100 };
      expect(() => exigirNroOperacionEnCobros(asesora, lineasDeCobro({ tipoDoc: 'NP', paymentDetails: yape }))).not.toThrow();
      expect(() => exigirNroOperacionEnCobros(asesora, lineasDeCobro({ tipoDoc: 'NV', formaPagoTipo: 'Credito', paymentDetails: yape }))).not.toThrow();
      expect(() => exigirNroOperacionEnCobros(asesora, lineasDeCobro({ tipoDoc: 'NV', formaPagoTipo: 'Credito', adelanto: 30, paymentDetails: yape }))).toThrow();
    });
    it('el pedido con adelanto por Yape lo pide', () => {
      expect(() => exigirNroOperacionEnCobros(asesora, lineasDeCobro({ tipoDoc: 'NP', adelanto: 50, paymentDetails: { method: 'YAPE', amount: 50 } }))).toThrow();
      expect(() => exigirNroOperacionEnCobros(asesora, lineasDeCobro({ tipoDoc: 'NP', adelanto: 50, paymentDetails: { method: 'YAPE', amount: 50, referencia: 'OP99881' } }))).not.toThrow();
    });
    it('la cotización no cobra', () => {
      expect(() => exigirNroOperacionEnCobros(asesora, lineasDeCobro({ tipoDoc: 'COT', paymentDetails: { method: 'YAPE', amount: 100 } }))).not.toThrow();
    });
    it('el mixto también puede venir fuera del detalle', () => {
      expect(() => exigirNroOperacionEnCobros(asesora, lineasDeCobro({ tipoDoc: 'NV', paymentDetails: { mode: 'MIXTO' }, splitPayments: [{ method: 'PLIN', amount: 10 }] }))).toThrow();
    });
    it('sin la marca o siendo administrador, nada cambia', () => {
      expect(() => exigirNroOperacionEnCobros(sinMarcas, lineasDeCobro(yapeSinNumero))).not.toThrow();
      expect(() => exigirNroOperacionEnCobros(admin, lineasDeCobro(yapeSinNumero))).not.toThrow();
    });
  });

  describe('fecha de hoy', () => {
    it('bloquea una fecha pasada', () => {
      expect(() => exigirFechaDeHoy(asesora, '2026-12-07T15:00:00.000Z', ahora)).toThrow(/fecha de hoy/);
      expect(() => exigirFechaDeHoy(asesora, '2026-12-07', ahora)).toThrow();
    });
    it('deja pasar hoy en Lima, también a la medianoche UTC', () => {
      expect(() => exigirFechaDeHoy(asesora, '2026-12-08', ahora)).not.toThrow();
      expect(() => exigirFechaDeHoy(asesora, '2026-12-08T15:00:00.000Z', ahora)).not.toThrow();
      // 22:00 del 08 en Lima = 03:00 del 09 en UTC.
      expect(() => exigirFechaDeHoy(asesora, '2026-12-09T03:00:00.000Z', new Date('2026-12-09T03:05:00Z'))).not.toThrow();
    });
    it('sin fecha, el servidor pone la de hoy', () => {
      expect(() => exigirFechaDeHoy(asesora, undefined, ahora)).not.toThrow();
    });
    it('sin la marca o siendo administrador, nada cambia', () => {
      expect(() => exigirFechaDeHoy(sinMarcas, '2026-12-03', ahora)).not.toThrow();
      expect(() => exigirFechaDeHoy(admin, '2026-12-03', ahora)).not.toThrow();
    });
  });
});
