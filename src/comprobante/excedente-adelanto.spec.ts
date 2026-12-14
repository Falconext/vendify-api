import { avisoExcedenteDeAdelanto, excedenteDeAdelanto } from './excedente-adelanto';

describe('excedenteDeAdelanto', () => {
  it('no sobra nada si la venta sale por lo cobrado o más', () => {
    expect(excedenteDeAdelanto(50, 50)).toBe(0);
    expect(excedenteDeAdelanto(50, 80)).toBe(0);
    expect(excedenteDeAdelanto(0, 80)).toBe(0);
  });

  it('un céntimo de redondeo no es un sobrante', () => {
    expect(excedenteDeAdelanto(50.01, 50)).toBe(0);
  });

  it('sobra la diferencia cuando la venta sale por menos', () => {
    expect(excedenteDeAdelanto(50, 30)).toBe(20);
    expect(excedenteDeAdelanto('100.10', 99.6)).toBe(0.5);
  });

  it('valores raros no rompen', () => {
    expect(excedenteDeAdelanto(null, undefined)).toBe(0);
    expect(excedenteDeAdelanto('x', 10)).toBe(0);
  });
});

describe('avisoExcedenteDeAdelanto', () => {
  it('dice cuánto sobra, de qué pedido y a quién', () => {
    const a = avisoExcedenteDeAdelanto({
      venta: 'NV01-00000012',
      origen: 'NP01-00000060',
      cliente: 'Ferretería Lima',
      cobrado: 50,
      total: 30,
    });
    expect(a.titulo).toBe('Hay S/ 20.00 por devolver · NV01-00000012');
    expect(a.mensaje).toContain('Ferretería Lima ya había pagado S/ 50.00 en NP01-00000060');
    expect(a.mensaje).toContain('salió por S/ 30.00');
    expect(a.mensaje).toContain('Sobran S/ 20.00');
  });

  it('en dólares y sin nombre de cliente', () => {
    const a = avisoExcedenteDeAdelanto({ venta: 'NV01-1', origen: 'NP01-1', cobrado: 10, total: 4, moneda: 'USD' });
    expect(a.titulo).toContain('$ 6.00');
    expect(a.mensaje).toMatch(/^el cliente ya había pagado/);
  });
});
