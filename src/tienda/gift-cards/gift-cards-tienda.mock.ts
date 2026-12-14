/**
 * Prisma en memoria para las gift cards: lo justo que usa
 * GiftCardsTiendaService (filtros por id/empresa/activo/saldo/vencimiento,
 * increment/decrement y el groupBy de movimientos por pedido).
 */

export interface GiftCardMock {
  id: number;
  empresaId: number;
  codigo: string;
  montoInicial?: number;
  saldo: number;
  activo?: boolean;
  fechaVence?: Date | null;
  destinatarioNombre?: string | null;
}

export interface MovimientoMock {
  id: number;
  giftCardId: number;
  tipo: string;
  monto: number;
  saldoDespues: number;
  pedidoId: number | null;
  nota?: string | null;
  usuarioId?: number | null;
}

const cumple = (c: GiftCardMock, where: any = {}): boolean => {
  if (where.id !== undefined && c.id !== where.id) return false;
  if (where.empresaId !== undefined && c.empresaId !== where.empresaId) return false;
  if (where.activo !== undefined && (c.activo ?? true) !== where.activo) return false;
  if (where.codigo?.in && !where.codigo.in.includes(c.codigo)) return false;
  if (where.saldo?.gte !== undefined && !(c.saldo >= where.saldo.gte - 1e-9)) return false;
  if (where.saldo?.lte !== undefined && !(c.saldo <= where.saldo.lte + 1e-9)) return false;
  if (where.OR?.some((o: any) => 'fechaVence' in o)) {
    const v = c.fechaVence ?? null;
    const ok = where.OR.some((o: any) =>
      o.fechaVence === null ? v === null : v !== null && v.getTime() >= o.fechaVence.gte.getTime(),
    );
    if (!ok) return false;
  }
  return true;
};

const aplicar = (c: GiftCardMock, data: any) => {
  if (data.saldo?.increment !== undefined) c.saldo = Math.round((c.saldo + data.saldo.increment) * 100) / 100;
  if (data.saldo?.decrement !== undefined) c.saldo = Math.round((c.saldo - data.saldo.decrement) * 100) / 100;
  for (const k of ['activo', 'fechaVence', 'destinatarioNombre']) if (k in data) (c as any)[k] = data[k];
};

export function prismaGiftCards(inicial: GiftCardMock[] = []) {
  const cards = inicial.map((c) => ({ activo: true, fechaVence: null, ...c }));
  const movimientos: MovimientoMock[] = [];
  let sigMov = 1;

  const giftCardTienda = {
    findUnique: jest.fn(async ({ where }: any) => {
      if (where.empresaId_codigo) {
        const { empresaId, codigo } = where.empresaId_codigo;
        return cards.find((c) => c.empresaId === empresaId && c.codigo === codigo) ?? null;
      }
      return cards.find((c) => c.id === where.id) ?? null;
    }),
    findUniqueOrThrow: jest.fn(async ({ where }: any) => {
      const c = cards.find((x) => x.id === where.id);
      if (!c) throw new Error('not found');
      return c;
    }),
    findFirst: jest.fn(async ({ where }: any) => cards.find((c) => cumple(c, where)) ?? null),
    findMany: jest.fn(async ({ where }: any) => cards.filter((c) => cumple(c, where))),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const hit = cards.filter((c) => cumple(c, where));
      hit.forEach((c) => aplicar(c, data));
      return { count: hit.length };
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const c = cards.find((x) => x.id === where.id);
      if (!c) throw new Error('not found');
      aplicar(c, data);
      return c;
    }),
  };

  const movimientoGiftCard = {
    create: jest.fn(async ({ data }: any) => {
      const m = { id: sigMov++, pedidoId: null, ...data, monto: Number(data.monto), saldoDespues: Number(data.saldoDespues) };
      movimientos.push(m);
      return m;
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const hit = movimientos.filter((m) => where.id.in.includes(m.id));
      hit.forEach((m) => Object.assign(m, data));
      return { count: hit.length };
    }),
    groupBy: jest.fn(async ({ where }: any) => {
      const suma = new Map<number, number>();
      for (const m of movimientos.filter((x) => x.pedidoId === where.pedidoId)) {
        suma.set(m.giftCardId, Math.round(((suma.get(m.giftCardId) ?? 0) + m.monto) * 100) / 100);
      }
      return [...suma].map(([giftCardId, monto]) => ({ giftCardId, _sum: { monto } }));
    }),
  };

  return { cards, movimientos, giftCardTienda, movimientoGiftCard };
}
