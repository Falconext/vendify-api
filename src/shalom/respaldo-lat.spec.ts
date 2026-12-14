import { puedeSalirPorLat } from './respaldo-lat';

const caida500 = Object.assign(new Error('Ocurrió un error inesperado'), { mathyuStatus: 500, courierCaido: true });

describe('puedeSalirPorLat', () => {
  it('Mathyu caído del todo (500 al crear y a las agencias) → sale por .lat (30-11)', () => {
    expect(puedeSalirPorLat(caida500, true, 'inst-1')).toBe(true);
  });

  it('si las agencias sí responden, la caída no es general: se queda pendiente', () => {
    expect(puedeSalirPorLat(caida500, false, 'inst-1')).toBe(false);
  });

  it('un timeout al crear no basta: la guía pudo quedar creada', () => {
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    expect(puedeSalirPorLat(timeout, true, 'inst-1')).toBe(false);
  });

  it('un 4xx es Shalom rechazando datos, no caída', () => {
    expect(puedeSalirPorLat({ mathyuStatus: 400, courierCaido: false }, true, 'inst-1')).toBe(false);
  });

  it('sin instancia de .lat no hay por dónde', () => {
    expect(puedeSalirPorLat(caida500, true, null)).toBe(false);
  });
});
