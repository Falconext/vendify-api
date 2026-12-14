/**
 * Precio de compra desde el punto de venta (ferretería, 30-11): "cuando llega
 * algún proveedor y quiero ver el precio de compra, irse hasta inventario
 * tarda un poquito más".
 */
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  HistorialComprasProductoService,
  compraDelProducto,
  costoYMargen,
} from './historial-compras-producto.service';

const linea = (extra: Record<string, unknown> = {}, compra: Record<string, unknown> = {}) => ({
  cantidad: 100,
  precioUnitario: 0.5, // neto
  total: 59, // con IGV
  ...extra,
  compra: {
    id: 7,
    tipoDoc: 'FACTURA',
    serie: 'F001',
    numero: '3218',
    fechaEmision: new Date('2026-07-12'),
    moneda: 'PEN',
    tipoCambio: 1,
    proveedor: { nombre: 'HERRAMIENTAS Y ACCESORIOS S.A.C.', nroDoc: '20538827224' },
    ...compra,
  },
});

const producto = (extra: Record<string, unknown> = {}) => ({
  id: 43185,
  descripcion: 'BISAGRA FIJA 1"X7/8"',
  precioUnitario: 0.9,
  costoPromedio: 0.5,
  costoFijo: 0,
  tipoAfectacionIGV: '10',
  igvPorcentaje: 18,
  ...extra,
});

describe('una línea de compra en el historial', () => {
  it('precio sin IGV (como se guarda), con IGV y documento', () => {
    const c = compraDelProducto(linea());
    expect(c).toMatchObject({
      proveedor: 'HERRAMIENTAS Y ACCESORIOS S.A.C.',
      proveedorDoc: '20538827224',
      documento: 'F001-3218',
      cantidad: 100,
      moneda: 'PEN',
      precioSinIgv: 0.5,
      precioConIgv: 0.59,
      precioConIgvSoles: 0.59,
    });
  });

  it('compra en dólares: muestra el precio en dólares y su equivalente en soles con el TC de esa compra', () => {
    const c = compraDelProducto(linea({ precioUnitario: 10, total: 1180 }, { moneda: 'USD', tipoCambio: 3.75 }));
    expect(c.moneda).toBe('USD');
    expect(c.precioConIgv).toBe(11.8);
    expect(c.precioConIgvSoles).toBe(44.25);
  });

  it('sin proveedor o cantidad 0 no rompe', () => {
    const c = compraDelProducto(linea({ cantidad: 0 }, { proveedor: null }));
    expect(c.proveedor).toBe('Sin proveedor');
    expect(c.precioConIgv).toBe(0.5);
  });
});

describe('costo y margen', () => {
  it('gravado: al costo sin IGV se le suma el IGV para comparar con el precio de venta', () => {
    const m = costoYMargen(producto());
    expect(m.costoSinIgv).toBe(0.5);
    expect(m.costoConIgv).toBe(0.59);
    // (0.90 - 0.59) / 0.90 = 34.4 %
    expect(m.margenPorcentaje).toBe(34.4);
  });

  it('exonerado: el costo no lleva IGV', () => {
    const m = costoYMargen(producto({ tipoAfectacionIGV: '20' }));
    expect(m.costoConIgv).toBe(0.5);
    expect(m.margenPorcentaje).toBe(44.4);
  });

  it('sin costo promedio usa el fijo; sin ninguno, la última compra', () => {
    expect(costoYMargen(producto({ costoPromedio: 0, costoFijo: 0.4 })).costoSinIgv).toBe(0.4);
    const ultima = compraDelProducto(linea({ precioUnitario: 10, total: 1180 }, { moneda: 'USD', tipoCambio: 3.75 }));
    expect(costoYMargen(producto({ costoPromedio: 0, costoFijo: 0 }), ultima).costoSinIgv).toBe(37.5);
  });

  it('sin costo ni precio no inventa un margen', () => {
    expect(costoYMargen(producto({ costoPromedio: 0, costoFijo: 0 })).margenPorcentaje).toBeNull();
    expect(costoYMargen(producto({ precioUnitario: 0 })).margenPorcentaje).toBeNull();
  });
});

describe('el servicio', () => {
  function armar(prod: unknown = producto(), detalles: unknown[] = [linea()]) {
    const prisma: any = {
      producto: { findFirst: jest.fn().mockResolvedValue(prod) },
      detalleCompra: { findMany: jest.fn().mockResolvedValue(detalles) },
    };
    return { s: new HistorialComprasProductoService(prisma), prisma };
  }

  it('quien tiene "ocultar precio de costo" no lo ve, y no se consulta nada', async () => {
    const { s, prisma } = armar();
    await expect(
      s.historial({ empresaId: 1, rol: 'USUARIO_EMPRESA', ocultarPrecioCosto: true }, 43185),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.producto.findFirst).not.toHaveBeenCalled();
  });

  it('el administrador lo ve aunque tenga la marca', async () => {
    const { s } = armar();
    const r = await s.historial({ empresaId: 1, rol: 'ADMIN_EMPRESA', ocultarPrecioCosto: true }, 43185);
    expect(r.compras).toHaveLength(1);
  });

  it('producto de otra empresa: 404', async () => {
    const { s, prisma } = armar(null);
    await expect(s.historial({ empresaId: 1, rol: 'ADMIN_EMPRESA' }, 99)).rejects.toThrow(NotFoundException);
    expect(prisma.producto.findFirst.mock.calls[0][0].where).toEqual({ id: 99, empresaId: 1 });
  });

  it('solo compras registradas de la empresa, sin gastos, las más nuevas primero, hasta 20', async () => {
    const { s, prisma } = armar();
    await s.historial({ empresaId: 1, rol: 'ADMIN_EMPRESA' }, 43185);
    const q = prisma.detalleCompra.findMany.mock.calls[0][0];
    expect(q.where).toEqual({ productoId: 43185, compra: { empresaId: 1, estado: 'REGISTRADO', esGasto: false } });
    expect(q.orderBy[0]).toEqual({ compra: { fechaEmision: 'desc' } });
    expect(q.take).toBe(20);
  });

  it('sin compras registradas devuelve la lista vacía con el costo guardado', async () => {
    const { s } = armar(producto(), []);
    const r = await s.historial({ empresaId: 1, rol: 'ADMIN_EMPRESA' }, 43185);
    expect(r.compras).toEqual([]);
    expect(r.costoSinIgv).toBe(0.5);
  });
});
