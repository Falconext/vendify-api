import { fechaEnPeru, pagaComision, wherePedidosDelDia } from './pedido-del-dia';

describe('comisión desde el pedido N° del día', () => {
  it('sin regla pagan todos; con regla 11, del 11 en adelante', () => {
    expect(pagaComision(1, null)).toBe(true);
    expect(pagaComision(1, 1)).toBe(true);
    expect(pagaComision(10, 11)).toBe(false);
    expect(pagaComision(11, 11)).toBe(true);
    expect(pagaComision(25, 6)).toBe(true);
  });

  it('el día se toma en hora de Perú', () => {
    // 23:30 de Lima del 20 = 04:30 UTC del 21.
    expect(fechaEnPeru(new Date('2026-11-21T04:30:00Z'))).toBe('2026-11-20');
  });

  it('cuenta las ventas del vendedor de ese día hasta esta', () => {
    const w: any = wherePedidosDelDia({
      empresaId: 7,
      vendedorId: 3,
      comprobanteId: 99,
      fecha: new Date('2026-11-21T04:30:00Z'),
    });
    expect(w.id).toEqual({ lte: 99 });
    expect(w.fechaEmision.gte.toISOString()).toBe('2026-11-20T05:00:00.000Z');
    expect(w.OR).toEqual([
      { vendedorCampoId: 3 },
      { vendedorCampoId: null, usuarioId: 3 },
    ]);
    expect(w.tipoDoc.notIn).toEqual(expect.arrayContaining(['07', 'COT', 'OT']));
  });
});
