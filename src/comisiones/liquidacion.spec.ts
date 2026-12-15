import { armarLiquidacion, normalizarSueldo } from './liquidacion';

describe('liquidación del mes', () => {
  const usuarios = [
    { id: 1, nombre: 'Nirka', sueldoFijo: '1500.00' },
    { id: 2, nombre: 'Bea', sueldoFijo: null },
    { id: 3, nombre: 'Caja', sueldoFijo: null },
  ];

  it('suma sueldo y comisiones, y separa lo pendiente', () => {
    const r = armarLiquidacion(usuarios, [
      { vendedorId: 1, montoComision: '10.00', estado: 'PENDIENTE' },
      { vendedorId: 1, montoComision: '10.00', estado: 'PAGADO' },
      { vendedorId: 2, montoComision: '5.50', estado: 'PENDIENTE' },
    ]);
    expect(r.filas).toEqual([
      { vendedorId: 1, nombre: 'Nirka', sueldoFijo: 1500, comisiones: 20, comisionesPendientes: 10, totalAPagar: 1520 },
      { vendedorId: 2, nombre: 'Bea', sueldoFijo: 0, comisiones: 5.5, comisionesPendientes: 5.5, totalAPagar: 5.5 },
    ]);
    expect(r.totales).toEqual({ sueldos: 1500, comisiones: 25.5, totalAPagar: 1525.5 });
    expect(r.otros).toEqual([{ id: 3, nombre: 'Caja' }]);
  });

  it('con sueldo y sin comisiones igual aparece', () => {
    const r = armarLiquidacion(usuarios, []);
    expect(r.filas.map((f) => [f.nombre, f.totalAPagar])).toEqual([['Nirka', 1500]]);
  });

  it('normaliza el sueldo', () => {
    expect(normalizarSueldo('1500')).toBe(1500);
    expect(normalizarSueldo(0)).toBeNull();
    expect(normalizarSueldo('')).toBeNull();
    expect(normalizarSueldo(-1)).toBe('invalido');
    expect(normalizarSueldo('abc')).toBe('invalido');
  });
});
