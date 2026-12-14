import { gratuitasSinValor, lineasACero, mensajeGratuitasSinValor, mensajeLineasACero, valorReferencialGratuito } from './linea-a-cero';

describe('lineasACero', () => {
  it('una línea gravada a S/ 0 se rechaza (HENKO B001-2905)', () => {
    const lineas = [
      { descripcion: '2 BUFANDAS REGALO', tipAfeIgv: 10, mtoValorVenta: 0 },
      { descripcion: 'DELIVERY', tipAfeIgv: 10, mtoValorVenta: 4.24 },
    ];
    expect(lineasACero(lineas).map((l) => l.descripcion)).toEqual(['2 BUFANDAS REGALO']);
  });

  it('exonerada o inafecta a S/ 0 también', () => {
    expect(lineasACero([{ tipAfeIgv: 20, mtoValorVenta: 0 }, { tipAfeIgv: '30', mtoValorVenta: '0.00' }])).toHaveLength(2);
  });

  it('las gratuitas pasan: su precio de venta es 0 por definición', () => {
    expect(lineasACero([13, 15, 21, 31, 37].map((t) => ({ tipAfeIgv: t, mtoValorVenta: 0 })))).toEqual([]);
  });

  it('un céntimo ya es una venta', () => {
    expect(lineasACero([{ tipAfeIgv: 10, mtoValorVenta: 0.01 }])).toEqual([]);
    expect(lineasACero([{ tipAfeIgv: 10, mtoValorVenta: 0.004 }])).toHaveLength(1);
  });

  it('el mensaje nombra los productos', () => {
    expect(mensajeLineasACero([{ descripcion: '6 REGALOS BUFANDAS', tipAfeIgv: 10, mtoValorVenta: 0 }])).toMatch(
      /S\/ 0.*6 REGALOS BUFANDAS.*gratuitos/,
    );
  });
});

describe('gratuitas sin valor (IRBA B0A1-20)', () => {
  it('una gratuita en S/ 0 toma el precio del catálogo como valor referencial', () => {
    expect(valorReferencialGratuito(0, '80.000000')).toBe(80);
    expect(valorReferencialGratuito(25, 80)).toBe(25);
    expect(valorReferencialGratuito(0, null)).toBe(0);
  });

  it('la gratuita que sigue en 0 se frena con un mensaje claro', () => {
    const lineas = [
      { descripcion: 'SAROPET 10 - 20 KG', tipAfeIgv: 14, mtoValorVenta: 0 },
      { descripcion: 'MUESTRA', tipAfeIgv: '15', mtoValorVenta: 6.78 },
      { descripcion: 'NORMAL', tipAfeIgv: 10, mtoValorVenta: 0 },
    ];
    expect(gratuitasSinValor(lineas).map((l) => l.descripcion)).toEqual(['SAROPET 10 - 20 KG']);
    expect(mensajeGratuitasSinValor(gratuitasSinValor(lineas))).toMatch(/valor.*SAROPET 10 - 20 KG.*precio normal/);
  });
});
