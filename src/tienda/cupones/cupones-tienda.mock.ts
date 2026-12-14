/**
 * Prisma en memoria para los specs de cupones: cupones, pedidos (para contar
 * usos), productos y categorías. `$queryRaw` entiende las consultas de
 * CuponesTiendaService: el `FOR UPDATE`, el conteo por cliente (también por
 * lote) y las marcadas con un comentario (`/* usos-por-cupon *\/`, lotes…).
 * Los reportes (SQL de agregados) se prueban contra Postgres en el QA.
 */
import { Prisma } from '@prisma/client';
import { planConFunciones } from '../funciones-tienda.mock';

export interface PedidoMock {
  id?: number;
  empresaId: number;
  cuponId?: number | null;
  cuponIds?: number[];
  cuponesAplicados?: Array<{ cuponId: number; descuento: number; codigo?: string }> | null;
  descuentoCupon?: number;
  creadoEn?: Date;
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
  combinaConPromociones?: boolean;
  combinaConCupones?: boolean;
  combinaConEnvioGratis?: boolean;
  esLote?: boolean;
  cuponPadreId?: number | null;
  descripcion?: string | null;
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
  /** Plan de la empresa (funciones-tienda.ts); por defecto con todas las funciones. */
  plan?: Record<string, unknown>;
} = {}) {
  const cupones = [...(opts.cupones ?? [])];
  const pedidos = [...(opts.pedidos ?? [])];
  const productos = opts.productos ?? [];
  const categorias = opts.categorias ?? [];
  const bloqueos: number[] = [];

  const coincide = (row: Record<string, any>, where: Record<string, any> = {}): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === 'NOT') return !coincide(row, v);
      if (k === 'OR') return (v as Record<string, any>[]).some((w) => coincide(row, w));
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
        if ('in' in v) return (v.in as unknown[]).includes(row[k]);
        if ('has' in v) return Array.isArray(row[k]) && row[k].includes(v.has);
        if ('not' in v) return row[k] !== v.not;
      }
      // Campos que el cupón de prueba no trae valen null (como en la base).
      if (v === null) return row[k] == null;
      return row[k] === v;
    });

  /** Ids de cupón de un pedido (`cuponIds` o, en los de antes, `cuponId`). */
  const cuponesDe = (p: PedidoMock): number[] =>
    p.cuponIds?.length ? p.cuponIds : p.cuponId != null ? [p.cuponId] : [];
  const desglose = (p: PedidoMock) =>
    p.cuponesAplicados ?? (p.cuponId != null ? [{ cuponId: p.cuponId, descuento: Number(p.descuentoCupon ?? 0) }] : []);
  const vivos = (empresaId: unknown) =>
    pedidos.filter((p) => p.empresaId === empresaId && (p.estado ?? 'PENDIENTE') !== 'CANCELADO');
  const usosDe = (empresaId: unknown, cuponId: number) => {
    const suyos = vivos(empresaId).filter((p) => cuponesDe(p).includes(cuponId));
    return { usos: suyos.length, ultimo: suyos.map((p) => p.creadoEn ?? new Date(0)).sort((a, b) => +b - +a)[0] ?? null };
  };
  const filaCodigo = (empresaId: unknown, c: CuponMock) => ({
    id: c.id,
    codigo: c.codigo,
    activo: c.activo,
    usosMaximos: c.usosMaximos ?? null,
    ...usosDe(empresaId, c.id),
  });
  const filtrarCodigos = (texto: string, filas: ReturnType<typeof filaCodigo>[], buscar?: string) =>
    filas.filter(
      (f) =>
        (!texto.includes('usos > 0') || f.usos > 0) &&
        (!texto.includes('activo AND') || (f.activo && (f.usosMaximos == null || f.usos < f.usosMaximos))) &&
        (!buscar || f.codigo.includes(buscar.replace(/%/g, ''))),
    );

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
      updateMany: jest.fn(async ({ where, data }: any) => {
        const filas = cupones.filter((c) => coincide(c, where));
        filas.forEach((c) => Object.assign(c, data));
        return { count: filas.length };
      }),
      /** Como Postgres con ON CONFLICT DO NOTHING sobre (empresaId, codigo). */
      createMany: jest.fn(async ({ data, skipDuplicates }: any) => {
        let count = 0;
        for (const d of data as any[]) {
          const repetido = cupones.some((c) => c.empresaId === d.empresaId && c.codigo === d.codigo);
          if (repetido) {
            if (skipDuplicates) continue;
            throw new Error('Unique constraint failed on (empresaId, codigo)');
          }
          cupones.push({ id: cupones.length + 100, creadoEn: new Date(), ...d });
          count++;
        }
        return { count };
      }),
      delete: jest.fn(async ({ where }: any) => {
        const i = cupones.findIndex((x) => x.id === where.id);
        const borrado = cupones.splice(i, 1)[0];
        // FK en cascada: los códigos del lote se van con él.
        for (let j = cupones.length - 1; j >= 0; j--) if (cupones[j].cuponPadreId === where.id) cupones.splice(j, 1);
        return borrado;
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
      const q = Prisma.sql(strings, ...(values as Prisma.Sql[]));
      const v = q.values;
      const marca = /\/\* ([a-z-]+) \*\//.exec(q.text)?.[1];
      if (marca === 'usos-por-cupon') {
        const grupos = new Map<number, { pedidos: Set<number>; descuento: number }>();
        for (const p of vivos(v[0])) {
          for (const d of desglose(p)) {
            const c = cupones.find((x) => x.id === d.cuponId);
            if (!c) continue;
            const id = c.cuponPadreId ?? c.id;
            const g = grupos.get(id) ?? { pedidos: new Set<number>(), descuento: 0 };
            g.pedidos.add(p.id ?? -1 - pedidos.indexOf(p));
            g.descuento += Number(d.descuento ?? 0);
            grupos.set(id, g);
          }
        }
        return [...grupos].map(([id, g]) => ({ id, usos: g.pedidos.size, descuento: g.descuento }));
      }
      if (marca === 'resumen-lotes') {
        const porLote = new Map<number, { codigos: number; activos: number; usados: number }>();
        for (const c of cupones.filter((x) => x.empresaId === v[1] && x.cuponPadreId != null)) {
          const r = porLote.get(c.cuponPadreId!) ?? { codigos: 0, activos: 0, usados: 0 };
          r.codigos++;
          if (c.activo) r.activos++;
          if (usosDe(v[1], c.id).usos > 0) r.usados++;
          porLote.set(c.cuponPadreId!, r);
        }
        return [...porLote].map(([id, r]) => ({ id, ...r }));
      }
      if (marca === 'pedidos-del-lote') {
        const hijos = cupones.filter((c) => c.cuponPadreId === v[1]).map((c) => c.id);
        return [{ n: pedidos.filter((p) => p.empresaId === v[0] && cuponesDe(p).some((id) => hijos.includes(id))).length }];
      }
      if (marca?.startsWith('codigos-lote')) {
        const [empresaId, , loteId] = v;
        const buscar = v.find((x) => typeof x === 'string' && x.startsWith('%')) as string | undefined;
        const todas = filtrarCodigos(
          q.text,
          cupones.filter((c) => c.empresaId === empresaId && c.cuponPadreId === loteId).map((c) => filaCodigo(empresaId, c)),
          buscar,
        ).sort((a, b) => a.id - b.id);
        if (marca === 'codigos-lote-total') return [{ total: todas.length }];
        const [x, y] = v.slice(-2) as number[];
        if (marca === 'codigos-lote-csv') return todas.filter((f) => f.id > x).slice(0, y);
        return todas.slice(y, y + x);
      }
      // SELECT COUNT(*) … WHERE empresaId = ? AND (porCelular OR porDocumento) delCupon
      const [empresaId, porCelular, porDocumento, delCupon] = values;
      const celular = valorDe(porCelular);
      const documento = valorDe(porDocumento);
      const cuponId = valorDe(delCupon);
      // `AND EXISTS (… "cuponPadreId" = lote …)`: cualquier código del lote.
      const esLote = String((delCupon as { strings?: string[] } | null)?.strings?.join('') ?? '').includes('cuponPadreId');
      const delFiltro = (p: PedidoMock) =>
        cuponId == null ||
        (esLote
          ? cuponesDe(p).some((id) => cupones.find((c) => c.id === id)?.cuponPadreId === cuponId)
          : cuponesDe(p).includes(cuponId as number));
      const n = pedidos.filter(
        (p) =>
          p.empresaId === empresaId &&
          (p.estado ?? 'PENDIENTE') !== 'CANCELADO' &&
          ((celular != null && digitos9(p.clienteTelefono) === celular) ||
            (documento != null && docNorm(p.clienteDocumento) === documento)) &&
          delFiltro(p),
      ).length;
      return [{ n }];
    }),
  };
  // Interactiva (función) o en lote (arreglo de promesas), como Prisma.
  prisma.empresa ??= { findUnique: jest.fn(async () => ({ plan: opts.plan ?? planConFunciones() })) };
  prisma.$transaction = jest.fn(async (fn: ((tx: any) => unknown) | Promise<unknown>[]) =>
    Array.isArray(fn) ? Promise.all(fn) : fn(prisma),
  );
  return { prisma, cupones, pedidos, bloqueos };
}
