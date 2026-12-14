import {
  etiquetaPeriodo,
  sufijoPeriodo,
  tablaComisionesVendedor,
  tablasComisionesEquipo,
} from './exporte-comisiones';

const linea = (extra: any = {}) => ({
  comprobante: { tipoDoc: 'NV', serie: 'NV01', correlativo: 3, fechaEmision: new Date('2026-11-05T15:00:00Z'), mtoImpVenta: 200 },
  descripcion: 'TALADRO',
  motivo: null,
  cantidad: 2,
  montoComision: 10,
  estado: 'PENDIENTE',
  ...extra,
});
const resumen = {
  mes: 11,
  anio: 2026,
  fechaInicio: null,
  fechaFin: null,
  vendedores: [
    { vendedor: { id: 1, nombre: 'ANA', dni: '11111111' }, totalComision: 15, totalPagado: 5, totalPendiente: 10, cantidadVentas: 2, comisiones: [linea(), linea({ montoComision: 5, estado: 'PAGADO' })] },
    { vendedor: { id: 2, nombre: 'LUIS', dni: '22222222' }, totalComision: 7.5, totalPagado: 0, totalPendiente: 7.5, cantidadVentas: 1, comisiones: [linea({ montoComision: '7.5' })] },
    { vendedor: { id: 3, nombre: 'SIN NADA', dni: '3' }, totalComision: 0, totalPagado: 0, totalPendiente: 0, cantidadVentas: 0, comisiones: [] },
  ],
};

describe('periodo', () => {
  it('mes, rango y día', () => {
    expect(etiquetaPeriodo({ mes: 11, anio: 2026 })).toBe('Noviembre 2026');
    expect(etiquetaPeriodo({ fechaInicio: '2026-11-01', fechaFin: '2026-11-15' })).toBe('Del 2026-11-01 al 2026-11-15');
    expect(etiquetaPeriodo({ fechaInicio: '2026-11-05', fechaFin: '2026-11-05' })).toBe('Día 2026-11-05');
    expect(sufijoPeriodo({ mes: 3, anio: 2026 })).toBe('2026-03');
    expect(sufijoPeriodo({ fechaInicio: '2026-11-01', fechaFin: '2026-11-15' })).toBe('2026-11-01_a_2026-11-15');
  });
});

describe('tablasComisionesEquipo', () => {
  it('resumen por vendedor y detalle, con los montos que ya trae el servicio (no recalcula)', () => {
    const t = tablasComisionesEquipo(resumen);
    expect(t.resumen.filas).toEqual([
      { vendedor: 'ANA', dni: '11111111', lineas: 2, total: 15, pagado: 5, pendiente: 10 },
      { vendedor: 'LUIS', dni: '22222222', lineas: 1, total: 7.5, pagado: 0, pendiente: 7.5 },
    ]);
    expect(t.resumen.totales).toEqual({ lineas: 3, total: 22.5, pagado: 5, pendiente: 17.5 });
    expect(t.detalle.filas).toHaveLength(3);
    expect(t.detalle.filas[0]).toMatchObject({ vendedor: 'ANA', comprobante: 'NV01-00000003', tipo: 'Nota de venta', producto: 'TALADRO', cantidad: 2, totalVenta: 200, comision: 10, estado: 'Pendiente' });
    expect(t.detalle.totales).toEqual({ comision: 22.5 });
    expect(t.resumen.subtitulo).toBe('Noviembre 2026');
  });

  it('respeta el filtro de vendedor de la pantalla', () => {
    const t = tablasComisionesEquipo(resumen, 2);
    expect(t.resumen.filas.map((f) => f.vendedor)).toEqual(['LUIS']);
    expect(t.detalle.filas).toHaveLength(1);
    expect(t.resumen.subtitulo).toBe('Noviembre 2026 · Vendedor: LUIS');
  });

  it('sin comisiones: tablas vacías', () => {
    const t = tablasComisionesEquipo({ mes: 11, anio: 2026, vendedores: [] });
    expect(t.resumen.filas).toEqual([]);
    expect(t.detalle.totales).toEqual({ comision: 0 });
  });
});

describe('tablaComisionesVendedor', () => {
  it('detalle propio con pagado y pendiente en la cabecera', () => {
    const t = tablaComisionesVendedor({ fechaInicio: '2026-11-01', fechaFin: '2026-11-15', totalPagado: 5, totalPendiente: 10, comisiones: [linea(), linea({ montoComision: 5, descripcion: null, motivo: 'Bono' })] });
    expect(t.titulo).toBe('Mis comisiones');
    expect(t.subtitulo).toBe('Del 2026-11-01 al 2026-11-15 · Pagado: S/ 5.00 · Pendiente: S/ 10.00');
    expect(t.filas[1].producto).toBe('Bono');
    expect(t.totales).toEqual({ comision: 15 });
    expect(t.columnas.some((c) => c.clave === 'vendedor')).toBe(false);
    expect(tablaComisionesVendedor({ mes: 11, anio: 2026 }, 'ANA').titulo).toBe('Comisiones de ANA');
  });
});
