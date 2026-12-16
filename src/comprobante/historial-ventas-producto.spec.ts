import {
  ESTADOS_FUERA,
  TIPOS_VENTA,
  rangoLima,
  ventaDelProducto,
  whereVentasDelProducto,
} from './historial-ventas-producto';
import { HistorialVentasProductoService } from './historial-ventas-producto.service';

const linea = (extra: Record<string, any> = {}) => ({
  id: 9,
  productoId: 7,
  descripcion: 'CLAVO 2"',
  unidad: 'NIU',
  cantidad: 2,
  mtoPrecioUnitario: 90,
  mtoValorVenta: 152.54,
  igv: 27.46,
  tipAfeIgv: 10,
  mtoDescuento: 20,
  comboId: null,
  unidadesPorPaquete: null,
  producto: { id: 7, descripcion: 'CLAVO 2"' },
  comprobante: {
    id: 55,
    tipoDoc: '03',
    serie: 'B0A1',
    correlativo: 12,
    fechaEmision: new Date('2026-12-01T15:00:00Z'),
    tipoMoneda: 'PEN',
    vendedorCampoNombre: null,
    usuario: { nombre: 'Rosa' },
    cliente: { id: 3, nombre: 'JUAN PEREZ', nroDoc: '71820888' },
    sede: { id: 1, nombre: 'Principal' },
  },
  ...extra,
});

describe('historial de ventas por producto: la fila', () => {
  it('precio por unidad = lo cobrado con IGV ya con el descuento; el de lista aparte', () => {
    const v = ventaDelProducto(linea(), 7);
    expect(v.precioUnitario).toBe(90);
    expect(v.precioLista).toBe(100); // 90 + 20 de descuento / 2 u.
    expect(v.importe).toBe(180);
    expect(v.documento).toBe('B0A1-00000012');
    expect(v.tipoDocLabel).toBe('Boleta');
    expect(v.cliente).toEqual({
      id: 3,
      nombre: 'JUAN PEREZ',
      nroDoc: '71820888',
    });
    expect(v.variante).toBeNull();
    expect(v.enCombo).toBe(false);
  });

  it('sin descuento no hay precio de lista', () => {
    expect(
      ventaDelProducto(linea({ mtoDescuento: 0 }), 7).precioLista,
    ).toBeNull();
  });

  it('gratuita (obsequio): precio 0 aunque el campo guarde el valor referencial', () => {
    const v = ventaDelProducto(
      linea({
        tipAfeIgv: 15,
        mtoPrecioUnitario: 84.75,
        mtoValorVenta: 169.5,
        igv: 0,
      }),
      7,
    );
    expect(v.gratuito).toBe(true);
    expect(v.precioUnitario).toBe(0);
    expect(v.importe).toBe(0);
    expect(v.precioLista).toBeNull();
  });

  it('variante: lleva su nombre; componente de kit: marcado', () => {
    const v = ventaDelProducto(
      linea({
        productoId: 8,
        producto: { id: 8, descripcion: 'POLO ROJO M' },
        comboId: 4,
      }),
      7,
    );
    expect(v.variante).toBe('POLO ROJO M');
    expect(v.enCombo).toBe(true);
  });

  it('venta en dólares y vendedor de campo', () => {
    const v = ventaDelProducto(
      linea({
        comprobante: {
          ...linea().comprobante,
          tipoMoneda: 'USD',
          vendedorCampoNombre: 'Ana',
        },
      }),
      7,
    );
    expect(v.moneda).toBe('USD');
    expect(v.vendedor).toBe('Ana');
  });

  it('no expone costos', () => {
    const v: any = ventaDelProducto(
      linea({
        costoUnitario: 50,
        producto: { id: 7, descripcion: 'x', costoPromedio: 50 },
      }),
      7,
    );
    expect(JSON.stringify(v)).not.toMatch(/costo/i);
  });
});

describe('historial de ventas por producto: el where', () => {
  const base = { empresaId: 1, productoIds: [7, 8] };

  it('solo ventas reales, sin anuladas ni rechazadas, ni cotizaciones', () => {
    const w: any = whereVentasDelProducto(base);
    expect(w.productoId).toEqual({ in: [7, 8] });
    expect(w.comprobante.empresaId).toBe(1);
    expect(w.comprobante.estadoEnvioSunat).toEqual({ notIn: ESTADOS_FUERA });
    expect(ESTADOS_FUERA).toEqual(['ANULADO', 'RECHAZADO']);
    expect(w.comprobante.tipoDoc.in).toEqual(TIPOS_VENTA);
    for (const t of ['COT', 'OT', '07', '08'])
      expect(TIPOS_VENTA).not.toContain(t);
  });

  it('la nota contada en un formal vigente que lleva el producto no sale (sin doble conteo)', () => {
    const w: any = whereVentasDelProducto(base);
    const not = w.comprobante.NOT;
    expect(not.tipoDoc.in).toEqual(expect.arrayContaining(['NV', 'NP']));
    const [derivados, consolidada] = not.OR;
    expect(derivados.comprobantesDerivados.some.estadoEnvioSunat).toEqual({
      notIn: ESTADOS_FUERA,
    });
    expect(derivados.comprobantesDerivados.some.detalles).toEqual({
      some: { productoId: { in: [7, 8] } },
    });
    expect(consolidada.consolidadoEn.is.formal.estadoEnvioSunat).toEqual({
      notIn: ESTADOS_FUERA,
    });
  });

  it('cliente, fechas de Lima, sede principal con lo viejo sin sede y vendedor', () => {
    const w: any = whereVentasDelProducto({
      ...base,
      clienteId: 3,
      fechaInicio: '2026-12-01',
      fechaFin: '2026-12-15',
      sedeId: 2,
      sedeEsPrincipal: true,
      usuarioId: 40,
    });
    expect(w.comprobante.clienteId).toBe(3);
    expect(w.comprobante.fechaEmision.gte.toISOString()).toBe(
      '2026-12-01T05:00:00.000Z',
    );
    expect(w.comprobante.fechaEmision.lte.toISOString()).toBe(
      '2026-12-16T04:59:59.999Z',
    );
    expect(w.comprobante.AND[0]).toEqual({
      OR: [{ sedeId: 2 }, { sedeId: null }],
    });
    expect(w.comprobante.AND[1].OR).toEqual(
      expect.arrayContaining([
        { usuarioId: 40 },
        { vendedorCampoId: 40 },
        { comprobanteOrigen: { usuarioId: 40 } },
      ]),
    );
  });

  it('fechas inválidas se ignoran', () => {
    expect(rangoLima('15/12/2026', '')).toBeUndefined();
    expect(
      (whereVentasDelProducto({ ...base, fechaInicio: 'x' }) as any).comprobante
        .fechaEmision,
    ).toBeUndefined();
  });
});

describe('historial de ventas por producto: alcance del usuario', () => {
  const armar = () => {
    const prisma: any = {
      producto: {
        findFirst: jest.fn().mockResolvedValue({
          id: 7,
          descripcion: 'CLAVO',
          variantes: [{ id: 8 }],
        }),
      },
      sede: { findFirst: jest.fn().mockResolvedValue(null) },
      detalleComprobante: {
        findMany: jest.fn().mockResolvedValue([linea()]),
        count: jest.fn().mockResolvedValue(1),
        findFirst: jest.fn().mockResolvedValue(linea()),
      },
    };
    return { prisma, svc: new HistorialVentasProductoService(prisma) };
  };

  it('cajero: queda en su sede y en sus ventas, pida lo que pida', async () => {
    const { prisma, svc } = armar();
    const r = await svc.historial(
      { id: 40, rol: 'USUARIO_EMPRESA', empresaId: 1, sedeId: 2 },
      7,
      { sedeId: 9 },
    );
    const w = prisma.detalleComprobante.findMany.mock.calls[0][0].where;
    expect(w.productoId).toEqual({ in: [7, 8] });
    expect(w.comprobante.AND).toEqual([
      { sedeId: 2 },
      expect.objectContaining({
        OR: expect.arrayContaining([{ usuarioId: 40 }]),
      }),
    ]);
    expect(r.sedeId).toBe(2);
  });

  it('dueño: elige sede; con cliente trae la última venta sin el rango de fechas', async () => {
    const { prisma, svc } = armar();
    const r = await svc.historial(
      { id: 1, rol: 'ADMIN_EMPRESA', empresaId: 1 },
      7,
      {
        sedeId: '3',
        clienteId: '5',
        fechaInicio: '2026-01-01',
        fechaFin: '2026-01-31',
        page: '2',
        limit: '500',
      },
    );
    const llamada = prisma.detalleComprobante.findMany.mock.calls[0][0];
    expect(llamada.where.comprobante.AND).toEqual([{ sedeId: 3 }]);
    expect(llamada.skip).toBe(50);
    expect(llamada.take).toBe(50);
    const ultima = prisma.detalleComprobante.findFirst.mock.calls[0][0].where;
    expect(ultima.comprobante.clienteId).toBe(5);
    expect(ultima.comprobante.fechaEmision).toBeUndefined();
    expect(r.ultimaVenta?.precioUnitario).toBe(90);
  });

  it('producto de otra empresa: 404', async () => {
    const { prisma, svc } = armar();
    prisma.producto.findFirst.mockResolvedValue(null);
    await expect(
      svc.historial({ id: 1, rol: 'ADMIN_EMPRESA', empresaId: 1 }, 7),
    ).rejects.toThrow('Producto no encontrado');
  });
});
