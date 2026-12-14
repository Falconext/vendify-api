/**
 * IRBA (25-11): "una nota de 5,000 y solo le facturé 3,000; la diferencia no
 * aparece y mis ventas totales bajan". La nota convertida en parte sigue
 * contando en los reportes, pero solo por lo que no se facturó.
 */
import { notasEnParte, saldoDeNota, whereDeNotasEnParte } from './notas-en-parte';

const linea = (productoId: number | null, cantidad: number, precio: number, descripcion = `P${productoId}`) => ({
  productoId,
  descripcion,
  cantidad,
  mtoPrecioUnitario: precio,
  mtoValorVenta: Math.round((precio * cantidad * 100) / 1.18) / 100,
  igv: Math.round((precio * cantidad - (precio * cantidad) / 1.18) * 100) / 100,
});

// NV de S/ 5,000: 3 productos (S/ 3,000) van a factura, 2 (S/ 2,000) quedan.
const NOTA = {
  id: 10,
  tipoDoc: 'NV',
  mtoImpVenta: 5000,
  mtoIGV: 762.71,
  detalles: [linea(1, 1, 1000), linea(2, 1, 1000), linea(3, 1, 1000), linea(4, 1, 1000), linea(5, 1, 1000)],
};
const FACTURA = [{ mtoImpVenta: 3000, detalles: [1, 2, 3].map((p) => ({ productoId: p, cantidad: 1, descripcion: `P${p}` })) }];
const formal = (mtoImpVenta: number, detalles: any[]) => [{ mtoImpVenta, detalles }];

describe('saldoDeNota', () => {
  it('nota de 5,000 con factura de 3,000 → cuenta 2,000 y los 2 productos que faltan', () => {
    const s = saldoDeNota(NOTA, FACTURA)!;
    expect(s.mtoImpVenta).toBe(2000);
    expect(s.mtoIGV).toBeCloseTo(305.08, 2);
    expect(s.detalles.map((d) => d.productoId)).toEqual([4, 5]);
    expect(s.enParte).toBe(true);
    expect(s.id).toBe(10);
  });

  it('facturada completa → no cuenta (como antes)', () => {
    const todo = formal(5000, [1, 2, 3, 4, 5].map((p) => ({ productoId: p, cantidad: 1 })));
    expect(saldoDeNota(NOTA, todo)).toBeNull();
  });

  it('cantidades en parte: 10 unidades, 4 facturadas → 6', () => {
    const nota = { id: 1, mtoImpVenta: 100, detalles: [linea(7, 10, 10)] };
    const s = saldoDeNota(nota, formal(40, [{ productoId: 7, cantidad: 4 }]))!;
    expect(s.mtoImpVenta).toBe(60);
    expect(s.detalles[0].cantidad).toBe(6);
  });

  it('con descuento global: el saldo lleva su parte del descuento', () => {
    // Líneas por 5,000, nota cobrada en 4,500 (10% global).
    const s = saldoDeNota({ ...NOTA, mtoImpVenta: 4500 }, formal(2700, FACTURA[0].detalles))!;
    expect(s.mtoImpVenta).toBe(1800);
  });

  it('su formal se anuló → vuelve a contar entera', () => {
    const s = saldoDeNota(NOTA, [])!;
    expect(s.mtoImpVenta).toBe(5000);
    expect(s.detalles).toHaveLength(5);
  });

  it('una línea "ENVÍO" sin facturar sí es saldo', () => {
    const nota = { id: 3, mtoImpVenta: 110, detalles: [linea(1, 1, 100), linea(null, 1, 10, 'ENVÍO DELIVERY')] };
    expect(saldoDeNota(nota, formal(100, [{ productoId: 1, cantidad: 1 }]))!.mtoImpVenta).toBe(10);
  });

  it('NV01-216: la boleta cambió la cantidad pero cobró lo mismo → no hay saldo', () => {
    const nota = { id: 4762, mtoImpVenta: 148, detalles: [{ productoId: 7741, cantidad: 265, mtoPrecioUnitario: 110, mtoValorVenta: 110, igv: 0 }, { productoId: 7744, cantidad: 2, mtoPrecioUnitario: 19, mtoValorVenta: 38, igv: 0 }] };
    const boleta = formal(148, [{ productoId: 7744, cantidad: 2 }, { productoId: 7741, cantidad: 1 }]);
    expect(saldoDeNota(nota, boleta)).toBeNull();
  });

  it('las líneas dicen más de lo que falta en dinero → el saldo se topa y las líneas se achican', () => {
    // Faltan 2 productos de 1000 por líneas, pero la factura ya cobró 4000.
    const s = saldoDeNota(NOTA, formal(4000, FACTURA[0].detalles))!;
    expect(s.mtoImpVenta).toBe(1000);
    expect(s.detalles.reduce((a, d) => a + d.cantidad, 0)).toBeCloseTo(1, 6);
  });
});

describe('whereDeNotasEnParte', () => {
  it('cambia el filtro de convertidas y conserva el resto del where', () => {
    const w = whereDeNotasEnParte({
      empresaId: 5,
      sedeId: 2,
      fechaEmision: { gte: 'a' },
      tipoDoc: { notIn: ['07'] },
      AND: [{ NOT: { algo: true } }],
    });
    expect(w).toEqual({
      empresaId: 5,
      sedeId: 2,
      fechaEmision: { gte: 'a' },
      tipoDoc: { notIn: ['07'] },
      AND: [
        { tipoDoc: { in: ['NP', 'TICKET', 'NV', 'RH', 'CP'] } },
        { comprobantesDerivados: { some: {} } },
        { consolidadoEn: { is: null } },
      ],
    });
  });
});

describe('notasEnParte', () => {
  it('cruza cada nota con sus formales vigentes', async () => {
    const prisma = {
      comprobante: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([NOTA, { ...NOTA, id: 11 }])
          .mockResolvedValueOnce([
            { comprobanteOrigenId: 10, ...FACTURA[0] },
            { comprobanteOrigenId: 11, mtoImpVenta: 5000, detalles: [1, 2, 3, 4, 5].map((p) => ({ productoId: p, cantidad: 1 })) },
          ]),
      },
    };
    const r = await notasEnParte(prisma, { empresaId: 5 });
    expect(r.map((n) => [n.id, n.mtoImpVenta])).toEqual([[10, 2000]]);
    expect(prisma.comprobante.findMany.mock.calls[1][0].where).toEqual({
      comprobanteOrigenId: { in: [10, 11] },
      estadoEnvioSunat: { not: 'ANULADO' },
    });
  });

  it('sin notas en parte no hace más consultas', async () => {
    const prisma = {
      comprobante: { findMany: jest.fn().mockResolvedValue([]) },
    };
    expect(await notasEnParte(prisma, { empresaId: 5 })).toEqual([]);
    expect(prisma.comprobante.findMany).toHaveBeenCalledTimes(1);
  });
});
