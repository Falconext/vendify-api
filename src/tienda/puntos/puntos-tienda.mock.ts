/**
 * Prisma en memoria para los puntos: lo justo que usa PuntosTiendaService
 * (saldo del comprador con increment/decrement condicional, movimientos con
 * su suma por pedido y el programa de la empresa).
 */

export interface ClientePuntosMock {
  id: number;
  empresaId: number;
  puntos: number;
  nombre?: string | null;
}

export interface MovimientoPuntosMock {
  id: number;
  empresaId: number;
  clienteTiendaId: number;
  tipo: string;
  puntos: number;
  saldoDespues: number;
  pedidoId: number | null;
  nota?: string | null;
}

const cumple = (c: ClientePuntosMock, where: any = {}): boolean => {
  if (where.id !== undefined && c.id !== where.id) return false;
  if (where.empresaId !== undefined && c.empresaId !== where.empresaId) return false;
  if (where.puntos?.gte !== undefined && !(c.puntos >= where.puntos.gte)) return false;
  if (where.puntos?.gt !== undefined && !(c.puntos > where.puntos.gt)) return false;
  return true;
};

const aplicar = (c: ClientePuntosMock, data: any) => {
  if (data.puntos?.increment !== undefined) c.puntos += data.puntos.increment;
  if (data.puntos?.decrement !== undefined) c.puntos -= data.puntos.decrement;
};

export function prismaPuntos(opts: { clientes?: ClientePuntosMock[]; programa?: Record<string, unknown> | null } = {}) {
  const clientes = (opts.clientes ?? []).map((c) => ({ ...c }));
  const movimientos: MovimientoPuntosMock[] = [];
  let programa = opts.programa === undefined ? null : opts.programa;
  let sig = 1;

  const clienteTienda = {
    findFirst: jest.fn(async ({ where }: any) => clientes.find((c) => cumple(c, where)) ?? null),
    findUniqueOrThrow: jest.fn(async ({ where }: any) => {
      const c = clientes.find((x) => x.id === where.id);
      if (!c) throw new Error('not found');
      return c;
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const hit = clientes.filter((c) => cumple(c, where));
      hit.forEach((c) => aplicar(c, data));
      return { count: hit.length };
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const c = clientes.find((x) => x.id === where.id);
      if (!c) throw new Error('not found');
      aplicar(c, data);
      return c;
    }),
    count: jest.fn(async ({ where }: any) => clientes.filter((c) => cumple(c, where)).length),
    aggregate: jest.fn(async ({ where }: any) => ({
      _sum: { puntos: clientes.filter((c) => cumple(c, where)).reduce((s, c) => s + c.puntos, 0) },
    })),
  };

  const delPedido = (where: any) =>
    movimientos.filter(
      (m) =>
        (where.pedidoId === undefined || m.pedidoId === where.pedidoId) &&
        (where.clienteTiendaId === undefined || m.clienteTiendaId === where.clienteTiendaId) &&
        (where.tipo === undefined || (typeof where.tipo === 'string' ? m.tipo === where.tipo : where.tipo.in.includes(m.tipo))),
    );

  const movimientoPuntosTienda = {
    create: jest.fn(async ({ data }: any) => {
      const m = { id: sig++, pedidoId: null, ...data };
      movimientos.push(m);
      return m;
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const m = movimientos.find((x) => x.id === where.id);
      if (!m) throw new Error('not found');
      Object.assign(m, data);
      return m;
    }),
    aggregate: jest.fn(async ({ where }: any) => ({ _sum: { puntos: delPedido(where).reduce((s, m) => s + m.puntos, 0) || null } })),
    count: jest.fn(async ({ where }: any) => delPedido(where).length),
    findMany: jest.fn(async ({ where }: any) => delPedido(where).reverse()),
  };

  const programaPuntosTienda = {
    findUnique: jest.fn(async () => programa),
    upsert: jest.fn(async ({ create, update }: any) => {
      programa = programa ? { ...programa, ...update } : create;
      return programa;
    }),
  };

  return { clientes, movimientos, clienteTienda, movimientoPuntosTienda, programaPuntosTienda };
}
