/**
 * Filtros y facetas del catálogo (`/products` con `attr[...]`, `enOferta`,
 * `marca` y precio del comprador; `/facetas`), con Prisma mockeado.
 */
import { TiendaService } from './tienda.service';
import { normalizarFiltro, parseFiltrosCatalogo } from './filtros-catalogo';
import { SEDE_PRINCIPAL } from './stock-tienda.mock';

const AHORA = new Date('2026-11-11T15:00:00.000Z');
const VIGENTE = { fechaInicioOferta: new Date('2026-11-01T00:00:00Z'), fechaFinOferta: new Date('2026-12-31T00:00:00Z') };
const VENCIDA = { fechaInicioOferta: null, fechaFinOferta: new Date('2026-10-01T00:00:00Z') };
const SIN_OFERTA = { precioOferta: null, fechaInicioOferta: null, fechaFinOferta: null };

const ropa = (hija: string) => ({ nombre: hija, padre: { nombre: 'Ropa' } });
const base = (id: number, extra: any) => ({
  id,
  creadoEn: new Date(`2026-0${id}-01T00:00:00Z`),
  destacado: false,
  atributosTecnicos: {},
  opcionesAtributos: null,
  categoriasExtra: [],
  ...extra,
});

// Polo A: oferta vigente 50→40; M/Rojo con stock, L/Azul agotada.
const POLO_A = base(1, {
  descripcion: 'Polo A', precioUnitario: 50, precioOferta: 40, ...VIGENTE, stock: 0,
  categoria: ropa('Polos'), marca: { nombre: 'Nike' },
  variantes: [
    { id: 11, valoresAtributos: { Talla: 'M', Color: 'Rojo' } },
    { id: 12, valoresAtributos: { Talla: 'L', Color: 'Azul' } },
  ],
});
// Polo B: oferta vencida (cuesta 30); marca escrita distinto; "m"/"azul" en minúsculas.
const POLO_B = base(2, {
  descripcion: 'Polo B', precioUnitario: 30, precioOferta: 20, ...VENCIDA, stock: 0,
  categoria: ropa('Polos'), marca: { nombre: ' nike ' },
  variantes: [
    { id: 21, valoresAtributos: { talla: 'm', color: 'azul ' } },
    { id: 22, valoresAtributos: { Talla: 'S', Color: 'Rojo' } },
  ],
});
const CASACA = base(3, {
  descripcion: 'Casaca', precioUnitario: 120, ...SIN_OFERTA, stock: 0,
  categoria: ropa('Casacas'), marca: { nombre: 'Adidas' },
  variantes: [{ id: 31, valoresAtributos: { Talla: 'L', Color: 'Rojo' } }],
});
// Zapatilla: sin variantes, con opciones de talla; agotada; oferta vigente 200→150.
const ZAPATILLA = base(4, {
  descripcion: 'Zapatilla', precioUnitario: 200, precioOferta: 150, ...VIGENTE, stock: 0,
  categoria: { nombre: 'Calzado', padre: null }, marca: { nombre: 'Adidas' },
  opcionesAtributos: [{ nombre: 'Talla', valores: ['40', '41'] }],
  variantes: [],
});
// Gorra: color en atributos técnicos, sin marca; también en "Ofertas" (categoría extra).
const GORRA = base(5, {
  descripcion: 'Gorra', precioUnitario: 15, ...SIN_OFERTA, stock: 5,
  categoria: { nombre: 'Accesorios', padre: null }, marca: null,
  categoriasExtra: [{ categoria: { nombre: 'Ofertas', padre: null } }],
  atributosTecnicos: { color: 'Negro' },
  variantes: [],
});
const CATALOGO = [POLO_A, POLO_B, CASACA, ZAPATILLA, GORRA];
// Filas de stock (producto y variantes): una sede sin filas → Producto.stock.
const STOCK: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 5, 11: 3, 12: 0, 21: 0, 22: 2, 31: 1 };

function armar() {
  const prisma: any = {
    empresa: {
      findUnique: jest.fn().mockResolvedValue({
        id: 9, tiendaStockModo: 'SEDE', tiendaSedeId: null, tiendaSedesIds: [], plan: { tieneTienda: true },
      }),
    },
    sede: { findMany: jest.fn().mockResolvedValue([SEDE_PRINCIPAL]) },
    producto: {
      count: jest.fn().mockImplementation(({ where }: any) =>
        Promise.resolve(where?.publicarEnTienda ? 0 : CATALOGO.length),
      ),
      findMany: jest.fn().mockImplementation(({ where }: any) => {
        const ids: number[] | undefined = where?.id?.in;
        if (!ids) return Promise.resolve(CATALOGO);
        return Promise.resolve(
          ids
            .filter((id) => id in STOCK)
            .map((id) => ({
              ...(CATALOGO.find((p) => p.id === id) ?? { id }),
              id,
              stock: STOCK[id],
              porcentajeProvision: 0,
              atributosTecnicos: {},
            })),
        );
      }),
    },
    productoStock: { findMany: jest.fn().mockResolvedValue([]), groupBy: jest.fn().mockResolvedValue([]) },
    reserva: { groupBy: jest.fn().mockResolvedValue([]) },
    productoReview: { groupBy: jest.fn().mockResolvedValue([]) },
    detalleComprobante: { groupBy: jest.fn().mockResolvedValue([]) },
  };
  const noop: any = new Proxy({}, { get: () => jest.fn() });
  const s3: any = { getSignedGetUrl: jest.fn().mockResolvedValue('firmada') };
  const service = new TiendaService(prisma, s3, noop, noop, noop, noop, noop);
  const listar = async (q: Record<string, unknown> = {}) => {
    const r: any = await service.obtenerProductosTienda(
      'krezka', 1, 100, '', (q.category as string) ?? '',
      q.minPrice as number | undefined, q.maxPrice as number | undefined,
      (q.brand as string) ?? '', false, '', undefined, '', '',
      { sort: q.sort, enStock: q.enStock, query: q },
    );
    return { ids: r.data.map((p: any) => p.id).sort((a: number, b: number) => a - b), total: r.total, r };
  };
  const facetas = (q: Record<string, unknown> = {}) => service.obtenerFacetasTienda('krezka', q) as Promise<any>;
  return { service, prisma, listar, facetas };
}

const opciones = (f: any, clave: string) =>
  Object.fromEntries((f.atributos.find((a: any) => normalizarFiltro(a.clave) === clave)?.opciones ?? []).map((o: any) => [o.etiqueta, o.cantidad]));

beforeAll(() => {
  jest.useFakeTimers({ now: AHORA, doNotFake: ['nextTick', 'setImmediate'] });
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterAll(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('facetas · sin filtros', () => {
  it('categorías en árbol, marcas normalizadas, oferta vigente, stock y rango del precio del comprador', async () => {
    const f = await armar().facetas();
    expect(f.total).toBe(5);
    const ropaF = f.categorias.find((c: any) => c.etiqueta === 'Ropa');
    expect(ropaF.cantidad).toBe(3);
    expect(ropaF.subcategorias.map((s: any) => [s.valor, s.cantidad])).toEqual([
      ['Ropa › Casacas', 1],
      ['Ropa › Polos', 2],
    ]);
    expect(f.categorias.find((c: any) => c.etiqueta === 'Ofertas').cantidad).toBe(1); // categoría extra
    expect(f.marcas.map((m: any) => [m.etiqueta, m.cantidad])).toEqual([['Adidas', 2], ['Nike', 2]]);
    expect(f.enOferta).toBe(2); // Polo A y Zapatilla; la vencida de Polo B no
    expect(f.enStock).toBe(4); // la Zapatilla está agotada
    expect(f.precio).toEqual({ min: 15, max: 150 }); // 150 = oferta de la Zapatilla, no 200
  });

  it('atributos de variantes, opciones y técnicos: "m" = "M", "azul " = "Azul", tallas en orden', async () => {
    const f = await armar().facetas();
    const talla = f.atributos.find((a: any) => a.tipo === 'talla');
    expect(talla.clave).toBe('Talla');
    expect(talla.opciones.map((o: any) => [o.etiqueta, o.cantidad])).toEqual([
      ['S', 1], ['M', 2], ['L', 2], ['40', 1], ['41', 1],
    ]);
    // El color técnico de la gorra se une al Color de las variantes.
    expect(opciones(f, 'color')).toEqual({ Azul: 2, Negro: 1, Rojo: 3 });
    expect(f.atributos[0].tipo).toBe('talla');
    expect(f.atributos[1].tipo).toBe('color');
  });
});

describe('filtros · semántica OR/AND', () => {
  it('OR dentro del grupo: Talla M o L', async () => {
    const { listar } = armar();
    expect((await listar({ attr: { Talla: 'M,L' } })).ids).toEqual([1, 2, 3]);
  });

  it('AND entre grupos y por variante: M + Rojo exige una variante M roja', async () => {
    const { listar } = armar();
    // Polo B tiene M azul y S roja: no hay "M roja" → fuera.
    expect((await listar({ attr: { Talla: 'm', Color: 'ROJO' } })).ids).toEqual([1]);
  });

  it('los conteos de un grupo ignoran su propia selección', async () => {
    const f = await armar().facetas({ attr: { Talla: 'M' } });
    expect(f.total).toBe(2);
    expect(opciones(f, 'talla')).toMatchObject({ S: 1, M: 2, L: 2 });
    // Color sí respeta Talla=M: Polo A (M roja) y Polo B (M azul).
    expect(opciones(f, 'color')).toEqual({ Azul: 1, Negro: 0, Rojo: 1 });
    expect(f.atributos[0].opciones.find((o: any) => o.etiqueta === 'M').seleccionado).toBe(true);
  });

  it('categoría madre trae sus subcategorías; la ruta "Madre › Hija" solo la hija', async () => {
    const { listar, facetas } = armar();
    expect((await listar({ category: 'ropa' })).ids).toEqual([1, 2, 3]);
    expect((await listar({ category: 'Ropa › Polos' })).ids).toEqual([1, 2]);
    const f = await facetas({ category: 'Ropa › Polos' });
    // Categorías ignoran su selección; las marcas sí la respetan.
    expect(f.categorias.find((c: any) => c.etiqueta === 'Calzado').cantidad).toBe(1);
    expect(f.marcas.map((m: any) => [m.etiqueta, m.cantidad])).toEqual([['Adidas', 0], ['Nike', 2]]);
  });

  it('marca múltiple con `brand` y `marca`, sin distinguir mayúsculas ni espacios', async () => {
    const { listar } = armar();
    expect((await listar({ marca: 'NIKE' })).ids).toEqual([1, 2]);
    expect((await listar({ brand: 'adidas', marca: ['Nike'] })).ids).toEqual([1, 2, 3, 4]);
  });
});

describe('filtros · precio y oferta', () => {
  it('min/maxPrice usan el precio del comprador: oferta vigente sí, vencida no', async () => {
    const { listar } = armar();
    expect((await listar({ minPrice: 35, maxPrice: 45 })).ids).toEqual([1]); // 40 en oferta (regular 50)
    expect((await listar({ minPrice: 25, maxPrice: 35 })).ids).toEqual([2]); // oferta vencida: 30
    expect((await listar({ minPrice: 140, maxPrice: 160 })).ids).toEqual([4]);
  });

  it('enOferta: solo ofertas vigentes; su conteo ignora su propio toggle', async () => {
    const { listar, facetas } = armar();
    expect((await listar({ enOferta: 'true' })).ids).toEqual([1, 4]);
    const f = await facetas({ enOferta: '1', category: 'Ropa' });
    expect(f.total).toBe(1);
    expect(f.enOferta).toBe(1);
    expect(f.precio).toEqual({ min: 40, max: 40 }); // rango de lo que pasa los demás filtros
  });
});

describe('filtros · stock', () => {
  it('enStock + talla: la variante elegida debe tener stock', async () => {
    const { listar, facetas } = armar();
    expect((await listar({ attr: { Talla: 'M' }, enStock: 'true' })).ids).toEqual([1]);
    expect((await listar({ attr: { Talla: '40' } })).ids).toEqual([4]);
    expect((await listar({ attr: { Talla: '40' }, enStock: 'true' })).ids).toEqual([]);
    const f = await facetas({ enStock: 'true' });
    // L: la de Polo A está agotada, la de la Casaca no.
    expect(opciones(f, 'talla')).toEqual({ S: 1, M: 1, L: 1, '40': 0, '41': 0 });
    expect(f.enStock).toBe(4);
  });

  it('enStock respeta la sede: lo no vendible ahí no cuenta aunque tenga stock', async () => {
    const { prisma, facetas, listar } = armar();
    prisma.productoStock.findMany.mockResolvedValue([
      { productoId: 5, sedeId: 1, stock: 5, visibleEnSede: true, vendibleEnSede: false },
    ]);
    const f = await facetas({ category: 'Accesorios' });
    expect(f.total).toBe(1);
    expect(f.enStock).toBe(0);
    expect((await listar({ category: 'Accesorios', enStock: '1' })).ids).toEqual([]);
  });
});

describe('coherencia, caché y query inválida', () => {
  it.each([
    {},
    { attr: { Talla: 'M,L' } },
    { attr: { Color: 'Rojo' }, enStock: 'true' },
    { category: 'Ropa', marca: 'Adidas' },
    { minPrice: 10, maxPrice: 60, enOferta: 'true' },
    { category: 'Ropa,Calzado', attr: { Talla: 'L,40' } },
  ])('facetas.total = /products.total (%j)', async (q) => {
    const { listar, facetas } = armar();
    const [p, f] = await Promise.all([listar(q), facetas(q)]);
    expect(f.total).toBe(p.total);
  });

  it('caché corta: /products y /facetas de la misma vista leen el catálogo una sola vez', async () => {
    const { prisma, listar, facetas } = armar();
    await facetas({ attr: { Talla: 'M' } });
    await facetas({ attr: { Talla: 'L' } });
    await listar({ attr: { Talla: 'L' } });
    const universos = prisma.producto.findMany.mock.calls.filter((c: any) => !c[0].where?.id?.in);
    expect(universos).toHaveLength(1);
    // Solo variantes activas.
    expect(universos[0][0].select.variantes.where).toEqual({ estado: 'ACTIVO' });
  });

  it('valores raros se ignoran, nunca un error', async () => {
    const { listar, facetas } = armar();
    const raro: Record<string, unknown> = {
      minPrice: 'abc',
      maxPrice: '-5',
      enStock: 'yes',
      enOferta: ['true', 'x'],
      category: [1, { a: 2 }],
      marca: 'x'.repeat(500),
      attr: { Talla: { $ne: 1 }, ['x'.repeat(100)]: 'M', Color: '' },
      'attr[]': 'M',
      'attr[__proto__]': 'x',
      'attr[constructor]': 'M',
      __proto__: { polluted: true },
    };
    const f = await facetas(raro);
    expect(f.total).toBe(5);
    expect(f.filtros).toEqual({
      categorias: [], marcas: [], atributos: {}, minPrice: null, maxPrice: null, enStock: false, enOferta: false,
    });
    expect((await listar(raro)).total).toBe(5);
    expect(({} as any).polluted).toBeUndefined();
  });

  it('parse: min > max se invierte; claves planas "attr[Talla]" también valen', () => {
    const f = parseFiltrosCatalogo({ minPrice: '90', maxPrice: '10', 'attr[Talla]': 'M, l ,M' });
    expect([f.minPrecio, f.maxPrecio]).toEqual([10, 90]);
    expect([...(f.atributos.get('talla') ?? [])]).toEqual(['m', 'l']);
  });
});
