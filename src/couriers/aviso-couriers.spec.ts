import { couriersParaAvisar } from './aviso-couriers';

const caido = (desde = new Date('2026-11-19T17:00:00Z')) => ({ caido: true, desde, revisadoEn: new Date() });
const arriba = { caido: false, desde: null, revisadoEn: new Date() };

describe('couriersParaAvisar', () => {
  it('solo los caídos que el negocio usa', () => {
    expect(couriersParaAvisar({ SHALOM: caido(), OLVA: caido() }, { SHALOM: true, OLVA: false }))
      .toEqual([{ courier: 'SHALOM', desde: '2026-11-19T17:00:00.000Z' }]);
  });
  it('nada si están arriba, aunque los use', () => {
    expect(couriersParaAvisar({ SHALOM: arriba, OLVA: arriba }, { SHALOM: true, OLVA: true })).toEqual([]);
  });
  it('los dos caídos y usados', () => {
    expect(couriersParaAvisar({ SHALOM: caido(), OLVA: caido() }, { SHALOM: true, OLVA: true }).map((x) => x.courier))
      .toEqual(['SHALOM', 'OLVA']);
  });
});
