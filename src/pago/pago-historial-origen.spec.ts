import { PagoService } from './pago.service';

// La nota de venta que salió de un pedido muestra los adelantos del pedido.
describe('obtenerPagos: pagos de la nota de origen', () => {
  const servicio = (comprobante: any, pagosOrigen: any[] = []) => {
    const findMany = jest.fn().mockResolvedValue(pagosOrigen);
    const s = Object.assign(Object.create(PagoService.prototype), {
      prisma: {
        comprobante: { findUnique: jest.fn().mockResolvedValue(comprobante) },
        pago: { findMany },
      },
    }) as PagoService;
    return { s, findMany };
  };
  const nv = (extra: any = {}) => ({
    id: 10,
    empresaId: 5,
    saldo: 30,
    estadoPago: 'PAGO_PARCIAL',
    comprobanteOrigenId: null,
    origenesExtra: [],
    pagos: [{ id: 1, monto: 20 }],
    ...extra,
  });

  it('sin origen: lo de siempre y lista vacía, sin consultar', async () => {
    const { s, findMany } = servicio(nv());
    const r: any = await s.obtenerPagos(10, 5);
    expect(r.totalPagado).toBe(20);
    expect(r.saldoPendiente).toBe(30);
    expect(r.pagosOrigen).toEqual([]);
    expect(r.adelantosOrigen).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('con pedido de origen y consolidadas: trae sus pagos con el documento', async () => {
    const { s, findMany } = servicio(nv({ comprobanteOrigenId: 7, origenesExtra: [{ origenId: 8 }] }), [
      { id: 3, monto: 50, medioPago: 'YAPE', referencia: '123', comprobanteUrl: null, fecha: new Date(), comprobante: { serie: 'NP01', correlativo: 5 } },
      { id: 4, monto: 10.105, medioPago: 'PLIN', referencia: null, comprobanteUrl: 'u', fecha: new Date(), comprobante: { serie: 'NP01', correlativo: 6 } },
    ]);
    const r: any = await s.obtenerPagos(10, 5);
    expect(findMany.mock.calls[0][0].where).toEqual({ comprobanteId: { in: [7, 8] }, comprobante: { empresaId: 5 } });
    expect(r.pagosOrigen.map((p: any) => p.documento)).toEqual(['NP01-5', 'NP01-6']);
    expect(r.pagosOrigen[0].comprobante).toBeUndefined();
    expect(r.adelantosOrigen).toBe(60.11);
    expect(r.totalPagado).toBe(20);
  });

  it('otra empresa: no encontrado', async () => {
    const { s } = servicio(nv());
    await expect(s.obtenerPagos(10, 99)).rejects.toThrow('Comprobante no encontrado');
  });
});
