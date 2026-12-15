/**
 * Reservas de stock: cuánto se puede apartar de un producto en una sede.
 *
 * Lo que se protege acá es no prometer dos veces la misma unidad: lo
 * disponible para reservar es el stock de la sede menos lo que ya está
 * apartado por reservas ACTIVAS (CONFIRMADA, y PENDIENTE que no venció), y
 * nunca más que el cupo de provisión del producto.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ReservaService } from './reserva.service';

type ReservaFalsa = {
  id: number;
  empresaId: number;
  sedeId: number;
  productoId: number;
  cantidad: number;
  estado: 'PENDIENTE' | 'CONFIRMADA' | 'CANCELADA';
  fechaVencimiento?: Date | null;
};

const EMPRESA = 22;
const SEDE = 5;
const PRODUCTO = 300;

const reserva = (over: Partial<ReservaFalsa>): ReservaFalsa => ({
  id: 1,
  empresaId: EMPRESA,
  sedeId: SEDE,
  productoId: PRODUCTO,
  cantidad: 1,
  estado: 'PENDIENTE',
  fechaVencimiento: null,
  ...over,
});

function montar(over: {
  producto?: Record<string, unknown> | null;
  stockSede?: number | null;
  reservas?: ReservaFalsa[];
} = {}) {
  const reservas = over.reservas ?? [];
  // La suma se calcula de verdad sobre las reservas, con el filtro que arma el servicio.
  const cumpleCampos = (r: ReservaFalsa, w: any): boolean =>
    (w.estado === undefined || r.estado === w.estado) &&
    (w.fechaVencimiento === undefined ||
      (w.fechaVencimiento === null
        ? r.fechaVencimiento == null
        : r.fechaVencimiento != null && r.fechaVencimiento > w.fechaVencimiento.gt)) &&
    (!w.OR || w.OR.some((o: any) => cumpleCampos(r, o)));
  const cumple = (r: ReservaFalsa, where: any) =>
    r.empresaId === where.empresaId &&
    r.sedeId === where.sedeId &&
    r.productoId === where.productoId &&
    cumpleCampos(r, where) &&
    (where.id?.not === undefined || r.id !== where.id.not);
  const prisma = {
    producto: {
      findFirst: jest.fn(async ({ where }: any) =>
        over.producto === null || where.empresaId !== EMPRESA
          ? null
          : { id: PRODUCTO, stock: 10, porcentajeProvision: 100, porcentajeVenta: 0, ...over.producto },
      ),
    },
    productoStock: {
      findUnique: jest.fn(async () =>
        over.stockSede === null ? null : { stock: over.stockSede ?? 10 },
      ),
    },
    reserva: {
      aggregate: jest.fn(async ({ where }: any) => {
        const suyas = reservas.filter((r) => cumple(r, where));
        return { _sum: { cantidad: suyas.length ? suyas.reduce((s, r) => s + r.cantidad, 0) : null } };
      }),
      create: jest.fn(async ({ data }: any) => ({ id: 99, ...data })),
      findFirst: jest.fn(async ({ where }: any) =>
        reservas.find((r) => r.id === where.id && r.empresaId === where.empresaId && r.sedeId === where.sedeId) ?? null,
      ),
      update: jest.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
      delete: jest.fn(async () => ({})),
    },
  };
  const svc = new ReservaService(prisma as any);
  const crear = (cantidad: number, extra: Record<string, unknown> = {}) =>
    svc.crear({ productoId: PRODUCTO, cantidad, ...extra } as any, EMPRESA, SEDE);
  return { svc, prisma, crear };
}

describe('ReservaService — stock disponible para reservar', () => {
  it('descuenta las reservas activas (PENDIENTE y CONFIRMADA) del stock de la sede', async () => {
    const m = montar({
      stockSede: 10,
      reservas: [
        reserva({ id: 1, cantidad: 4, estado: 'PENDIENTE' }),
        reserva({ id: 2, cantidad: 3, estado: 'CONFIRMADA' }),
      ],
    });
    // 10 − 7 = 3 disponibles
    await expect(m.crear(3)).resolves.toMatchObject({ cantidad: 3, estado: 'PENDIENTE' });
    await expect(m.crear(4)).rejects.toThrow('Stock insuficiente para reservar. Disponible: 3, solicitado: 4');
    expect(m.prisma.reserva.create).toHaveBeenCalledTimes(1);
  });

  it('una reserva CANCELADA no cuenta', async () => {
    const m = montar({
      stockSede: 10,
      reservas: [
        reserva({ id: 1, cantidad: 9, estado: 'CANCELADA' }),
        reserva({ id: 2, cantidad: 2, estado: 'PENDIENTE' }),
      ],
    });
    await expect(m.crear(8)).resolves.toBeDefined();
    await expect(m.crear(9)).rejects.toThrow(BadRequestException);
  });

  it('solo cuentan las reservas de ese producto, en esa sede y de esa empresa', async () => {
    const m = montar({
      stockSede: 10,
      reservas: [
        reserva({ id: 1, cantidad: 10, sedeId: 6 }),
        reserva({ id: 2, cantidad: 10, productoId: 301 }),
        reserva({ id: 3, cantidad: 10, empresaId: 23 }),
      ],
    });
    await expect(m.crear(10)).resolves.toBeDefined();
    expect(m.prisma.reserva.aggregate).toHaveBeenCalledWith({
      _sum: { cantidad: true },
      where: {
        empresaId: EMPRESA,
        sedeId: SEDE,
        productoId: PRODUCTO,
        OR: [
          { estado: 'CONFIRMADA' },
          { estado: 'PENDIENTE', OR: [{ fechaVencimiento: null }, { fechaVencimiento: { gt: expect.any(Date) } }] },
        ],
      },
    });
  });

  it('el stock que vale es el de la sede, no el total del producto', async () => {
    const m = montar({ producto: { stock: 500 }, stockSede: 2 });
    await expect(m.crear(3)).rejects.toThrow('Disponible: 2');
    expect(m.prisma.productoStock.findUnique).toHaveBeenCalledWith({
      where: { productoId_sedeId: { productoId: PRODUCTO, sedeId: SEDE } },
      select: { stock: true },
    });
  });

  it('sin fila de stock en la sede usa el stock del producto', async () => {
    const m = montar({ producto: { stock: 6 }, stockSede: null });
    await expect(m.crear(6)).resolves.toBeDefined();
    await expect(m.crear(7)).rejects.toThrow('Disponible: 6');
  });

  it('sin stock no se reserva nada', async () => {
    const m = montar({ stockSede: 0 });
    await expect(m.crear(1)).rejects.toThrow(BadRequestException);
    expect(m.prisma.reserva.create).not.toHaveBeenCalled();
  });

  it('el cupo de provisión limita lo reservable aunque haya stock', async () => {
    // 30% de 10 = 3 unidades reservables en total; ya hay 2.
    const m = montar({
      producto: { porcentajeProvision: 30 },
      stockSede: 10,
      reservas: [reserva({ id: 1, cantidad: 2 })],
    });
    await expect(m.crear(1)).resolves.toBeDefined();
    await expect(m.crear(2)).rejects.toThrow(/Cupo provisión: 3, ya reservado: 2, disponible para reservar: 1/);
  });

  it('sin porcentaje de provisión configurado el cupo es 0: no se puede reservar', async () => {
    const m = montar({ producto: { porcentajeProvision: null }, stockSede: 10 });
    await expect(m.crear(1)).rejects.toThrow(/provisión supera el cupo/);
  });

  it('un producto de otra empresa no se puede reservar', async () => {
    const m = montar();
    await expect(
      m.svc.crear({ productoId: PRODUCTO, cantidad: 1 } as any, 23, SEDE),
    ).rejects.toThrow('El producto no existe o no pertenece a la empresa');
    expect(m.prisma.reserva.create).not.toHaveBeenCalled();
  });

  // No existe estado "vencida" ni tarea que cancele: la reserva sigue
  // PENDIENTE en el listado, pero pasada su fecha deja de apartar unidades
  // (filtroReservaActiva, el mismo filtro de la venta y la tienda).
  it('una reserva PENDIENTE con fechaVencimiento pasada ya no aparta stock', async () => {
    const ayer = new Date(Date.now() - 24 * 3600_000);
    const m = montar({
      stockSede: 10,
      reservas: [reserva({ id: 1, cantidad: 8, estado: 'PENDIENTE', fechaVencimiento: ayer })],
    });
    await expect(m.crear(10)).resolves.toBeDefined();
  });

  it('una PENDIENTE que vence mañana, o sin fecha, sigue apartando', async () => {
    const manana = new Date(Date.now() + 24 * 3600_000);
    const m = montar({
      stockSede: 10,
      reservas: [
        reserva({ id: 1, cantidad: 5, estado: 'PENDIENTE', fechaVencimiento: manana }),
        reserva({ id: 2, cantidad: 3, estado: 'PENDIENTE', fechaVencimiento: null }),
      ],
    });
    await expect(m.crear(3)).rejects.toThrow('Disponible: 2');
  });

  it('una CONFIRMADA sigue apartando aunque su fecha haya pasado', async () => {
    const ayer = new Date(Date.now() - 24 * 3600_000);
    const m = montar({
      stockSede: 10,
      reservas: [reserva({ id: 1, cantidad: 8, estado: 'CONFIRMADA', fechaVencimiento: ayer })],
    });
    await expect(m.crear(3)).rejects.toThrow('Disponible: 2');
  });

  it('una reserva vencida que ya fue CANCELADA devuelve su stock', async () => {
    const ayer = new Date(Date.now() - 24 * 3600_000);
    const m = montar({
      stockSede: 10,
      reservas: [reserva({ id: 1, cantidad: 8, estado: 'CANCELADA', fechaVencimiento: ayer })],
    });
    await expect(m.crear(10)).resolves.toBeDefined();
  });
});

describe('ReservaService — crear y editar', () => {
  it('guarda la reserva con su empresa y sede, y la fecha como Date', async () => {
    const m = montar();
    await m.crear(2, { motivo: 'Cliente pasa mañana', fechaVencimiento: '2026-12-20T00:00:00.000Z' });
    expect(m.prisma.reserva.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          empresaId: EMPRESA,
          sedeId: SEDE,
          productoId: PRODUCTO,
          cantidad: 2,
          motivo: 'Cliente pasa mañana',
          estado: 'PENDIENTE',
          fechaVencimiento: new Date('2026-12-20T00:00:00.000Z'),
        },
      }),
    );
  });

  it('al cambiar la cantidad no se cuenta a sí misma', async () => {
    const m = montar({
      stockSede: 10,
      reservas: [reserva({ id: 1, cantidad: 6 }), reserva({ id: 2, cantidad: 3 })],
    });
    // Sin contar la reserva 1 quedan 7: puede subir de 6 a 7, no a 8.
    await expect(m.svc.actualizar(1, { cantidad: 7 } as any, EMPRESA, SEDE)).resolves.toBeDefined();
    await expect(m.svc.actualizar(1, { cantidad: 8 } as any, EMPRESA, SEDE)).rejects.toThrow('Disponible: 7');
    expect(m.prisma.reserva.update).toHaveBeenCalledTimes(1);
  });

  it('cambiar solo el estado o el motivo no revalida el stock', async () => {
    const m = montar({ stockSede: 0, reservas: [reserva({ id: 1, cantidad: 6 })] });
    await m.svc.actualizar(1, { estado: 'CANCELADA' } as any, EMPRESA, SEDE);
    expect(m.prisma.reserva.aggregate).not.toHaveBeenCalled();
    expect(m.prisma.reserva.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 1 }, data: { estado: 'CANCELADA' } }),
    );
  });

  it('no se edita ni se borra una reserva de otra empresa o de otra sede', async () => {
    const m = montar({ reservas: [reserva({ id: 1 })] });
    await expect(m.svc.actualizar(1, { cantidad: 1 } as any, 23, SEDE)).rejects.toThrow(NotFoundException);
    await expect(m.svc.eliminar(1, EMPRESA, 6)).rejects.toThrow(NotFoundException);
    expect(m.prisma.reserva.update).not.toHaveBeenCalled();
    expect(m.prisma.reserva.delete).not.toHaveBeenCalled();
    await expect(m.svc.eliminar(1, EMPRESA, SEDE)).resolves.toEqual({ id: 1 });
  });
});
