/**
 * Filtros y facetas del catálogo de la tienda virtual
 * (`GET /public/store/:slug/products` y `GET /public/store/:slug/facetas`).
 *
 * Semántica tipo Shopify:
 *   - OR dentro de un grupo (Talla M o L), AND entre grupos (Talla y Color).
 *   - Los conteos de un grupo ignoran la selección de ese mismo grupo: con
 *     "Talla M" marcada, la faceta Talla sigue mostrando cuántos hay en L.
 *   - Los atributos se evalúan por VARIANTE: "Talla M + Color Rojo" exige una
 *     variante M roja (no una M azul y otra L roja), y con "En stock" esa
 *     variante debe tener stock en la sede de la tienda.
 *
 * Todo se resuelve en memoria sobre el universo del catálogo (ids + campos
 * mínimos), así /products y /facetas usan el MISMO predicado y los números
 * siempre cuadran. Los textos se comparan sin mayúsculas, sin tildes y sin
 * espacios de más ("m" = "M", "Rojo " = "rojo").
 *
 * La query es del comprador: lo que no se entiende se ignora, nunca un 500.
 */
import { precioComprador, type CandidatoCatalogo } from './orden-catalogo';
import { sinTildes } from './busqueda-tienda.util';
import { conStockEnTienda, type ContextoStockTienda } from './stock-tienda';
import type { ProductoConStock } from '../common/utils/stock-disponible-sede';

// ───────────────────────────────────────────────────────────── límites ──
const MAX_GRUPOS_ATRIBUTO = 20;
const MAX_VALORES_GRUPO = 50;
const MAX_LARGO_VALOR = 80;
const MAX_LARGO_CLAVE = 60;
/** Valores por faceta en la respuesta (las demás se recortan). */
const MAX_OPCIONES_FACETA = 60;
/** Un atributo técnico de texto libre con más valores no es una buena faceta. */
const MAX_DISTINTOS_TECNICO = 15;

const CLAVES_PROHIBIDAS = new Set(['__proto__', 'constructor', 'prototype']);

/** Texto comparable: sin tildes, minúsculas y espacios simples. */
export function normalizarFiltro(valor: unknown): string {
  if (typeof valor !== 'string' && typeof valor !== 'number') return '';
  return sinTildes(String(valor)).replace(/\s+/g, ' ').trim().toLowerCase();
}

// ─────────────────────────────────────────────────────────────── query ──
export interface FiltrosCatalogo {
  /** Nombres tal cual ("Polos", "Ropa › Polos"). */
  categorias: string[];
  marcas: string[];
  /** clave normalizada → valores normalizados. */
  atributos: Map<string, Set<string>>;
  minPrecio?: number;
  maxPrecio?: number;
  enStock: boolean;
  enOferta: boolean;
}

const esBool = (v: unknown): boolean => {
  if (v === true) return true;
  if (typeof v !== 'string') return false;
  const t = v.trim().toLowerCase();
  return t === 'true' || t === '1';
};

/** "a,b" | ["a","b"] | ["a,b","c"] → ["a","b","c"] (sin vacíos ni repetidos). */
export function listaDeQuery(valor: unknown, max = MAX_VALORES_GRUPO): string[] {
  const crudos = Array.isArray(valor) ? valor : [valor];
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const c of crudos) {
    if (typeof c !== 'string') continue;
    for (const parte of c.split(',')) {
      const v = parte.replace(/\s+/g, ' ').trim();
      if (!v || v.length > MAX_LARGO_VALOR) continue;
      const k = normalizarFiltro(v);
      if (vistos.has(k)) continue;
      vistos.add(k);
      out.push(v);
      if (out.length >= max) return out;
    }
  }
  return out;
}

const precioDeQuery = (v: unknown): number | undefined => {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : undefined;
  if (typeof v !== 'string' || !v.trim()) return undefined;
  const n = Number(v.trim());
  return Number.isFinite(n) && n >= 0 && n < 1e9 ? n : undefined;
};

/**
 * `attr[Talla]=M,L&attr[Color]=Rojo`. Express (qs) lo entrega como objeto
 * `{ attr: { Talla: 'M,L' } }`; con otro parser llega como clave plana
 * `"attr[Talla]"`. Se aceptan ambos.
 */
function atributosDeQuery(query: Record<string, unknown>): Map<string, Set<string>> {
  const pares: Array<[string, unknown]> = [];
  const anidado = query.attr;
  if (anidado && typeof anidado === 'object' && !Array.isArray(anidado)) {
    pares.push(...Object.entries(anidado as Record<string, unknown>));
  }
  for (const [k, v] of Object.entries(query)) {
    const m = /^attr\[([^\]]+)\]$/.exec(k);
    if (m) pares.push([m[1], v]);
  }
  const out = new Map<string, Set<string>>();
  for (const [claveCruda, valor] of pares) {
    if (out.size >= MAX_GRUPOS_ATRIBUTO) break;
    if (typeof claveCruda !== 'string' || claveCruda.length > MAX_LARGO_CLAVE) continue;
    const clave = normalizarFiltro(claveCruda);
    if (!clave || CLAVES_PROHIBIDAS.has(clave)) continue;
    const valores = listaDeQuery(valor).map(normalizarFiltro).filter(Boolean);
    if (!valores.length) continue;
    const previos = out.get(clave) ?? new Set<string>();
    valores.forEach((v) => previos.size < MAX_VALORES_GRUPO && previos.add(v));
    out.set(clave, previos);
  }
  return out;
}

/** Filtros del comprador desde la query de /products o /facetas. */
export function parseFiltrosCatalogo(query: Record<string, unknown> = {}): FiltrosCatalogo {
  const q = query && typeof query === 'object' ? query : {};
  let minPrecio = precioDeQuery(q.minPrice);
  let maxPrecio = precioDeQuery(q.maxPrice);
  if (minPrecio !== undefined && maxPrecio !== undefined && minPrecio > maxPrecio) {
    [minPrecio, maxPrecio] = [maxPrecio, minPrecio];
  }
  return {
    categorias: listaDeQuery(q.category),
    // `brand` (lo que ya mandaban las plantillas) y `marca`: se suman.
    marcas: listaDeQuery([...listaDeQuery(q.brand), ...listaDeQuery(q.marca)]),
    atributos: atributosDeQuery(q),
    minPrecio,
    maxPrecio,
    enStock: esBool(q.enStock),
    enOferta: esBool(q.enOferta),
  };
}

/** ¿Hay algún filtro que se resuelve en memoria? */
export function hayFiltrosEnMemoria(f: FiltrosCatalogo): boolean {
  return (
    f.categorias.length > 0 ||
    f.marcas.length > 0 ||
    f.atributos.size > 0 ||
    f.minPrecio !== undefined ||
    f.maxPrecio !== undefined ||
    f.enStock ||
    f.enOferta
  );
}

/** Clave estable de los filtros (para la caché). */
export function claveFiltros(f: FiltrosCatalogo): string {
  return JSON.stringify([
    f.categorias.map(normalizarFiltro).sort(),
    f.marcas.map(normalizarFiltro).sort(),
    [...f.atributos.entries()].map(([k, v]) => [k, [...v].sort()]).sort(),
    f.minPrecio ?? null,
    f.maxPrecio ?? null,
    f.enStock,
    f.enOferta,
  ]);
}

// ──────────────────────────────────────────────────────── universo ──
type Cat = { nombre?: string | null; padre?: { nombre?: string | null } | null } | null | undefined;

export interface CandidatoFiltro extends CandidatoCatalogo {
  categoria?: Cat;
  categoriasExtra?: Array<{ categoria?: Cat }> | null;
  marca?: { nombre?: string | null } | null;
  opcionesAtributos?: unknown;
  atributosTecnicos?: unknown;
  variantes?: Array<{ id: number; valoresAtributos?: unknown }> | null;
}

/** Valores de atributo de una combinación: clave → valores (normalizados). */
type Combo = { valores: Map<string, Set<string>>; id: number };

/** Lo que el filtro necesita de cada producto, calculado una sola vez. */
export interface PerfilFiltro<T extends CandidatoFiltro = CandidatoFiltro> {
  producto: T;
  precio: number;
  enOferta: boolean;
  /** Claves de categoría: "madre", "hija", "madre>hija" (normalizadas). */
  categorias: Set<string>;
  /** Para la faceta: [madre, hija|null] de cada fila (texto visible). */
  ramas: Array<[string, string | null]>;
  marca: string;
  marcaVisible: string;
  /** Una por variante; sin variantes, una con los atributos del producto. */
  combos: Combo[];
  /** Combos que vienen de variantes (su stock es el de cada variante). */
  porVariante: boolean;
}

/** Atributos técnicos que sí son buenas facetas (mismo criterio que la tienda). */
const CLAVES_TECNICAS = new Set(
  [
    'procesador', 'memoriaRam', 'almacenamiento', 'tipoAlmacenamiento', 'tipoDisco',
    'tarjetaGrafica', 'pantalla', 'resolucionPantalla', 'sistemaOperativo', 'color',
    'material', 'talla', 'tamanoRueda', 'ruedaPulgadas', 'tipoFreno', 'velocidades',
    'suspension', 'genero',
  ].map((k) => k.toLowerCase()),
);
const ETIQUETAS_TECNICAS: Record<string, string> = {
  procesador: 'Procesador', memoriaram: 'Memoria RAM', almacenamiento: 'Almacenamiento',
  tipoalmacenamiento: 'Tipo de disco', tipodisco: 'Tipo de disco', tarjetagrafica: 'Tarjeta gráfica',
  pantalla: 'Pantalla', resolucionpantalla: 'Resolución', sistemaoperativo: 'Sistema operativo',
  color: 'Color', material: 'Material', talla: 'Talla', tamanorueda: 'Tamaño de rueda',
  ruedapulgadas: 'Tamaño de rueda', tipofreno: 'Tipo de freno', velocidades: 'Velocidades',
  suspension: 'Suspensión', genero: 'Género',
};

/** Claves técnicas de texto libre (normalizadas): con muchos valores no sirven de faceta. */
const TECNICAS_LIBRES = new Set(
  Object.entries(ETIQUETAS_TECNICAS)
    .filter(([k]) => !['procesador', 'memoriaram', 'almacenamiento', 'talla', 'color'].includes(k))
    .map(([, etiqueta]) => normalizarFiltro(etiqueta)),
);

/** Procesador, RAM y almacenamiento en grupos legibles ("Core i5-1235U" → "Intel Core i5"). */
const BUCKETS: Record<string, (raw: string) => string | null> = {
  procesador: (raw) => {
    const v = raw.toLowerCase();
    const tabla: Array<[RegExp, string]> = [
      [/core\s*i9|\bi9\b/, 'Intel Core i9'], [/core\s*i7|\bi7\b/, 'Intel Core i7'],
      [/core\s*i5|\bi5\b/, 'Intel Core i5'], [/core\s*i3|\bi3\b/, 'Intel Core i3'],
      [/celeron/, 'Intel Celeron'], [/atom/, 'Intel Atom'], [/pentium/, 'Intel Pentium'],
      [/ryzen\s*9|\br9\b/, 'AMD Ryzen 9'], [/ryzen\s*7|\br7\b/, 'AMD Ryzen 7'],
      [/ryzen\s*5|\br5\b/, 'AMD Ryzen 5'], [/ryzen\s*3|\br3\b/, 'AMD Ryzen 3'],
      [/apple\s*m\d|\bm[1-4]\b/, 'Apple M'], [/snapdragon/, 'Snapdragon'],
    ];
    return tabla.find(([re]) => re.test(v))?.[1] ?? null;
  },
  memoriaram: (raw) => {
    const m = /(\d+)\s*gb/i.exec(raw);
    return m ? `${m[1]} GB` : null;
  },
  almacenamiento: (raw) => {
    const tb = /(\d+)\s*tb/i.exec(raw);
    if (tb) return `${tb[1]} TB`;
    const gb = /(\d+)\s*gb/i.exec(raw);
    return gb ? `${gb[1]} GB` : null;
  },
};

const texto = (v: unknown): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : typeof v === 'number' ? String(v) : '';

/**
 * Registro de etiquetas visibles: cada clave/valor normalizado guarda la
 * forma más usada ("M" gana a "m" si aparece más veces).
 */
export class Etiquetas {
  private votos = new Map<string, Map<string, number>>();
  votar(norm: string, visible: string) {
    if (!norm || !visible) return;
    const m = this.votos.get(norm) ?? new Map<string, number>();
    m.set(visible, (m.get(visible) ?? 0) + 1);
    this.votos.set(norm, m);
  }
  de(norm: string, porDefecto = norm): string {
    const m = this.votos.get(norm);
    if (!m) return porDefecto;
    let mejor = porDefecto;
    let n = -1;
    m.forEach((c, v) => {
      if (c > n) {
        mejor = v;
        n = c;
      }
    });
    return mejor;
  }
}

function agregar(
  valores: Map<string, Set<string>>,
  claveVisible: string,
  valorVisible: string,
  etiquetas: { claves: Etiquetas; valores: Etiquetas },
  claveNormPredef?: string,
) {
  const clave = claveNormPredef ?? normalizarFiltro(claveVisible);
  const valor = normalizarFiltro(valorVisible);
  if (!clave || !valor || valorVisible.length > MAX_LARGO_VALOR) return;
  const set = valores.get(clave) ?? new Set<string>();
  set.add(valor);
  valores.set(clave, set);
  etiquetas.claves.votar(clave, claveVisible);
  etiquetas.valores.votar(`${clave}\u0000${valor}`, valorVisible);
}

/** Atributos que valen para todo el producto (técnicos y opciones sin variantes). */
function atributosDeProducto(
  p: CandidatoFiltro,
  conOpciones: boolean,
  etiquetas: { claves: Etiquetas; valores: Etiquetas },
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const tecnicos = p.atributosTecnicos;
  if (tecnicos && typeof tecnicos === 'object' && !Array.isArray(tecnicos)) {
    for (const [claveCruda, crudo] of Object.entries(tecnicos as Record<string, unknown>)) {
      const clave = claveCruda.toLowerCase();
      if (!CLAVES_TECNICAS.has(clave)) continue;
      const raw = texto(crudo);
      if (!raw || raw.length > 60) continue;
      const visible = BUCKETS[clave]?.(raw) ?? (BUCKETS[clave] ? null : raw);
      if (!visible) continue;
      agregar(out, ETIQUETAS_TECNICAS[clave] ?? claveCruda, visible, etiquetas);
    }
  }
  if (conOpciones && Array.isArray(p.opcionesAtributos)) {
    for (const op of p.opcionesAtributos as Array<{ nombre?: unknown; valores?: unknown }>) {
      const nombre = texto(op?.nombre);
      if (!nombre || nombre.length > MAX_LARGO_CLAVE || !Array.isArray(op?.valores)) continue;
      for (const v of op.valores) {
        const val = texto(v);
        if (val) agregar(out, nombre, val, etiquetas);
      }
    }
  }
  return out;
}

/** Perfil de filtro de un producto (precio del comprador, categorías, combos). */
export function perfilDe<T extends CandidatoFiltro>(
  p: T,
  ahora: Date,
  etiquetas: { claves: Etiquetas; valores: Etiquetas; categorias: Etiquetas; marcas: Etiquetas },
): PerfilFiltro<T> {
  const precio = precioComprador(p, ahora);
  const regular = Number(p.precioUnitario ?? 0) || 0;
  const filas = [p.categoria, ...(Array.isArray(p.categoriasExtra) ? p.categoriasExtra.map((c) => c?.categoria) : [])];
  const categorias = new Set<string>();
  const ramas: Array<[string, string | null]> = [];
  for (const c of filas) {
    const nombre = texto(c?.nombre);
    if (!nombre) continue;
    const padre = texto(c?.padre?.nombre);
    const n = normalizarFiltro(nombre);
    categorias.add(n);
    etiquetas.categorias.votar(n, nombre);
    if (padre) {
      const np = normalizarFiltro(padre);
      categorias.add(np);
      categorias.add(`${np}>${n}`);
      etiquetas.categorias.votar(np, padre);
      ramas.push([padre, nombre]);
    } else {
      ramas.push([nombre, null]);
    }
  }
  const marcaVisible = texto(p.marca?.nombre);
  const marca = normalizarFiltro(marcaVisible);
  if (marca) etiquetas.marcas.votar(marca, marcaVisible);

  const variantes = (Array.isArray(p.variantes) ? p.variantes : []).filter(
    (v) => v && v.valoresAtributos && typeof v.valoresAtributos === 'object' && !Array.isArray(v.valoresAtributos),
  );
  const porVariante = variantes.length > 0;
  const comunes = atributosDeProducto(p, !porVariante, etiquetas);
  const combos: Combo[] = porVariante
    ? variantes.map((v) => {
        const valores = new Map<string, Set<string>>();
        for (const [k, val] of Object.entries(v.valoresAtributos as Record<string, unknown>)) {
          const clave = texto(k);
          const valor = texto(val);
          if (clave && valor && clave.length <= MAX_LARGO_CLAVE) agregar(valores, clave, valor, etiquetas);
        }
        // Lo técnico del padre vale para todas sus variantes (si la variante no lo redefine).
        comunes.forEach((set, clave) => {
          if (!valores.has(clave)) valores.set(clave, set);
        });
        return { id: v.id, valores };
      })
    : [{ id: p.id, valores: comunes }];

  return {
    producto: p,
    precio,
    enOferta: precio < regular,
    categorias,
    ramas,
    marca,
    marcaVisible,
    combos,
    porVariante,
  };
}

/** Clave de una categoría elegida: "Ropa › Polos" → "ropa>polos". */
export function claveCategoria(nombre: string): string {
  const partes = String(nombre ?? '')
    .split(/\s*[›>]\s*/)
    .map(normalizarFiltro)
    .filter(Boolean);
  return partes.slice(0, 2).join('>');
}

// ─────────────────────────────────────────────────────── evaluación ──
export interface StockFiltro {
  /** ¿El producto (o alguna variante) se puede comprar ya? */
  producto(id: number): boolean;
  /** ¿Esa variante (o el producto sin variantes) tiene stock? */
  combo(perfil: PerfilFiltro, combo: Combo): boolean;
}

/**
 * Stock de la tienda (sede/modo, reservas, vendible) para el filtro: mismo
 * criterio que "Solo con stock" (stock-tienda.ts → conStockEnTienda).
 */
export function crearStockFiltro(
  ctx: ContextoStockTienda,
  perfiles: PerfilFiltro[],
  mapa: Map<number, ProductoConStock>,
): StockFiltro {
  const porId = new Map(perfiles.map((p) => [p.producto.id, p.producto]));
  const memo = new Map<number, boolean>();
  const producto = (id: number) => {
    let v = memo.get(id);
    if (v === undefined) {
      const p = porId.get(id);
      v = conStockEnTienda(ctx, { id, variantes: p?.variantes ?? [] }, mapa);
      memo.set(id, v);
    }
    return v;
  };
  return {
    producto,
    combo: (perfil, combo) =>
      perfil.porVariante ? conStockEnTienda(ctx, { id: combo.id }, mapa) : producto(perfil.producto.id),
  };
}

type Grupo = 'categoria' | 'marca' | 'precio' | 'stock' | 'oferta';

/** Filtros preparados para evaluar rápido. */
interface Preparado {
  categorias: Set<string>;
  marcas: Set<string>;
  atributos: Map<string, Set<string>>;
  f: FiltrosCatalogo;
}

const preparar = (f: FiltrosCatalogo): Preparado => ({
  categorias: new Set(f.categorias.map(claveCategoria).filter(Boolean)),
  marcas: new Set(f.marcas.map(normalizarFiltro).filter(Boolean)),
  atributos: f.atributos,
  f,
});

function pasaGrupo(pr: Preparado, p: PerfilFiltro, g: Grupo, stock: StockFiltro | null): boolean {
  switch (g) {
    case 'categoria':
      return !pr.categorias.size || [...pr.categorias].some((c) => p.categorias.has(c));
    case 'marca':
      return !pr.marcas.size || pr.marcas.has(p.marca);
    case 'precio':
      return (
        (pr.f.minPrecio === undefined || p.precio >= pr.f.minPrecio - 1e-9) &&
        (pr.f.maxPrecio === undefined || p.precio <= pr.f.maxPrecio + 1e-9)
      );
    case 'oferta':
      return !pr.f.enOferta || p.enOferta;
    case 'stock':
      return !pr.f.enStock || (!!stock && stock.producto(p.producto.id));
  }
}

const GRUPOS: Grupo[] = ['categoria', 'marca', 'precio', 'oferta', 'stock'];

/** Combos que cumplen los atributos elegidos (menos `sin`) y, con enStock, tienen stock. */
function combosQueCumplen(
  pr: Preparado,
  p: PerfilFiltro,
  sin: string | null,
  conStock: boolean,
  stock: StockFiltro | null,
): Combo[] {
  return p.combos.filter((c) => {
    for (const [clave, elegidos] of pr.atributos) {
      if (clave === sin) continue;
      const tiene = c.valores.get(clave);
      if (!tiene || ![...elegidos].some((v) => tiene.has(v))) return false;
    }
    return !conStock || (!!stock && stock.combo(p, c));
  });
}

function pasaAtributos(pr: Preparado, p: PerfilFiltro, stock: StockFiltro | null, sin: string | null = null): boolean {
  const activos = [...pr.atributos.keys()].filter((k) => k !== sin);
  if (!activos.length) return true; // sin atributos elegidos, el stock lo decide el grupo "stock"
  return combosQueCumplen(pr, p, sin, pr.f.enStock, stock).length > 0;
}

/** Productos que cumplen TODOS los filtros (el listado). */
export function filtrarPerfiles<T extends CandidatoFiltro>(
  perfiles: PerfilFiltro<T>[],
  f: FiltrosCatalogo,
  stock: StockFiltro | null,
): PerfilFiltro<T>[] {
  const pr = preparar(f);
  return perfiles.filter((p) => GRUPOS.every((g) => pasaGrupo(pr, p, g, stock)) && pasaAtributos(pr, p, stock));
}

// ───────────────────────────────────────────────────────── facetas ──
export interface OpcionFaceta {
  valor: string;
  etiqueta: string;
  cantidad: number;
  seleccionado: boolean;
}
export interface FacetaCategoria extends OpcionFaceta {
  subcategorias: OpcionFaceta[];
}
export interface FacetaAtributo {
  clave: string;
  etiqueta: string;
  tipo: 'color' | 'talla' | 'texto';
  opciones: OpcionFaceta[];
}
export interface FacetasCatalogo {
  total: number;
  categorias: FacetaCategoria[];
  marcas: OpcionFaceta[];
  atributos: FacetaAtributo[];
  precio: { min: number; max: number } | null;
  enStock: number;
  enOferta: number;
}

const TALLAS = ['xxxs', 'xxs', 'xs', 's', 'm', 'l', 'xl', 'xxl', '2xl', 'xxxl', '3xl', '4xl', '5xl', 'unica', 'estandar'];
const ordenTalla = (v: string) => {
  const i = TALLAS.indexOf(v);
  return i === -1 ? 100 : i;
};
const compararTexto = (a: string, b: string) => a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true });

function tipoAtributo(clave: string): FacetaAtributo['tipo'] {
  if (/^(color|colores|colour)$/.test(clave)) return 'color';
  if (/^(talla|tallas|size|numero|medida)$/.test(clave)) return 'talla';
  return 'texto';
}

const redondear = (n: number) => Math.round(n * 100) / 100;

/**
 * Facetas con conteos. Cada grupo cuenta los productos que pasan TODOS los
 * demás grupos (no el suyo). Los valores existentes con 0 se devuelven igual
 * (la tienda los muestra apagados); los elegidos siempre salen.
 */
export function calcularFacetas(
  perfiles: PerfilFiltro[],
  f: FiltrosCatalogo,
  stock: StockFiltro | null,
  etiquetas: { claves: Etiquetas; valores: Etiquetas; categorias: Etiquetas; marcas: Etiquetas },
): FacetasCatalogo {
  const pr = preparar(f);
  // pasa[g] por producto: cálculo único.
  const filas = perfiles.map((p) => {
    const g = {} as Record<Grupo, boolean>;
    GRUPOS.forEach((k) => (g[k] = pasaGrupo(pr, p, k, stock)));
    return { p, g, attr: pasaAtributos(pr, p, stock) };
  });
  const pasaMenos = (fila: (typeof filas)[number], sin: Grupo | 'attr' | null) =>
    GRUPOS.every((k) => k === sin || fila.g[k]) && (sin === 'attr' || fila.attr);

  const total = filas.filter((x) => pasaMenos(x, null)).length;

  // Categorías (árbol madre → hijas).
  const madres = new Map<string, { cant: number; hijas: Map<string, number> }>();
  const asegurarMadre = (m: string) => {
    let r = madres.get(m);
    if (!r) madres.set(m, (r = { cant: 0, hijas: new Map() }));
    return r;
  };
  for (const x of filas) {
    const cuenta = pasaMenos(x, 'categoria');
    const madresProducto = new Set<string>();
    const hijasProducto = new Set<string>();
    for (const [madre, hija] of x.p.ramas) {
      const nm = normalizarFiltro(madre);
      madresProducto.add(nm);
      if (hija) hijasProducto.add(`${nm}>${normalizarFiltro(hija)}`);
    }
    madresProducto.forEach((m) => (asegurarMadre(m).cant += cuenta ? 1 : 0));
    hijasProducto.forEach((h) => {
      const [m, hi] = h.split('>');
      const r = asegurarMadre(m);
      r.hijas.set(hi, (r.hijas.get(hi) ?? 0) + (cuenta ? 1 : 0));
    });
  }
  const categorias: FacetaCategoria[] = [...madres.entries()]
    .map(([m, r]) => {
      const etiqueta = etiquetas.categorias.de(m);
      return {
        valor: etiqueta,
        etiqueta,
        cantidad: r.cant,
        seleccionado: pr.categorias.has(m),
        subcategorias: [...r.hijas.entries()]
          .map(([h, cant]) => {
            const eh = etiquetas.categorias.de(h);
            return {
              valor: `${etiqueta} › ${eh}`,
              etiqueta: eh,
              cantidad: cant,
              seleccionado: pr.categorias.has(`${m}>${h}`) || pr.categorias.has(h),
            };
          })
          .sort((a, b) => compararTexto(a.etiqueta, b.etiqueta)),
      };
    })
    .sort((a, b) => compararTexto(a.etiqueta, b.etiqueta));

  // Marcas.
  const marcasCant = new Map<string, number>();
  for (const x of filas) {
    if (!x.p.marca) continue;
    marcasCant.set(x.p.marca, (marcasCant.get(x.p.marca) ?? 0) + (pasaMenos(x, 'marca') ? 1 : 0));
  }
  pr.marcas.forEach((m) => marcasCant.has(m) || marcasCant.set(m, 0));
  const marcas: OpcionFaceta[] = [...marcasCant.entries()]
    .map(([m, cantidad]) => {
      const etiqueta = etiquetas.marcas.de(m, f.marcas.find((x) => normalizarFiltro(x) === m) ?? m);
      return { valor: etiqueta, etiqueta, cantidad, seleccionado: pr.marcas.has(m) };
    })
    .sort((a, b) => compararTexto(a.etiqueta, b.etiqueta));

  // Atributos: por cada clave, los combos que cumplen los OTROS atributos.
  const universoAttr = new Map<string, Map<string, number>>();
  for (const x of filas) {
    for (const c of x.p.combos) {
      c.valores.forEach((vals, clave) => {
        const m = universoAttr.get(clave) ?? new Map<string, number>();
        vals.forEach((v) => m.has(v) || m.set(v, 0));
        universoAttr.set(clave, m);
      });
    }
  }
  pr.atributos.forEach((vals, clave) => {
    const m = universoAttr.get(clave) ?? new Map<string, number>();
    vals.forEach((v) => m.has(v) || m.set(v, 0));
    universoAttr.set(clave, m);
  });
  for (const x of filas) {
    if (!GRUPOS.every((k) => x.g[k])) continue;
    universoAttr.forEach((conteo, clave) => {
      const vistos = new Set<string>();
      for (const c of combosQueCumplen(pr, x.p, clave, f.enStock, stock)) {
        c.valores.get(clave)?.forEach((v) => vistos.add(v));
      }
      vistos.forEach((v) => conteo.set(v, (conteo.get(v) ?? 0) + 1));
    });
  }
  const atributos: FacetaAtributo[] = [];
  universoAttr.forEach((conteo, clave) => {
    const tipo = tipoAtributo(clave);
    if (TECNICAS_LIBRES.has(clave) && conteo.size > MAX_DISTINTOS_TECNICO && !pr.atributos.has(clave)) return;
    const elegidos = pr.atributos.get(clave) ?? new Set<string>();
    const opciones = [...conteo.entries()]
      .map(([v, cantidad]) => ({
        valor: etiquetas.valores.de(`${clave}\u0000${v}`, v),
        etiqueta: etiquetas.valores.de(`${clave}\u0000${v}`, v),
        cantidad,
        seleccionado: elegidos.has(v),
        _n: v,
      }))
      .sort((a, b) =>
        tipo === 'talla'
          ? ordenTalla(a._n) - ordenTalla(b._n) || compararTexto(a.etiqueta, b.etiqueta)
          : compararTexto(a.etiqueta, b.etiqueta),
      );
    const recortadas = opciones.filter((o, i) => i < MAX_OPCIONES_FACETA || o.seleccionado);
    atributos.push({
      clave: etiquetas.claves.de(clave),
      etiqueta: etiquetas.claves.de(clave),
      tipo,
      opciones: recortadas.map(({ _n, ...o }) => o),
    });
  });
  const pesoClave = (a: FacetaAtributo) => (a.tipo === 'talla' ? 0 : a.tipo === 'color' ? 1 : 2);
  atributos.sort(
    (a, b) =>
      pesoClave(a) - pesoClave(b) ||
      b.opciones.reduce((s, o) => s + o.cantidad, 0) - a.opciones.reduce((s, o) => s + o.cantidad, 0) ||
      compararTexto(a.etiqueta, b.etiqueta),
  );

  // Precio: rango de lo que pasa los demás filtros (el slider no se mueve al arrastrarlo).
  let min = Infinity;
  let max = -Infinity;
  let enStock = 0;
  let enOferta = 0;
  for (const x of filas) {
    if (pasaMenos(x, 'precio')) {
      min = Math.min(min, x.p.precio);
      max = Math.max(max, x.p.precio);
    }
    // "En stock": lo que pasa todo lo demás y se puede comprar ya (con los
    // atributos elegidos, en una variante con stock).
    if (GRUPOS.every((k) => k === 'stock' || x.g[k]) && stock?.producto(x.p.producto.id)) {
      const conAttr = pr.atributos.size ? combosQueCumplen(pr, x.p, null, true, stock).length > 0 : true;
      if (conAttr) enStock++;
    }
    if (pasaMenos(x, 'oferta') && x.p.enOferta) enOferta++;
  }

  return {
    total,
    categorias,
    marcas,
    atributos,
    precio: min <= max ? { min: redondear(Math.floor(min * 100) / 100), max: redondear(Math.ceil(max * 100) / 100) } : null,
    enStock,
    enOferta,
  };
}

/** Para la respuesta: los filtros que se aplicaron (ya normalizados y validados). */
export function filtrosAplicados(f: FiltrosCatalogo) {
  return {
    categorias: f.categorias,
    marcas: f.marcas,
    atributos: Object.fromEntries([...f.atributos.entries()].map(([k, v]) => [k, [...v]])),
    minPrice: f.minPrecio ?? null,
    maxPrice: f.maxPrecio ?? null,
    enStock: f.enStock,
    enOferta: f.enOferta,
  };
}
