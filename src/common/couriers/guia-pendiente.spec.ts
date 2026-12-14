import { marcarPendiente, MAX_INTENTOS_GUIA, trasReintento } from './guia-pendiente';

const t = new Date('2026-11-19T20:00:00Z');
describe('guía pendiente', () => {
  it('al fallar por caída queda pendiente con reintento en 10 min', () => {
    const d = marcarPendiente('SHALOM', { tamano: 'S' }, 'Shalom no respondió', t);
    expect(d).toMatchObject({ guiaPendiente: true, guiaPendienteCourier: 'SHALOM', guiaIntentos: 0 });
    expect(d.guiaProximoIntento.toISOString()).toBe('2026-11-19T20:10:00.000Z');
  });
  it('sigue caído: suma intento y reprograma', () => {
    const r = trasReintento('caido', 3, 'no respondió', t);
    expect(r.aviso).toBeNull();
    expect(r.data).toMatchObject({ guiaIntentos: 4 });
  });
  it('a los 12 intentos se rinde y avisa', () => {
    const r = trasReintento('caido', MAX_INTENTOS_GUIA - 1, 'no respondió', t);
    expect(r.aviso).toBe('agotada');
    expect(r.data).toMatchObject({ guiaPendiente: false });
  });
  it('si sale, limpia; si rechaza datos, deja de insistir', () => {
    expect(trasReintento('generada', 2).aviso).toBe('generada');
    expect(trasReintento('generada', 2).data.guiaPendiente).toBe(false);
    const r = trasReintento('rechazada', 0, 'DNI inválido');
    expect(r.aviso).toBe('rechazada');
    expect(r.data.guiaPendiente).toBe(false);
  });
});
