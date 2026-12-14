/**
 * Orden y paginación del catálogo en el servidor (`?sort=` y `?enStock=`).
 * Antes la tienda ordenaba solo las páginas cargadas y "Cargar más" rompía el
 * orden por precio/novedades.
 */
import { TiendaService } from './tienda.service';
import {
  normalizarSortCatalogo,
  ordenarCatalogo,
  ordenEnBase,
  parseEnStock,
  precioComprador,
  SORTS_CATALOGO,
  type SortCatalogo,
} from './orden-catalogo';
import { SEDE_PRINCIPAL } from './stock-tienda.mock';

const AHORA = new Date('2026-11-11T15:00:00.000Z');

// Catálogo (una sede, sin filas por sede: usa Producto.stock).
const ARROZ = {
  id: 1,
  descripcion: 'Arroz',
  precioUnitario: 10,
  precioOferta: 6, // vigente → 6
  fechaInicioOferta: new Date('2026-11-01T00:00:00.000Z'),
  fechaFinOferta: new Date('2026-12-31T00:00:00.000Z'),
  creadoEn: new Date('2026-01-01T00:00:00.000Z'),
  destacado: false,
  stock: 5,
  variantes: [],
};
const BANANA = {
  id: 2,
  descripcion: 'Banana',
  precioUnitario: 8,
  precioOferta: null,
  fechaInicioOferta: null,
  fechaFinOferta: null,
  creadoEn: new Date('2026-03-01T00:00:00.000Z'),
  destacado: true,
  stock: 0, // agotado
  variantes: [],
};
const CAFE = {
  id: 3,
  descripcion: 'Café',
  precioUnitario: 7,
  precioOferta: 5, // vencida → 7
  fechaInicioOferta: null,
  fechaFinOferta: new Date('2025-12-31T00:00:00.000Z'),
  creadoEn: new Date('2026-02-01T00:00:00.000Z'),
  destacado: false,
  stock: 2,
  variantes: [],
};
const DULCE = {
  id: 4,
  descripcion: 'Dulce',
  precioUnitario: 8, // empata en precio con Banana
  precioOferta: null,
  fechaInicioOferta: null,
  fechaFinOferta: null,
  creadoEn: new Date('2026-03-01T00:00:00.000Z'), // empata con Banana
  destacado: false,
  stock: 0, // sin stock propio, pero su variante sí tiene
  variantes: [{ id: 40 }],
};
const ENVIO = {
  id: 5,
  descripcion: 'Arroz', // mismo nombre que id 1: desempata el id
  precioUnitario: 20,
  precioOferta: 3, // empieza en el futuro → 20
  fechaInicioOferta: new Date('2027-01-01T00:00:00.000Z'),
  fechaFinOferta: null,
  creadoEn: new Date('2025-06-01T00:00:00.000Z'),
  destacado: false,
  stock: 0,
  atributosTecnicos: { tipoProducto: 'SERVICIO' }, // servicio: no lleva stock
  variantes: [],
};
const VARIANTE_DULCE = {
  id: 40,
  descripcion: 'Dulce rojo',
  precioUnitario: 8,
  stock: 3,
  productoPadreId: 4,
};

const CATALOGO = [ARROZ, BANANA, CAFE, DULCE, ENVIO];
const FILAS = [...CATALOGO, VARIANTE_DULCE];

function armar(
  opts: {
    ventas?: Array<{ productoId: number; cantidad: number }>;
    ventasFallan?: boolean;
  } = {},
) {
  const prisma: any = {
    empresa: {
      findUnique: jest.fn().mockResolvedValue({
        id: 9,
        tiendaStockModo: 'SEDE',
        tiendaSedeId: null,
        tiendaSedesIds: [],
        plan: { tieneTienda: true },
      }),
    },
    sede: { findMany: jest.fn().mockResolvedValue([SEDE_PRINCIPAL]) },
    producto: {
      count: jest
        .fn()
        .mockImplementation(({ where }: any) =>
          Promise.resolve(where?.publicarEnTienda ? 0 : CATALOGO.length),
        ),
      findMany: jest.fn().mockImplementation(({ where }: any) => {
        const ids: number[] | undefined = where?.id?.in;
        const filas = ids ? FILAS.filter((p) => ids.includes(p.id)) : CATALOGO;
        return Promise.resolve(
          filas.map((p) => ({
            porcentajeProvision: 0,
            atributosTecnicos: {},
            ...p,
          })),
        );
      }),
    },
    productoStock: {
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    reserva: { groupBy: jest.fn().mockResolvedValue([]) },
    productoReview: { groupBy: jest.fn().mockResolvedValue([]) },
    detalleComprobante: {
      groupBy: opts.ventasFallan
        ? jest.fn().mockRejectedValue(new Error('timeout'))
        : jest.fn().mockResolvedValue(
            (opts.ventas ?? []).map((v) => ({
              productoId: v.productoId,
              _sum: { cantidad: v.cantidad },
            })),
          ),
    },
  };
  const noop: any = new Proxy({}, { get: () => jest.fn() });
  const s3: any = { getSignedGetUrl: jest.fn().mockResolvedValue('firmada') };
  const service = new TiendaService(prisma, s3, noop, noop, noop, noop, noop);
  const listar = (
    sort?: unknown,
    extra: { page?: number; limit?: number; enStock?: unknown } = {},
  ) =>
    service.obtenerProductosTienda(
      'krezka',
      extra.page ?? 1,
      extra.limit ?? 30,
      '',
      '',
      undefined,
      undefined,
      '',
      false,
      '',
      undefined,
      '',
      '',
      { sort, enStock: extra.enStock },
    ) as Promise<any>;
  return { service, prisma, listar };
}

const ids = (r: any) => r.data.map((p: any) => p.id);

beforeAll(() => {
  jest.useFakeTimers({ now: AHORA, doNotFake: ['nextTick', 'setImmediate'] });
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterAll(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('orden-catalogo · valores', () => {
  it('acepta los valores soportados', () => {
    for (const s of SORTS_CATALOGO) expect(normalizarSortCatalogo(s)).toBe(s);
    expect(normalizarSortCatalogo(' PRECIO_ASC ')).toBe('precio_asc');
  });

  it('acepta los nombres que ya usan las plantillas en la URL', () => {
    expect(normalizarSortCatalogo('price-asc')).toBe('precio_asc');
    expect(normalizarSortCatalogo('price-desc')).toBe('precio_desc');
    expect(normalizarSortCatalogo('name-asc')).toBe('nombre_asc');
    expect(normalizarSortCatalogo('newest')).toBe('nuevos');
    expect(normalizarSortCatalogo('novedades')).toBe('nuevos');
    expect(normalizarSortCatalogo('relevance')).toBe('relevancia');
  });

  it('un valor desconocido, vacío, repetido o no texto es relevancia', () => {
    for (const v of [
      undefined,
      null,
      '',
      'precio',
      "precio_asc'; DROP TABLE",
      '__proto__',
      'constructor',
      ['precio_asc', 'nuevos'],
      { a: 1 },
      5,
    ]) {
      expect(normalizarSortCatalogo(v)).toBe('relevancia');
    }
  });

  it('enStock: solo "true"/"1" lo activan', () => {
    expect(parseEnStock('true')).toBe(true);
    expect(parseEnStock('1')).toBe(true);
    expect(parseEnStock('TRUE')).toBe(true);
    for (const v of [undefined, '', 'false', '0', 'si', ['true'], {}])
      expect(parseEnStock(v)).toBe(false);
  });

  it('precio del comprador: oferta vigente; vencida, futura o mayor no cuentan', () => {
    expect(precioComprador(ARROZ, AHORA)).toBe(6);
    expect(precioComprador(CAFE, AHORA)).toBe(7);
    expect(precioComprador(ENVIO, AHORA)).toBe(20);
    expect(
      precioComprador({ id: 9, precioUnitario: 10, precioOferta: 12 }, AHORA),
    ).toBe(10);
    expect(
      precioComprador({ id: 9, precioUnitario: 10, precioOferta: 0 }, AHORA),
    ).toBe(10);
    expect(
      precioComprador(
        { id: 9, precioUnitario: '10.50', precioOferta: '9.90' },
        AHORA,
      ),
    ).toBe(9.9);
  });

  it('la base ordena relevancia, nombre y nuevos; siempre desempata por id', () => {
    expect(ordenEnBase('relevancia')).toEqual([
      { destacado: 'desc' },
      { descripcion: 'asc' },
      { id: 'asc' },
    ]);
    expect(ordenEnBase('nombre_asc')).toEqual([
      { descripcion: 'asc' },
      { id: 'asc' },
    ]);
    expect(ordenEnBase('nuevos')).toEqual([
      { creadoEn: 'desc' },
      { id: 'desc' },
    ]);
    expect(ordenEnBase('precio_asc')).toBeNull();
    expect(ordenEnBase('mas_vendidos')).toBeNull();
  });

  it('ordenarCatalogo no muta y desempata siempre', () => {
    const copia = [...CATALOGO];
    const r = ordenarCatalogo(CATALOGO, 'nombre_asc', { ahora: AHORA }).map(
      (p) => p.id,
    );
    expect(r).toEqual([1, 5, 2, 3, 4]);
    expect(CATALOGO).toEqual(copia);
  });
});

describe('catálogo · orden en el servidor', () => {
  it('sin sort: igual que siempre (relevancia en la base) y avisa sortAplicado', async () => {
    const { prisma, listar } = armar();
    const r = await listar(undefined);
    expect(r.sortAplicado).toBe('relevancia');
    expect(r.enStock).toBe(false);
    expect(r.total).toBe(5);
    const llamada = prisma.producto.findMany.mock.calls[0][0];
    expect(llamada.orderBy).toEqual([
      { destacado: 'desc' },
      { descripcion: 'asc' },
      { id: 'asc' },
    ]);
    expect(llamada).toMatchObject({ skip: 0, take: 30 });
  });

  it('valor inválido: relevancia, nunca un error', async () => {
    const { listar } = armar();
    await expect(listar('precio; DROP')).resolves.toMatchObject({
      sortAplicado: 'relevancia',
    });
    await expect(listar(['precio_asc', 'nuevos'])).resolves.toMatchObject({
      sortAplicado: 'relevancia',
    });
  });

  it('nombre_asc y nuevos van a la base con desempate por id', async () => {
    const { prisma, listar } = armar();
    await listar('nombre_asc');
    expect(prisma.producto.findMany.mock.calls[0][0].orderBy).toEqual([
      { descripcion: 'asc' },
      { id: 'asc' },
    ]);
    prisma.producto.findMany.mockClear();
    const r = await listar('newest');
    expect(r.sortAplicado).toBe('nuevos');
    expect(prisma.producto.findMany.mock.calls[0][0].orderBy).toEqual([
      { creadoEn: 'desc' },
      { id: 'desc' },
    ]);
  });

  it('precio_asc: por el precio que ve el comprador (oferta vigente)', async () => {
    const { listar } = armar();
    const r = await listar('precio_asc');
    // Arroz 6 (oferta) · Café 7 (vencida) · Banana 8 · Dulce 8 · Arroz-servicio 20
    expect(ids(r)).toEqual([1, 3, 2, 4, 5]);
    expect(r.sortAplicado).toBe('precio_asc');
    expect(r.total).toBe(5);
  });

  it('precio_desc', async () => {
    const { listar } = armar();
    expect(ids(await listar('precio_desc'))).toEqual([5, 2, 4, 3, 1]);
  });

  it('la página se pide con empresaId y respeta el orden calculado', async () => {
    const { prisma, listar } = armar();
    await listar('precio_asc', { limit: 2, page: 2 });
    const pagina = prisma.producto.findMany.mock.calls.find(
      (c: any) => c[0].select?.categoria,
    )[0];
    expect(pagina.where).toEqual({ id: { in: [2, 4] }, empresaId: 9 });
  });

  it('mas_vendidos: unidades de 90 días sumando variantes; sin ventas, destacados y nombre', async () => {
    const { prisma, listar } = armar({
      ventas: [
        { productoId: 3, cantidad: 10 },
        { productoId: 40, cantidad: 12 }, // variante de Dulce
        { productoId: 1, cantidad: 12 },
      ],
    });
    const r = await listar('mas_vendidos');
    expect(ids(r)).toEqual([1, 4, 3, 2, 5]);
    const where = prisma.detalleComprobante.groupBy.mock.calls[0][0].where;
    expect(where.comprobante).toMatchObject({
      empresaId: 9,
      estadoEnvioSunat: { not: 'ANULADO' },
      tipoDoc: { notIn: ['07', '08', 'COT', 'OT'] },
    });
    const dias =
      (AHORA.getTime() - where.comprobante.fechaEmision.gte.getTime()) /
      86400000;
    expect(dias).toBe(90);
  });

  it('mas_vendidos: si la consulta de ventas falla, el catálogo igual sale', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { listar } = armar({ ventasFallan: true });
    const r = await listar('mas_vendidos');
    expect(ids(r)).toEqual([2, 1, 5, 3, 4]);
    err.mockRestore();
  });

  it('enStock=true: fuera los agotados; cuenta la variante y el servicio', async () => {
    const { listar } = armar();
    const r = await listar('precio_asc', { enStock: 'true' });
    expect(ids(r)).toEqual([1, 3, 4, 5]); // sin Banana (stock 0)
    expect(r.total).toBe(4);
    expect(r.enStock).toBe(true);
  });

  it('enStock con relevancia también filtra (en memoria, mismo orden de relevancia)', async () => {
    const { listar } = armar();
    const r = await listar(undefined, { enStock: '1' });
    expect(r.sortAplicado).toBe('relevancia');
    expect(ids(r)).toEqual([1, 5, 3, 4]);
  });

  it('enStock respeta reservas de la sede (lo reservado no está disponible)', async () => {
    const { prisma, listar } = armar();
    // Café: 2 en stock, 2 reservados → agotado para la tienda.
    prisma.productoStock.findMany.mockResolvedValue([
      {
        productoId: 3,
        sedeId: 1,
        stock: 2,
        visibleEnSede: true,
        vendibleEnSede: true,
      },
    ]);
    prisma.reserva.groupBy.mockResolvedValue([
      { productoId: 3, sedeId: 1, _sum: { cantidad: 2 } },
    ]);
    const r = await listar('precio_asc', { enStock: 'true' });
    expect(ids(r)).not.toContain(3);
  });

  it('enStock: lo no vendible en la sede no cuenta aunque tenga stock', async () => {
    const { prisma, listar } = armar();
    prisma.productoStock.findMany.mockResolvedValue([
      {
        productoId: 1,
        sedeId: 1,
        stock: 5,
        visibleEnSede: true,
        vendibleEnSede: false,
      },
    ]);
    const r = await listar('precio_asc', { enStock: 'true' });
    expect(ids(r)).not.toContain(1);
  });

  it.each([
    'precio_asc',
    'precio_desc',
    'mas_vendidos',
    'relevancia',
  ] as SortCatalogo[])(
    'paginación consistente (%s): las páginas juntas son el orden completo, sin repetidos',
    async (sort) => {
      const { listar } = armar({ ventas: [{ productoId: 3, cantidad: 4 }] });
      const enStock = sort === 'relevancia' ? 'true' : undefined; // relevancia por memoria
      const completo = ids(await listar(sort, { enStock }));
      const paginas: number[] = [];
      for (let page = 1; page <= 4; page++) {
        const r = await listar(sort, { page, limit: 2, enStock });
        expect(r.total).toBe(completo.length);
        paginas.push(...ids(r));
      }
      expect(paginas).toEqual(completo);
      expect(new Set(paginas).size).toBe(paginas.length);
    },
  );

  it('limit > 100 se acota y la página 2 empieza donde terminó la 1', async () => {
    const { prisma, listar } = armar();
    const r = await listar(undefined, { limit: 200, page: 2 });
    expect(r.limit).toBe(100);
    expect(prisma.producto.findMany.mock.calls[0][0]).toMatchObject({
      skip: 100,
      take: 100,
    });
  });

  it('página inválida es la 1', async () => {
    const { prisma, listar } = armar();
    const r = await listar('nuevos', { page: -3 });
    expect(r.page).toBe(1);
    expect(prisma.producto.findMany.mock.calls[0][0].skip).toBe(0);
  });
});
