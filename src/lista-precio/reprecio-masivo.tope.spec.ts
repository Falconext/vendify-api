import { BadRequestException } from '@nestjs/common';
import {
  ReprecioMasivoService,
  TOPE_PRODUCTOS_REPRECIO,
} from './reprecio-masivo.service';

/**
 * Cuántos productos entran en un reprecio.
 *
 * Antes se cortaba en 1000 sin avisar: un descuento a "Todas" en un catálogo
 * de 1500 dejaba 500 productos con el precio viejo y nadie se enteraba.
 */
describe('ReprecioMasivoService — tope de productos', () => {
  const OP = {
    listaPrecioId: 3,
    operacion: 'DISMINUIR' as const,
    modo: 'PORCENTAJE' as const,
    valor: 10,
  };

  function servicio(cantidad: number) {
    const productos = Array.from({ length: cantidad }, (_, i) => ({
      id: i + 1,
      codigo: `P${i + 1}`,
      descripcion: `Producto ${i + 1}`,
      precioUnitario: 10,
      costoPromedio: 5,
      tipoAfectacionIGV: '10',
      igvPorcentaje: 18,
    }));
    const prisma: any = {
      listaPrecio: {
        findFirst: jest.fn().mockResolvedValue({ id: 3, nombre: 'Mayorista' }),
      },
      producto: {
        // Respeta el `take` como lo haría la base.
        findMany: jest
          .fn()
          .mockImplementation(({ take }) =>
            Promise.resolve(productos.slice(0, take)),
          ),
      },
      listaPrecioItem: { findMany: jest.fn().mockResolvedValue([]) },
      productoCodigoBarras: { findMany: jest.fn().mockResolvedValue([]) },
    };
    return new ReprecioMasivoService(prisma);
  }

  it('con 1500 productos los trae todos (antes se cortaba en 1000)', async () => {
    const { filas } = await servicio(1500).previsualizar(1, {}, OP);
    expect(filas).toHaveLength(1500);
    expect(filas.every((f) => f.precioNuevo === 9)).toBe(true);
  });

  it('justo en el tope todavía se puede', async () => {
    const { filas } = await servicio(TOPE_PRODUCTOS_REPRECIO).previsualizar(
      1,
      {},
      OP,
    );
    expect(filas).toHaveLength(TOPE_PRODUCTOS_REPRECIO);
  });

  it('pasado el tope pide filtrar en vez de aplicar a medias', async () => {
    const s = servicio(TOPE_PRODUCTOS_REPRECIO + 1);
    await expect(s.previsualizar(1, {}, OP)).rejects.toThrow(
      BadRequestException,
    );
    await expect(s.aplicar(1, 9, {}, OP)).rejects.toThrow(
      /Filtra por categoría/,
    );
  });
});
