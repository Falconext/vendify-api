import { subtituloPagos, tablaPagos } from './exporte-pagos';

const pago = (extra: any = {}) => ({
  fecha: new Date('2026-11-28T15:00:00Z'),
  monto: 50.5,
  medioPago: 'YAPE',
  referencia: 'abc123',
  observacion: null,
  dirigidoA: 'VENDEDOR',
  vendedorNombre: 'LUIS',
  usuario: { nombre: 'CAJA 1' },
  comprobante: { serie: 'NV01', correlativo: 12, cliente: { nombre: 'ANA', nroDoc: '12345678' } },
  ...extra,
});

describe('tablaPagos', () => {
  it('una fila por pago, con el monto como número y el total al pie', () => {
    const t = tablaPagos([pago(), pago({ monto: '20', referencia: null, dirigidoA: null })]);
    expect(t.filas).toHaveLength(2);
    expect(t.filas[0]).toMatchObject({
      documento: 'NV01-00000012',
      cliente: 'ANA',
      docCliente: '12345678',
      medioPago: 'YAPE',
      referencia: 'ABC123',
      dirigidoA: 'Vendedor',
      vendedor: 'LUIS',
      registro: 'CAJA 1',
      monto: 50.5,
    });
    expect(t.filas[1]).toMatchObject({ referencia: '', dirigidoA: '', monto: 20 });
    expect(t.totales).toEqual({ monto: 70.5 });
  });

  it('un pago sin comprobante ni usuario no rompe', () => {
    const t = tablaPagos([pago({ comprobante: null, usuario: null })]);
    expect(t.filas[0]).toMatchObject({ documento: '', cliente: '', registro: '' });
  });

  it('sin pagos: tabla vacía con total 0', () => {
    const t = tablaPagos([]);
    expect(t.filas).toEqual([]);
    expect(t.totales).toEqual({ monto: 0 });
  });
});

describe('subtituloPagos', () => {
  it('nombra el rango y los filtros puestos', () => {
    expect(subtituloPagos({ fechaInicio: '2026-11-01', fechaFin: '2026-11-28', medioPago: 'yape', search: ' ana ' }))
      .toBe('Del 2026-11-01 al 2026-11-28 · Medio de pago: YAPE · Búsqueda: "ana"');
    expect(subtituloPagos({})).toBe('Todas las fechas');
  });
});
