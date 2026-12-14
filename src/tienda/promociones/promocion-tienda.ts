/**
 * Motor de promociones de la tienda virtual (sin base de datos).
 *
 * Recibe las líneas que resolvió el servidor (precio real, unidades,
 * categorías) y las promociones vigentes, y devuelve cuánto descuenta cada
 * promoción y en qué líneas. Es determinista: mismas entradas, mismo
 * resultado, sin depender del orden en que llegan las promos.
 *
 * Reglas de apilado:
 *  1. "Compra X, lleva Y" (BXGY) descuenta las unidades MÁS BARATAS que
 *     pueden ser "lleva" (estándar del mercado) y nunca más que el precio de
 *     la unidad. Las unidades que usa (las que se compran y las que se
 *     llevan) quedan tomadas: ningún otro descuento automático cae sobre ellas.
 *  2. Las automáticas (porcentaje o monto por unidad) van sobre las unidades
 *     libres: como mucho UNA por línea, la que más ahorra al cliente.
 *  3. Se prueban dos escenarios —BXGY + automáticas sobre lo que queda, y solo
 *     automáticas— y gana el que más ahorra: un 2x1 nunca deja al cliente
 *     peor que el −60 % que tenía el mismo producto.
 *  4. Empates: prioridad mayor y luego el id menor.
 *  5. "Monto fijo por pedido" (AUTOMATICO_MONTO_PEDIDO, "S/ 20 en compras
 *     desde S/ 150") no toca líneas: es un descuento del pedido entero, va
 *     después de las de línea y como mucho UNO por pedido (el que más ahorra).
 *     Si es `combinableConPromociones` se suma a las de línea; si no, compite
 *     con ellas y gana lo que más ahorra (empate: las de línea). En el
 *     comprobante es un descuento global, como el cupón.
 *
 * El cupón se decide en `cotizarCarrito` (cotizacion-tienda.ts).
 */
import { redondear2 } from '../cupones/cupon-tienda';

export const TIPOS_PROMOCION = [
  'AUTOMATICO_PORCENTAJE',
  'AUTOMATICO_MONTO',
  'COMPRA_X_LLEVA_Y',
  'AUTOMATICO_MONTO_PEDIDO',
] as const;
export type TipoPromocion = (typeof TIPOS_PROMOCION)[number];

export const BENEFICIOS_PROMOCION = ['GRATIS', 'PORCENTAJE', 'PRECIO_FIJO'] as const;
export type BeneficioPromocion = (typeof BENEFICIOS_PROMOCION)[number];

export const ALCANCES_PROMOCION = ['TODO', 'CATEGORIAS', 'PRODUCTOS'] as const;
export type AlcancePromocion = (typeof ALCANCES_PROMOCION)[number];

/** Lo que el motor necesita de la promoción guardada. */
export interface PromocionParaEvaluar {
  id: number;
  nombre: string;
  tipo: TipoPromocion;
  activo: boolean;
  prioridad?: number | null;
  fechaInicio?: Date | null;
  fechaFin?: Date | null;
  valor?: unknown;
  montoMinimo?: unknown;
  usosMaximos?: number | null;
  combinableConCupon?: boolean | null;
  /** Solo AUTOMATICO_MONTO_PEDIDO: ¿se suma a las promos de línea? (por defecto sí). */
  combinableConPromociones?: boolean | null;
  alcance: AlcancePromocion;
  categoriaIds?: number[] | null;
  productoIds?: number[] | null;
  cantidadCompra?: number | null;
  cantidadLleva?: number | null;
  llevaIgualCompra?: boolean | null;
  llevaAlcance?: AlcancePromocion | null;
  llevaCategoriaIds?: number[] | null;
  llevaProductoIds?: number[] | null;
  beneficio?: BeneficioPromocion | null;
  maxAplicaciones?: number | null;
}

/**
 * Una línea del carrito. `unidades` son unidades de venta (una presentación
 * "rollo de 12 m" es 1 unidad, no 12): un 2x1 se cuenta en lo que el
 * comprador ve, no en unidades base.
 */
export interface LineaPromo {
  productoId: number;
  productoPadreId?: number | null;
  categoriaIds?: number[];
  unidades: number;
  /** Precio de una unidad de venta. */
  precioUnidad: number;
  /** Lo que vale la línea (unidades × precio), el tope de su descuento. */
  subtotal: number;
}

export interface LineaDescontada {
  indice: number;
  unidades: number;
  descuento: number;
}

export interface PromocionAplicada {
  promocionId: number;
  nombre: string;
  tipo: TipoPromocion;
  etiqueta: string;
  descuento: number;
  combinableConCupon: boolean;
  /** Solo BXGY: cuántas veces se armó el combo. */
  aplicaciones?: number;
  lineas: LineaDescontada[];
}

export interface AvisoPromocion {
  promocionId: number;
  nombre: string;
  /** Unidades que faltan (BXGY) o 0 si falta monto. */
  faltan: number;
  /** Soles que faltan para el mínimo de compra. */
  montoFaltante?: number;
  mensaje: string;
}

export interface ResultadoPromociones {
  aplicadas: PromocionAplicada[];
  /** Descuento de cada línea, en el orden de entrada. */
  descuentoPorLinea: number[];
  /** Descuento del pedido entero (monto fijo por pedido): va global, no por línea. */
  descuentoPedido?: number;
  /** Líneas + pedido. */
  descuentoTotal: number;
  avisos: AvisoPromocion[];
}

export interface UsosPromociones {
  /** Pedidos no cancelados por promoción (solo hace falta para las que tienen tope). */
  [promocionId: number]: number;
}

export interface ContextoPromociones {
  ahora: Date;
  usos?: UsosPromociones;
}

const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const entero = (v: unknown, minimo = 1): number => {
  const n = Math.floor(num(v));
  return n >= minimo ? n : minimo;
};

const soles = (n: number) => `S/ ${n.toFixed(2)}`;

/** Orden estable para desempatar: prioridad mayor, luego id menor. */
const antes = (a: PromocionParaEvaluar, b: PromocionParaEvaluar) =>
  num(b.prioridad) - num(a.prioridad) || a.id - b.id;

/** ¿La línea entra en un conjunto (alcance + ids)? La variante cuenta como su padre. */
export function enConjunto(
  alcance: AlcancePromocion | null | undefined,
  categoriaIds: number[] | null | undefined,
  productoIds: number[] | null | undefined,
  linea: Pick<LineaPromo, 'productoId' | 'productoPadreId' | 'categoriaIds'>,
): boolean {
  if (!alcance || alcance === 'TODO') return true;
  if (alcance === 'PRODUCTOS') {
    const ids = new Set(productoIds ?? []);
    return ids.has(linea.productoId) || (linea.productoPadreId != null && ids.has(linea.productoPadreId));
  }
  const ids = new Set(categoriaIds ?? []);
  return (linea.categoriaIds ?? []).some((c) => ids.has(c));
}

export const esCompra = (p: PromocionParaEvaluar, l: LineaPromo) =>
  enConjunto(p.alcance, p.categoriaIds, p.productoIds, l);

export const esLleva = (p: PromocionParaEvaluar, l: LineaPromo) =>
  p.llevaIgualCompra !== false
    ? esCompra(p, l)
    : enConjunto(p.llevaAlcance ?? 'TODO', p.llevaCategoriaIds, p.llevaProductoIds, l);

/** Texto corto para la insignia de la tarjeta: "2x1", "-15%", "2do -50%"… */
export function etiquetaPromocion(
  p: Pick<PromocionParaEvaluar, 'tipo' | 'valor' | 'cantidadCompra' | 'cantidadLleva' | 'beneficio' | 'llevaIgualCompra'>,
): string {
  const valor = num(p.valor);
  const valorTexto = Number.isInteger(valor) ? String(valor) : valor.toFixed(2);
  if (p.tipo === 'AUTOMATICO_PORCENTAJE') return `-${valorTexto}%`;
  if (p.tipo === 'AUTOMATICO_MONTO') return `-${soles(valor)}`;
  if (p.tipo === 'AUTOMATICO_MONTO_PEDIDO') return `-${soles(valor)} en tu pedido`;
  const x = entero(p.cantidadCompra);
  const y = entero(p.cantidadLleva);
  const beneficio = p.beneficio ?? 'GRATIS';
  if (beneficio === 'GRATIS') return p.llevaIgualCompra === false ? 'Regalo' : `${x + y}x${x}`;
  const premio = beneficio === 'PORCENTAJE' ? `-${valorTexto}%` : `a ${soles(valor)}`;
  return x === 1 && y === 1 ? `2do ${premio}` : `Compra ${x} lleva ${y} ${premio}`;
}

/** ¿Vale ahora (activa, en fechas, con usos)? El mínimo se mira aparte. */
export function promocionVigente(p: PromocionParaEvaluar, ahora: Date, usos: UsosPromociones = {}): boolean {
  if (!p.activo) return false;
  const t = ahora.getTime();
  if (p.fechaInicio && t < new Date(p.fechaInicio).getTime()) return false;
  if (p.fechaFin && t > new Date(p.fechaFin).getTime()) return false;
  if (p.usosMaximos != null && (usos[p.id] ?? 0) >= p.usosMaximos) return false;
  return true;
}

/** Descuento de UNA unidad que se "lleva", nunca más que su precio. */
function descuentoUnidadLleva(p: PromocionParaEvaluar, precio: number): number {
  const beneficio = p.beneficio ?? 'GRATIS';
  if (beneficio === 'GRATIS') return precio;
  if (beneficio === 'PORCENTAJE') return (precio * Math.min(Math.max(num(p.valor), 0), 100)) / 100;
  return Math.max(0, precio - Math.max(num(p.valor), 0));
}

interface ConteoBxgy {
  soloCompra: number;
  soloLleva: number;
  ambos: number;
}

/** ¿Alcanzan las unidades para armar k combos? Las "ambos" cubren lo que falte de cada lado. */
const alcanza = (k: number, x: number, y: number, c: ConteoBxgy) =>
  Math.max(0, k * x - c.soloCompra) + Math.max(0, k * y - c.soloLleva) <= c.ambos;

/** Mayor k que alcanza (búsqueda binaria: las cantidades pueden ser grandes). */
function combosPosibles(x: number, y: number, c: ConteoBxgy, tope: number | null): number {
  let alto = Math.floor((c.soloCompra + c.soloLleva + c.ambos) / (x + y));
  if (tope != null) alto = Math.min(alto, tope);
  let bajo = 0;
  while (bajo < alto) {
    const medio = Math.ceil((bajo + alto) / 2);
    if (alcanza(medio, x, y, c)) bajo = medio;
    else alto = medio - 1;
  }
  return bajo;
}

function conteo(p: PromocionParaEvaluar, lineas: LineaPromo[], libres: number[]): ConteoBxgy {
  const c: ConteoBxgy = { soloCompra: 0, soloLleva: 0, ambos: 0 };
  lineas.forEach((l, i) => {
    const n = libres[i];
    if (!(n > 0)) return;
    const compra = esCompra(p, l);
    const lleva = esLleva(p, l);
    if (compra && lleva) c.ambos += n;
    else if (compra) c.soloCompra += n;
    else if (lleva) c.soloLleva += n;
  });
  return c;
}

/** Más barata primero; a igual precio, la línea que llegó antes. */
const porPrecio = (lineas: LineaPromo[]) => (a: number, b: number) =>
  lineas[a].precioUnidad - lineas[b].precioUnidad || a - b;

interface EvaluacionBxgy {
  promo: PromocionParaEvaluar;
  combos: number;
  descuento: number;
  /** Unidades que toma de cada línea (compradas + llevadas). */
  consumo: number[];
  lineas: LineaDescontada[];
}

function evaluarBxgy(p: PromocionParaEvaluar, lineas: LineaPromo[], libres: number[]): EvaluacionBxgy {
  const x = entero(p.cantidadCompra);
  const y = entero(p.cantidadLleva);
  const c = conteo(p, lineas, libres);
  const tope = p.maxAplicaciones != null && p.maxAplicaciones > 0 ? p.maxAplicaciones : null;
  const combos = combosPosibles(x, y, c, tope);
  const consumo = lineas.map(() => 0);
  const vacio = { promo: p, combos: 0, descuento: 0, consumo, lineas: [] };
  if (combos <= 0) return vacio;

  // "Lleva": las más baratas, dejando suficientes "ambos" para lo que se compra.
  let cupoAmbos = c.ambos - Math.max(0, combos * x - c.soloCompra);
  let faltaLleva = combos * y;
  const llevadas = lineas.map(() => 0);
  const orden = lineas.map((_, i) => i).sort(porPrecio(lineas));
  for (const i of orden) {
    if (faltaLleva <= 0) break;
    if (!(libres[i] > 0) || !esLleva(p, lineas[i])) continue;
    const ambos = esCompra(p, lineas[i]);
    const puede = ambos ? Math.min(libres[i], cupoAmbos) : libres[i];
    const toma = Math.min(puede, faltaLleva);
    if (toma <= 0) continue;
    llevadas[i] = toma;
    faltaLleva -= toma;
    if (ambos) cupoAmbos -= toma;
  }
  // "Compra": también de las más baratas que quedan, para que lo caro quede
  // libre para otra promo automática.
  let faltaCompra = combos * x;
  const compradas = lineas.map(() => 0);
  for (const i of orden) {
    if (faltaCompra <= 0) break;
    const disponibles = libres[i] - llevadas[i];
    if (!(disponibles > 0) || !esCompra(p, lineas[i])) continue;
    const toma = Math.min(disponibles, faltaCompra);
    compradas[i] = toma;
    faltaCompra -= toma;
  }
  // Con la condición de `alcanza` esto no pasa; si pasara, no se inventa nada.
  if (faltaLleva > 0 || faltaCompra > 0) return vacio;

  const detalle: LineaDescontada[] = [];
  let descuento = 0;
  lineas.forEach((l, i) => {
    consumo[i] = llevadas[i] + compradas[i];
    if (!llevadas[i]) return;
    const monto = redondear2(llevadas[i] * descuentoUnidadLleva(p, l.precioUnidad));
    if (monto > 0) {
      detalle.push({ indice: i, unidades: llevadas[i], descuento: monto });
      descuento = redondear2(descuento + monto);
    }
  });
  return { promo: p, combos, descuento, consumo, lineas: detalle };
}

/** Descuento automático de `unidades` de la línea. */
function ahorroAutomatico(p: PromocionParaEvaluar, l: LineaPromo, unidades: number): number {
  if (!(unidades > 0) || !esCompra(p, l)) return 0;
  const bruto = unidades * l.precioUnidad;
  if (p.tipo === 'AUTOMATICO_PORCENTAJE') {
    return redondear2((bruto * Math.min(Math.max(num(p.valor), 0), 100)) / 100);
  }
  if (p.tipo === 'AUTOMATICO_MONTO') {
    return redondear2(unidades * Math.min(Math.max(num(p.valor), 0), l.precioUnidad));
  }
  return 0;
}

interface Escenario {
  aplicadas: PromocionAplicada[];
  descuentoPorLinea: number[];
  descuentoTotal: number;
}

function aplicada(p: PromocionParaEvaluar, lineasDesc: LineaDescontada[], combos?: number): PromocionAplicada {
  return {
    promocionId: p.id,
    nombre: p.nombre,
    tipo: p.tipo,
    etiqueta: etiquetaPromocion(p),
    descuento: redondear2(lineasDesc.reduce((s, l) => s + l.descuento, 0)),
    combinableConCupon: p.combinableConCupon === true,
    ...(combos != null ? { aplicaciones: combos } : {}),
    lineas: lineasDesc,
  };
}

function escenario(bxgy: PromocionParaEvaluar[], autos: PromocionParaEvaluar[], lineas: LineaPromo[]): Escenario {
  const libres = lineas.map((l) => Math.max(0, Math.floor(num(l.unidades))));
  const porLinea = lineas.map(() => 0);
  const aplicadas: PromocionAplicada[] = [];

  // BXGY: en cada vuelta entra el que más ahorra con lo que queda libre.
  const pendientes = [...bxgy].sort(antes);
  while (pendientes.length) {
    let mejor: EvaluacionBxgy | null = null;
    for (const p of pendientes) {
      const e = evaluarBxgy(p, lineas, libres);
      if (e.descuento > 0 && (!mejor || e.descuento > mejor.descuento)) mejor = e;
    }
    if (!mejor) break;
    mejor.consumo.forEach((n, i) => (libres[i] -= n));
    mejor.lineas.forEach((l) => (porLinea[l.indice] = redondear2(porLinea[l.indice] + l.descuento)));
    aplicadas.push(aplicada(mejor.promo, mejor.lineas, mejor.combos));
    pendientes.splice(pendientes.indexOf(mejor.promo), 1);
  }

  // Automáticas: una por línea, la que más ahorra (empate: prioridad, id).
  const porPromo = new Map<number, LineaDescontada[]>();
  const ordenAutos = [...autos].sort(antes);
  lineas.forEach((l, i) => {
    let ganadora: PromocionParaEvaluar | null = null;
    let ahorro = 0;
    for (const p of ordenAutos) {
      const a = ahorroAutomatico(p, l, libres[i]);
      if (a > ahorro) {
        ganadora = p;
        ahorro = a;
      }
    }
    if (!ganadora) return;
    // Tope: lo que vale la línea menos lo que ya le descontó el BXGY.
    const tope = Math.max(0, redondear2(l.subtotal) - porLinea[i]);
    const monto = redondear2(Math.min(ahorro, tope));
    if (!(monto > 0)) return;
    porLinea[i] = redondear2(porLinea[i] + monto);
    const lista = porPromo.get(ganadora.id) ?? [];
    lista.push({ indice: i, unidades: libres[i], descuento: monto });
    porPromo.set(ganadora.id, lista);
  });
  for (const p of ordenAutos) {
    const lista = porPromo.get(p.id);
    if (lista) aplicadas.push(aplicada(p, lista));
  }

  return {
    aplicadas,
    descuentoPorLinea: porLinea,
    descuentoTotal: redondear2(porLinea.reduce((s, n) => s + n, 0)),
  };
}

/** Mensaje "Agrega 1 más…" para un BXGY al que le falta poco. */
function avisoBxgy(p: PromocionParaEvaluar, lineas: LineaPromo[]): AvisoPromocion | null {
  const x = entero(p.cantidadCompra);
  const y = entero(p.cantidadLleva);
  const libres = lineas.map((l) => Math.max(0, Math.floor(num(l.unidades))));
  const c = conteo(p, lineas, libres);
  if (c.soloCompra + c.soloLleva + c.ambos === 0) return null; // nada de la promo en el carrito
  const tope = p.maxAplicaciones != null && p.maxAplicaciones > 0 ? p.maxAplicaciones : null;
  const k = combosPosibles(x, y, c, tope);
  if (tope != null && k >= tope) return null;
  const meta = k + 1;
  // Qué conviene agregar: del mismo producto (2x1), del "lleva" (regalo) o del "compra".
  const opciones: Array<{ tipo: 'ambos' | 'lleva' | 'compra'; extra: Partial<ConteoBxgy> }> = [];
  if (p.llevaIgualCompra !== false) opciones.push({ tipo: 'ambos', extra: { ambos: 1 } });
  else {
    opciones.push({ tipo: 'lleva', extra: { soloLleva: 1 } });
    opciones.push({ tipo: 'compra', extra: { soloCompra: 1 } });
  }
  let mejor: { tipo: 'ambos' | 'lleva' | 'compra'; n: number } | null = null;
  for (const o of opciones) {
    for (let n = 1; n <= x + y; n++) {
      const sim: ConteoBxgy = {
        soloCompra: c.soloCompra + (o.extra.soloCompra ?? 0) * n,
        soloLleva: c.soloLleva + (o.extra.soloLleva ?? 0) * n,
        ambos: c.ambos + (o.extra.ambos ?? 0) * n,
      };
      if (alcanza(meta, x, y, sim)) {
        if (!mejor || n < mejor.n) mejor = { tipo: o.tipo, n };
        break;
      }
    }
  }
  // Solo cuando está a UNA unidad: "agrega 3 más" no empuja a nadie.
  if (!mejor || mejor.n !== 1) return null;
  const beneficio = p.beneficio ?? 'GRATIS';
  const premio =
    beneficio === 'GRATIS'
      ? 'llévatelo gratis'
      : beneficio === 'PORCENTAJE'
        ? `llévatelo con ${num(p.valor)}% de descuento`
        : `llévatelo a ${soles(num(p.valor))}`;
  // La unidad que falta es la que sale con el beneficio (2x1) o es el regalo.
  const mensaje =
    mejor.tipo === 'ambos'
      ? `Agrega 1 más y ${premio} («${p.nombre}»)`
      : mejor.tipo === 'lleva'
        ? `Agrega el producto de «${p.nombre}» y ${premio}`
        : `Agrega 1 producto de la promo «${p.nombre}» para activarla`;
  return { promocionId: p.id, nombre: p.nombre, faltan: 1, mensaje };
}

/**
 * Descuentos de las promociones sobre el carrito. Las que no están vigentes
 * o no llegan a su mínimo no aplican; de estas últimas sale un aviso si el
 * carrito ya tiene algo de la promo.
 */
export function evaluarPromociones(
  promociones: PromocionParaEvaluar[],
  lineas: LineaPromo[],
  ctx: ContextoPromociones,
): ResultadoPromociones {
  const vigentes = promociones.filter((p) => promocionVigente(p, ctx.ahora, ctx.usos)).sort(antes);
  const bruto = redondear2(lineas.reduce((s, l) => s + num(l.subtotal), 0));
  const avisos: AvisoPromocion[] = [];
  const conMinimo: PromocionParaEvaluar[] = [];
  for (const p of vigentes) {
    const minimo = num(p.montoMinimo);
    if (minimo > 0 && bruto < minimo) {
      const relacionada = lineas.some((l) => esCompra(p, l) || (p.tipo === 'COMPRA_X_LLEVA_Y' && esLleva(p, l)));
      if (relacionada) {
        const falta = redondear2(minimo - bruto);
        avisos.push({
          promocionId: p.id,
          nombre: p.nombre,
          faltan: 0,
          montoFaltante: falta,
          mensaje: `Agrega ${soles(falta)} más para activar «${p.nombre}»`,
        });
      }
      continue;
    }
    conMinimo.push(p);
  }

  const bxgy = conMinimo.filter((p) => p.tipo === 'COMPRA_X_LLEVA_Y');
  const autos = conMinimo.filter((p) => p.tipo === 'AUTOMATICO_PORCENTAJE' || p.tipo === 'AUTOMATICO_MONTO');
  const delPedido = conMinimo.filter((p) => p.tipo === 'AUTOMATICO_MONTO_PEDIDO');
  const conBxgy = escenario(bxgy, autos, lineas);
  const soloAutos = bxgy.length ? escenario([], autos, lineas) : conBxgy;
  // A igual ahorro se queda el que usa menos promociones (gasta menos usos).
  const elegido = soloAutos.descuentoTotal >= conBxgy.descuentoTotal ? soloAutos : conBxgy;

  for (const p of bxgy) {
    const aviso = avisoBxgy(p, lineas);
    if (aviso) avisos.push(aviso);
  }

  return { ...conDescuentoDelPedido(elegido, delPedido, bruto, lineas.length), avisos };
}

/**
 * Suma (o enfrenta) el mejor "monto fijo por pedido" a las promos de línea.
 * El monto nunca pasa de lo que queda de productos: el total no es negativo.
 */
function conDescuentoDelPedido(
  lineas: Escenario,
  delPedido: PromocionParaEvaluar[],
  bruto: number,
  nLineas: number,
): Escenario & { descuentoPedido: number } {
  let mejor: { escenario: Escenario; descuentoPedido: number } = { escenario: lineas, descuentoPedido: 0 };
  for (const p of [...delPedido].sort(antes)) {
    const suma = p.combinableConPromociones !== false;
    const base = suma ? lineas : { aplicadas: [], descuentoPorLinea: Array(nLineas).fill(0), descuentoTotal: 0 };
    const monto = redondear2(Math.min(Math.max(num(p.valor), 0), Math.max(0, bruto - base.descuentoTotal)));
    if (!(monto > 0)) continue;
    const total = redondear2(base.descuentoTotal + monto);
    // Estricto: a igual ahorro se queda lo que ya estaba (las de línea o la de mayor prioridad).
    if (total > redondear2(mejor.escenario.descuentoTotal + mejor.descuentoPedido)) {
      mejor = {
        escenario: { ...base, aplicadas: [...base.aplicadas, aplicada(p, [])] },
        descuentoPedido: monto,
      };
    }
  }
  const { escenario: e, descuentoPedido } = mejor;
  if (!descuentoPedido) return { ...e, descuentoPedido: 0 };
  // `aplicada` suma las líneas (ninguna): el descuento del pedido va aparte.
  const aplicadas = e.aplicadas.map((a, i) =>
    i === e.aplicadas.length - 1 ? { ...a, descuento: descuentoPedido } : a,
  );
  return {
    aplicadas,
    descuentoPorLinea: e.descuentoPorLinea,
    descuentoPedido,
    descuentoTotal: redondear2(e.descuentoTotal + descuentoPedido),
  };
}
