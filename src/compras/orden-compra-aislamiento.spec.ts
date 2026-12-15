/**
 * El proveedor y la sede de la orden llegan en el cuerpo. Al crear se validaba
 * el proveedor; al editar (PUT /orden-compra/:id) se guardaba cualquiera, y la
 * sede no se revisaba nunca.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { OrdenCompraService } from './orden-compra.service';

const EMPRESA = 5;

function armar({ proveedorPropio = true, sedePropia = true } = {}) {
  const prisma: any = {
    ordenCompra: {
      findFirst: jest.fn(async () => ({ id: 1, estado: 'PENDIENTE' })),
      update: jest.fn(async ({ data }: any) => ({ id: 1, numero: 1, ...data })),
      create: jest.fn(async ({ data }: any) => ({ id: 1, numero: 1, ...data })),
    },
    detalleOrdenCompra: { deleteMany: jest.fn(async () => ({ count: 0 })) },
    producto: { count: jest.fn(async ({ where }: any) => where.id.in.length) },
    cliente: {
      findFirst: jest.fn(async ({ where }: any) =>
        proveedorPropio && where.empresaId === EMPRESA ? { id: where.id } : null,
      ),
    },
    sede: {
      count: jest.fn(async ({ where }: any) =>
        sedePropia && where.empresaId === EMPRESA ? where.id.in.length : 0,
      ),
    },
  };
  const service = Object.create(OrdenCompraService.prototype);
  service.prisma = prisma;
  service.comprasService = {
    afectacionGravadaPorProducto: jest.fn(async () => new Map()),
  };
  return { service, prisma };
}

const dto = (extra: Record<string, unknown> = {}) => ({
  proveedorId: 7,
  detalles: [{ productoId: 10, descripcion: 'X', cantidad: 1, precioUnitario: 10 }],
  ...extra,
});

describe('Orden de compra: proveedor y sede de la empresa', () => {
  it('editar rechaza un proveedor de otra empresa y no escribe', async () => {
    const { service, prisma } = armar({ proveedorPropio: false });
    await expect(service.actualizar(EMPRESA, 1, dto())).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.cliente.findFirst.mock.calls[0][0].where).toEqual({
      id: 7,
      empresaId: EMPRESA,
    });
    expect(prisma.detalleOrdenCompra.deleteMany).not.toHaveBeenCalled();
    expect(prisma.ordenCompra.update).not.toHaveBeenCalled();
  });

  it('editar rechaza una sede de otra empresa y no escribe', async () => {
    const { service, prisma } = armar({ sedePropia: false });
    await expect(
      service.actualizar(EMPRESA, 1, dto({ sedeId: 99 })),
    ).rejects.toThrow(new BadRequestException('La sede no pertenece a la empresa'));
    expect(prisma.detalleOrdenCompra.deleteMany).not.toHaveBeenCalled();
    expect(prisma.ordenCompra.update).not.toHaveBeenCalled();
  });

  it('crear rechaza una sede de otra empresa', async () => {
    const { service, prisma } = armar({ sedePropia: false });
    await expect(
      service.crear(EMPRESA, 1, dto({ sedeId: 99 })),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.ordenCompra.create).not.toHaveBeenCalled();
  });

  it('editar con proveedor y sede propios sí guarda', async () => {
    const { service, prisma } = armar();
    await service.actualizar(EMPRESA, 1, dto({ sedeId: 3 }));
    expect(prisma.ordenCompra.update).toHaveBeenCalled();
    expect(prisma.ordenCompra.update.mock.calls[0][0].data).toMatchObject({
      proveedorId: 7,
      sedeId: 3,
    });
  });

  it('sin sede en el cuerpo no consulta sedes', async () => {
    const { service, prisma } = armar();
    await service.actualizar(EMPRESA, 1, dto());
    expect(prisma.sede.count).not.toHaveBeenCalled();
  });
});
