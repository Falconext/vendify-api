/**
 * Prisma en memoria para los specs de cupones: cupones, pedidos (para contar
 * usos), productos y categorías. `$queryRaw` entiende las dos consultas que
 * hace CuponesTiendaService: el `FOR UPDATE` y el conteo por cliente.
 */
export interface PedidoMock {
  id?: number;
  empresaId: number;
  cuponId?: number | null;
  estado?: string;
  clienteTelefono: string;
  clienteDocumento?: string | null;
}

export interface CuponMock {
  id: number;
  empresaId: number;
  codigo: string;
  tipo: 'PORCENTAJE' | 'MONTO_FIJO' | 'ENVIO_GRATIS';
  valor: number | string;
  montoMinimo?: number | string | null;
  descuentoMaximo?: number | string | null;
  fechaInicio?: Date | null;
  fechaFin?: Date | null;
  usosMaximos?: number | null;
  usosPorCliente?: number | null;
  soloPrimeraCompra?: boolean;
  activo: boolean;
  alcance: 'TODO' | 'CATEGORIAS' | 'PRODUCTOS';
  categoriaIds?: number[];
  productoIds?: number[];
}

export interface ProductoMock {
  id: number;
  empresaId: number;
  productoPadreId?: number | null;
  categoriaId?: number | null;
  categoriasExtra?: number[];
}

const digitos9 = (s: unknown) => String(s ?? '').replace(/[^0-9]/g, '').slice(-9);
const docNorm = (s: unknown) => String(s ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();

/** Valor interpolado de un fragmento Prisma.sql (o undefined si es FALSE/vacío). */
const valorDe = (frag: unknown): unknown => {
  const valores = (frag as { values?: unknown[] } | null)?.values;
  return Array.isArray(valores) && valores.length ? valores[0] : undefined;
};

export function prismaCupones(opts: {
  cupones?: CuponMock[];
  pedidos?: PedidoMock[];
  productos?: ProductoMock[];
  categorias?: Array<{ id: number; empresaId: number; padreId?: number | null }>;
} = {}) {
  const cupones = [...(opts.cupones ?? [])];
  const pedidos = [...(opts.pedidos ?? [])];
  const productos = opts.productos ?? [];
  const categorias = opts.categorias ?? [];
  const bloqueos: number[] = [];

  const coincide = (row: Record<string, any>, where: Record<string, any> = {}): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === 'NOT') return !coincide(row, v);
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
        if ('in' in v) return (v.in as unknown[]).includes(row[k]);
        if ('not' in v) return row[k] !== v.not;
      }
      return row[k] === v;
    });

  const prisma: any = {
    cuponTienda: {
      findMany: jest.fn(async ({ where }: any = {}) => cupones.filter((c) => coincide(c, where))),
      findFirst: jest.fn(async ({ where }: any = {}) => cupones.find((c) => coincide(c, where)) ?? null),
      create: jest.fn(async ({ data }: any) => {
        const nuevo = { id: cupones.length + 100, creadoEn: new Date(), ...data };
        cupones.push(nuevo);
        return nuevo;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const c = cupones.find((x) => x.id === where.id)!;
        Object.assign(c, data);
        return c;
      }),
      delete: jest.fn(async ({ where }: any) => {
        const i = cupones.findIndex((x) => x.id === where.id);
        return cupones.splice(i, 1)[0];
      }),
    },
    pedidoTienda: {
      count: jest.fn(async ({ where }: any = {}) => pedidos.filter((p) => coincide({ estado: 'PENDIENTE', ...p }, where)).length),
      groupBy: jest.fn(async ({ where }: any) => {
        const filas = pedidos.filter((p) => coincide({ estado: 'PENDIENTE', ...p }, where));
        const ids = [...new Set(filas.map((p) => p.cuponId))];
        return ids.map((cuponId) => ({
          cuponId,
          _count: { _all: filas.filter((p) => p.cuponId === cuponId).length },
          _sum: { descuentoCupon: filas.filter((p) => p.cuponId === cuponId).reduce((s, p: any) => s + Number(p.descuentoCupon ?? 0), 0) },
        }));
      }),
      create: jest.fn(async ({ data }: any) => {
        const nuevo = { id: pedidos.length + 1000, estado: 'PENDIENTE', ...data };
        pedidos.push(nuevo);
        return { ...nuevo, items: [] };
      }),
    },
    producto: {
      count: jest.fn(async ({ where }: any) => productos.filter((p) => coincide(p, where)).length),
      findMany: jest.fn(async ({ where }: any) =>
        productos
          .filter((p) => coincide(p, where))
          .map((p) => {
            const padre = productos.find((x) => x.id === p.productoPadreId);
            return {
              id: p.id,
              productoPadreId: p.productoPadreId ?? null,
              categoriaId: p.categoriaId ?? null,
              categoriasExtra: (p.categoriasExtra ?? []).map((categoriaId) => ({ categoriaId })),
              productoPadre: padre
                ? { categoriaId: padre.categoriaId ?? null, categoriasExtra: (padre.categoriasExtra ?? []).map((categoriaId) => ({ categoriaId })) }
                : null,
            };
          }),
      ),
    },
    categoria: {
      count: jest.fn(async ({ where }: any) => categorias.filter((c) => coincide(c, where)).length),
      findMany: jest.fn(async ({ where }: any) =>
        categorias.filter((c) => (where.id?.in as number[]).includes(c.id) && c.padreId != null),
      ),
    },
    $queryRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('?');
      if (sql.includes('FOR UPDATE')) {
        bloqueos.push(Number(values[0]));
        return [];
      }
      // SELECT COUNT(*) … WHERE empresaId = ? AND (porCelular OR porDocumento) delCupon
      const [empresaId, porCelular, porDocumento, delCupon] = values;
      const celular = valorDe(porCelular);
      const documento = valorDe(porDocumento);
      const cuponId = valorDe(delCupon);
      const n = pedidos.filter(
        (p) =>
          p.empresaId === empresaId &&
          (p.estado ?? 'PENDIENTE') !== 'CANCELADO' &&
          ((celular != null && digitos9(p.clienteTelefono) === celular) ||
            (documento != null && docNorm(p.clienteDocumento) === documento)) &&
          (cuponId == null || p.cuponId === cuponId),
      ).length;
      return [{ n }];
    }),
  };
  prisma.$transaction = jest.fn(async (fn: (tx: any) => unknown) => fn(prisma));
  return { prisma, cupones, pedidos, bloqueos };
}
