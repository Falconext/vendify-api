import { esCaidaDelCourier, esEstadoDeCaida, excepcionCaida, SaludCourier } from './disponibilidad-courier';

describe('disponibilidad de Shalom/Olva', () => {
  it('5xx (incluido el 522 de Cloudflare), 429 y 408 son caída', () => {
    for (const s of [500, 502, 503, 504, 522, 429, 408]) expect(esEstadoDeCaida(s)).toBe(true);
    for (const s of [400, 401, 403, 404, 422]) expect(esEstadoDeCaida(s)).toBe(false);
  });
  it('timeout y red caída también', () => {
    expect(esCaidaDelCourier({ name: 'TimeoutError' }, 'shalomStatus')).toBe(true);
    expect(esCaidaDelCourier({ name: 'TypeError', message: 'fetch failed', cause: { code: 'ECONNREFUSED' } }, 'olvaStatus')).toBe(true);
  });
  it('un rechazo de datos no es caída', () => {
    expect(esCaidaDelCourier({ shalomStatus: 400, message: 'DNI inválido' }, 'shalomStatus')).toBe(false);
  });
  it('la excepción lleva el código para el panel', () => {
    const e: any = excepcionCaida('SHALOM');
    expect(e.getStatus()).toBe(503);
    expect(e.getResponse().codigo).toBe('COURIER_CAIDO');
    expect(e.getResponse().message).toMatch(/Shalom no está respondiendo/);
  });
  it('salud: 3 fallos seguidos = caído desde el primero; un éxito lo levanta', () => {
    const s = new SaludCourier();
    const t0 = new Date('2026-11-19T20:10:00Z');
    s.fallo(t0); s.fallo(); expect(s.estado().caido).toBe(false);
    s.fallo(); expect(s.estado()).toEqual({ caido: true, desde: t0 });
    s.exito(); expect(s.estado().caido).toBe(false);
  });
  it('corte rápido: caído y con fallo reciente → en pausa un minuto', () => {
    const s = new SaludCourier(3, 60_000);
    const t = new Date('2026-11-19T20:00:00Z');
    s.fallo(t, true);
    expect(s.enPausa(t.getTime() + 30_000)).toBe(true);
    expect(s.enPausa(t.getTime() + 61_000)).toBe(false);
    s.exito(); expect(s.enPausa(t.getTime() + 1000)).toBe(false);
  });
  it('un timeout (15 s sin respuesta) lo da por caído de una vez', () => {
    const s = new SaludCourier();
    s.fallo(new Date(), true);
    expect(s.estado().caido).toBe(true);
  });
});
