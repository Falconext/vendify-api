/**
 * Kits con tallas/colores (pedido 2026-11-13, pañales para mascotas): el kit
 * debe llevar la talla, no el producto padre. Con el padre se descontaba un
 * stock que nadie mira y se costeaba con el costo del padre.
 */
import { CombosService } from './combos.service';
import { resolverItemsDeKit, validarSinPadresConVariantes } from './kit-variantes';

const PADRE = { id: 10, descripcion: 'Pañal Clásico', precioUnitario: 38, _count: { variantes: 3 } };
const TALLA_M = { id: 11, descripcion: 'Pañal Clásico - M', precioUnitario: 38, _count: { variantes: 0 } };
const TALLA_L = { id: 12, descripcion: 'Pañal Clásico - L', precioUnitario: 38, _count: { variantes: 0 } };
const TODOS = [PADRE, TALLA_M, TALLA_L];

const prismaFalso = (itemsActuales: number[] = []) => ({
  producto: {
    findMany: jest.fn(({ where }: any) =>
      Promise.resolve(TODOS.filter((p) => where.id.in.includes(p.id))),
    ),
  },
  combo: {
    create: jest.fn(({ data }: any) => Promise.resolve({ id: 1, ...data, items: [] })),
    findFirst: jest.fn().mockResolvedValue({
      id: 1,
      items: itemsActuales.map((productoId) => ({ productoId, cantidad: 1, producto: null })),
    }),
    update: jest.fn(({ data }: any) => Promise.resolve({ id: 1, ...data, items: [] })),
  },
  comboItem: { deleteMany: jest.fn().mockResolvedValue({}) },
}) as any;

const dto = (items: any[], precioCombo = 70) => ({ nombre: 'Pack pañales', precioCombo, items }) as any;

describe('Kit con tallas', () => {
  it('se puede armar con dos tallas distintas', async () => {
    const prisma = prismaFalso();
    await new CombosService(prisma, {} as any).create(1, dto([
      { productoId: 11, cantidad: 1 },
      { productoId: 12, cantidad: 1 },
    ]));
    expect(prisma.combo.create).toHaveBeenCalled();
  });

  it('no deja crear un kit con el producto padre que tiene tallas', async () => {
    const prisma = prismaFalso();
    await expect(
      new CombosService(prisma, {} as any).create(1, dto([{ productoId: 10, cantidad: 2 }])),
    ).rejects.toThrow(/Elige la talla o color de: Pañal Clásico/);
    expect(prisma.combo.create).not.toHaveBeenCalled();
  });

  it('un kit viejo con el padre se puede seguir editando', async () => {
    const prisma = prismaFalso([10]);
    await new CombosService(prisma, {} as any).update(1, 1, dto([{ productoId: 10, cantidad: 2 }]));
    expect(prisma.combo.update).toHaveBeenCalled();
  });

  it('pero no se le puede agregar OTRO padre con tallas', async () => {
    const prisma = prismaFalso([11]);
    await expect(
      new CombosService(prisma, {} as any).update(1, 1, dto([
        { productoId: 11, cantidad: 1 },
        { productoId: 10, cantidad: 1 },
      ])),
    ).rejects.toThrow(/Pañal Clásico/);
  });

  it('marca el ítem que apunta al padre y da a la talla la foto del padre', () => {
    const kit = resolverItemsDeKit({
      items: [
        { producto: { id: 10, imagenUrl: 'padre.jpg', productoPadre: null, _count: { variantes: 3 } } },
        { producto: { id: 11, imagenUrl: null, productoPadre: { imagenUrl: 'padre.jpg' }, _count: { variantes: 0 } } },
        { producto: { id: 12, imagenUrl: 'roja.jpg', productoPadre: { imagenUrl: 'padre.jpg' }, _count: { variantes: 0 } } },
      ],
    });
    expect(kit.items.map((i: any) => i.producto.requiereVariante)).toEqual([true, false, false]);
    expect(kit.items.map((i: any) => i.producto.imagenUrl)).toEqual(['padre.jpg', 'padre.jpg', 'roja.jpg']);
    expect(kit.items[1].producto).not.toHaveProperty('_count');
    expect(kit.items[1].producto).not.toHaveProperty('productoPadre');
  });

  it('un producto sin tallas pasa la validación', () => {
    expect(() => validarSinPadresConVariantes([{ id: 5, _count: { variantes: 0 } }, { id: 6 }])).not.toThrow();
  });
});
