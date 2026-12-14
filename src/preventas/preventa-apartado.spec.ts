import { cargarApartadoPorProducto, olvidarInterruptorPreventa } from './preventa-stock';

/**
 * `apartadoPreventa` del catálogo del punto de venta: cuánto del stock de cada
 * producto o variante ya es de un pedido en preventa. El POS lo resta para no
 * prometer unidades ajenas.
 */
describe('cargarApartadoPorProducto', () => {
  beforeEach(() => olvidarInterruptorPreventa());

  const armar = (activa: boolean, lineas: any[] = []) => ({
    empresa: { findUnique: jest.fn().mockResolvedValue({ preventaEnPedidos: activa }) },
    detalleComprobante: { findMany: jest.fn().mockResolvedValue(lineas) },
  });

  it('empresa sin el interruptor: mapa vacío y ninguna consulta de líneas', async () => {
    const prisma = armar(false, [{ productoId: 6457, cantidadAsignada: 4 }]);
    const r = await cargarApartadoPorProducto(prisma, { empresaId: 9, productoIds: [6457], sedeId: 1 });
    expect(r.size).toBe(0);
    expect(prisma.detalleComprobante.findMany).not.toHaveBeenCalled();
    // La segunda vez ni siquiera lee el interruptor (memoria).
    await cargarApartadoPorProducto(prisma, { empresaId: 9, productoIds: [6457], sedeId: 1 });
    expect(prisma.empresa.findUnique).toHaveBeenCalledTimes(1);
  });

  it('suma lo apartado por producto (dos pedidos sobre la misma variante)', async () => {
    const prisma = armar(true, [
      { productoId: 6457, cantidadAsignada: 3, unidadesPorPaquete: null },
      { productoId: 6457, cantidadAsignada: 1, unidadesPorPaquete: null },
      { productoId: 70, cantidadAsignada: 2, unidadesPorPaquete: 10 },
    ]);
    const r = await cargarApartadoPorProducto(prisma, { empresaId: 9, productoIds: [6457, 70, 80], sedeId: 1 });
    expect(r.get(6457)).toBe(4);
    // Paquetes: en unidades de stock.
    expect(r.get(70)).toBe(20);
    expect(r.has(80)).toBe(false);
  });

  it('una sola consulta, solo líneas abiertas con algo apartado, de esa sede y esa empresa', async () => {
    const prisma = armar(true);
    await cargarApartadoPorProducto(prisma, { empresaId: 9, productoIds: [5, 5, 0, 6], sedeId: 3 });
    expect(prisma.detalleComprobante.findMany).toHaveBeenCalledTimes(1);
    const where = prisma.detalleComprobante.findMany.mock.calls[0][0].where;
    expect(where.esPreventa).toBe(true);
    expect(where.productoId).toEqual({ in: [5, 6] });
    expect(where.cantidadAsignada).toEqual({ gt: 0 });
    expect(where.comprobante).toMatchObject({ empresaId: 9, tipoDoc: 'NP', sedeId: 3 });
  });

  it('sin sede cuenta todas las sedes', async () => {
    const prisma = armar(true);
    await cargarApartadoPorProducto(prisma, { empresaId: 9, productoIds: [5] });
    expect(prisma.detalleComprobante.findMany.mock.calls[0][0].where.comprobante.sedeId).toBeUndefined();
  });

  it('sin productos no consulta nada', async () => {
    const prisma = armar(true);
    expect((await cargarApartadoPorProducto(prisma, { empresaId: 9, productoIds: [] })).size).toBe(0);
    expect(prisma.empresa.findUnique).not.toHaveBeenCalled();
  });
});

/** El escaneo del POS (`GET productos/barcode/:codigo`) no pasa por el listado. */
describe('ProductoService.conApartadoPreventa', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { ProductoService } = require('../producto/producto.service');
  beforeEach(() => olvidarInterruptorPreventa());

  const armar = (activa: boolean, lineas: any[] = []) => {
    const service = Object.create(ProductoService.prototype);
    service.prisma = {
      empresa: { findUnique: jest.fn().mockResolvedValue({ preventaEnPedidos: activa }) },
      detalleComprobante: { findMany: jest.fn().mockResolvedValue(lineas) },
    };
    return service;
  };

  it('sin el interruptor devuelve el MISMO objeto y no consulta líneas', async () => {
    const service = armar(false);
    const producto = { id: 6457, stock: 4 };
    expect(await service.conApartadoPreventa(9, producto, 1)).toBe(producto);
    expect(service.prisma.detalleComprobante.findMany).not.toHaveBeenCalled();
  });

  it('con preventas agrega lo apartado al producto y a sus variantes', async () => {
    const service = armar(true, [
      { productoId: 6457, cantidadAsignada: 3 },
      { productoId: 6457, cantidadAsignada: 1 },
    ]);
    const r = await service.conApartadoPreventa(9, { id: 6400, variantes: [{ id: 6457 }, { id: 6458 }] }, 1);
    expect(r.apartadoPreventa).toBe(0);
    expect(r.variantes).toEqual([
      { id: 6457, apartadoPreventa: 4 },
      { id: 6458, apartadoPreventa: 0 },
    ]);
  });

  it('respuestas que no son un producto (varias coincidencias, null) pasan tal cual', async () => {
    const service = armar(true);
    const varias = { multipleMatches: true, count: 3 };
    expect(await service.conApartadoPreventa(9, varias, 1)).toBe(varias);
    expect(await service.conApartadoPreventa(9, null, 1)).toBeNull();
    expect(service.prisma.empresa.findUnique).not.toHaveBeenCalled();
  });

  it('si la consulta falla, el escaneo sigue', async () => {
    const service = armar(true);
    service.prisma.detalleComprobante.findMany.mockRejectedValue(new Error('base caída'));
    const producto = { id: 6457 };
    expect(await service.conApartadoPreventa(9, producto, 1)).toBe(producto);
  });
});
