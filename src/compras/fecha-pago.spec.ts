import { BadRequestException } from '@nestjs/common';
import { diaLima, resolverFechaPago } from './fecha-pago';

// 3 de diciembre, 11:00 p. m. en Lima (ya es 4 en UTC).
const AHORA = new Date('2026-12-04T04:00:00Z');
const EMISION = new Date('2026-11-20T15:00:00Z');

describe('fecha del pago a proveedor', () => {
  it('sin fecha es ahora, como siempre', () => {
    expect(resolverFechaPago(undefined, EMISION, AHORA)).toEqual({ fecha: AHORA, esHoy: true });
    expect(resolverFechaPago('', EMISION, AHORA)).toEqual({ fecha: AHORA, esHoy: true });
  });

  it('la fecha de hoy (en Lima, aunque en UTC ya sea mañana) es ahora', () => {
    expect(resolverFechaPago('2026-12-03', EMISION, AHORA)).toEqual({ fecha: AHORA, esHoy: true });
  });

  it('un día pasado queda en ese día de Lima', () => {
    const r = resolverFechaPago('2026-12-01', EMISION, AHORA);
    expect(r.esHoy).toBe(false);
    expect(diaLima(r.fecha)).toBe('2026-12-01');
  });

  it('acepta el día de la emisión', () => {
    expect(diaLima(resolverFechaPago('2026-11-20', EMISION, AHORA).fecha)).toBe('2026-11-20');
  });

  it('no acepta una fecha futura', () => {
    expect(() => resolverFechaPago('2026-12-04', EMISION, AHORA)).toThrow(/posterior a hoy/);
  });

  it('no acepta una fecha anterior a la compra', () => {
    expect(() => resolverFechaPago('2026-11-19', EMISION, AHORA)).toThrow(/anterior a la emisión de la compra \(2026-11-20\)/);
  });

  it('no acepta fechas que no existen o mal escritas', () => {
    for (const v of ['2026-02-30', '03/12/2026', 'ayer']) {
      expect(() => resolverFechaPago(v, EMISION, AHORA)).toThrow(BadRequestException);
    }
  });

  it('acepta la fecha con hora (toma solo el día)', () => {
    expect(diaLima(resolverFechaPago('2026-12-02T00:00:00.000Z', EMISION, AHORA).fecha)).toBe('2026-12-02');
  });
});
