import { filtrarCuentasPorCobrar, tablaCuentasPorCobrar, textoDias } from './exporte-cuentas-por-cobrar';

const cuenta = (extra: any = {}) => ({
  fechaEmision: new Date('2026-11-10T15:00:00Z'),
  serie: 'f001',
  correlativo: 7,
  tipoDoc: '01',
  tipoMoneda: 'PEN',
  mtoImpVenta: 300,
  saldo: 120,
  estadoPago: 'PAGO_PARCIAL',
  cliente: { id: 5, nombre: 'ANA SAC', nroDoc: '20123456789', telefono: '999' },
  usuario: { nombre: 'LUIS' },
  sede: { nombre: 'Principal' },
  vencimiento: { fecha: '2026-11-20', dias: -8, situacion: 'VENCIDO' },
  ...extra,
});

describe('filtrarCuentasPorCobrar', () => {
  const lista = [
    cuenta(),
    cuenta({ cliente: { id: 6, nombre: 'BETO' }, vencimiento: { fecha: '2026-12-01', dias: 3, situacion: 'POR_VENCER' } }),
  ];
  it('sin filtros devuelve todo', () => {
    expect(filtrarCuentasPorCobrar(lista, {})).toHaveLength(2);
  });
  it('por cliente y por vencimiento, como la pantalla', () => {
    expect(filtrarCuentasPorCobrar(lista, { clienteId: 6 }).map((c) => c.cliente.nombre)).toEqual(['BETO']);
    expect(filtrarCuentasPorCobrar(lista, { vencimiento: 'VENCIDO' }).map((c) => c.cliente.nombre)).toEqual(['ANA SAC']);
    expect(filtrarCuentasPorCobrar(lista, { clienteId: 6, vencimiento: 'VENCIDO' })).toEqual([]);
  });
  it('un vencimiento desconocido no filtra', () => {
    expect(filtrarCuentasPorCobrar(lista, { vencimiento: 'CUALQUIERA' })).toHaveLength(2);
  });
});

describe('textoDias', () => {
  it('atraso, por vencer y hoy', () => {
    expect(textoDias(-8)).toBe('8 días de atraso');
    expect(textoDias(-1)).toBe('1 día de atraso');
    expect(textoDias(3)).toBe('Vence en 3 días');
    expect(textoDias(0)).toBe('Vence hoy');
  });
});

describe('tablaCuentasPorCobrar', () => {
  it('arma filas con montos numéricos y totales', () => {
    const t = tablaCuentasPorCobrar([cuenta(), cuenta({ saldo: '30.5', mtoImpVenta: 30.5, vendedorCampoNombre: 'CAMPO' })]);
    expect(t.filas[0]).toMatchObject({
      documento: 'F001-00000007',
      tipo: 'Factura',
      cliente: 'ANA SAC',
      vendedor: 'LUIS',
      total: 300,
      saldo: 120,
      plazo: '8 días de atraso',
      situacion: 'Vencido',
      estado: 'Pago parcial',
    });
    expect(t.filas[1].vendedor).toBe('CAMPO');
    expect(t.totales).toEqual({ total: 330.5, saldo: 150.5 });
    expect(t.columnas.some((c) => c.clave === 'moneda')).toBe(false);
    expect(t.columnas.find((c) => c.clave === 'saldo')?.titulo).toBe('Saldo S/');
  });

  it('con soles y dólares no suma: agrega la columna Moneda y quita el TOTAL', () => {
    const t = tablaCuentasPorCobrar([cuenta(), cuenta({ tipoMoneda: 'USD' })]);
    expect(t.totales).toBeUndefined();
    expect(t.columnas.some((c) => c.clave === 'moneda')).toBe(true);
    expect(t.filas.map((f) => f.moneda)).toEqual(['PEN', 'USD']);
  });

  it('aplica los filtros de pantalla y los nombra en la cabecera', () => {
    const t = tablaCuentasPorCobrar(
      [cuenta(), cuenta({ cliente: { id: 6, nombre: 'BETO' } })],
      { clienteId: 6, vencimiento: 'VENCIDO', estadoPago: 'PAGO_PARCIAL', search: 'be' },
    );
    expect(t.filas).toHaveLength(1);
    expect(t.subtitulo).toBe('Todas las fechas · Estado: Pago parcial · Vencimiento: Vencido · Cliente: BETO · Búsqueda: "be"');
  });
});
