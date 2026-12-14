import { normalizarCanalVenta, resumenPorCanal } from './canal-venta';

describe('Canal de venta (de dónde llegó la venta)', () => {
  it('solo guarda canales de la lista', () => {
    expect(normalizarCanalVenta('tiktok')).toBe('TIKTOK');
    expect(normalizarCanalVenta(' WhatsApp ')).toBe('WHATSAPP');
    expect(normalizarCanalVenta('')).toBeNull();
    expect(normalizarCanalVenta('MERCADO_LIBRE')).toBeNull();
    expect(normalizarCanalVenta(undefined)).toBeNull();
  });

  it('resume por canal de mayor a menor, con "Sin canal" al final', () => {
    const r = resumenPorCanal([
      { canalVenta: 'WHATSAPP', monto: 300, ventas: 3 },
      { canalVenta: null, monto: 900, ventas: 9 },
      { canalVenta: 'TIKTOK', monto: 500, ventas: 2 },
      { canalVenta: 'WHATSAPP', monto: 100, ventas: 1 },
      { canalVenta: 'raro', monto: 200, ventas: 1 },
    ]);
    expect(r.map((x) => [x.name, x.value, x.ventas])).toEqual([
      ['TikTok / Live', 500, 2],
      ['WhatsApp', 400, 4],
      ['Sin canal', 1100, 10],
    ]);
    expect(r.reduce((s, x) => s + x.percentage, 0)).toBeCloseTo(100);
  });

  it('sin ventas no hay porcentajes', () => {
    expect(resumenPorCanal([])).toEqual([]);
  });
});
