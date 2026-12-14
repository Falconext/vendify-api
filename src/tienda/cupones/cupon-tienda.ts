/**
 * Reglas puras de los cupones de la tienda virtual.
 *
 * Aquí no hay base de datos: el servicio (cupones-tienda.service.ts) carga el
 * cupón, los usos y las categorías del carrito y le pregunta a `evaluarCupon`
 * si se puede canjear y cuánto descuenta. Lo mismo responde el endpoint
 * público de "Aplicar cupón" y la creación del pedido, así que el checkout
 * nunca promete un descuento que el pedido después no respete.
 *
 * Cómo termina en el comprobante: el pedido guarda `subtotal` (bruto de
 * productos), `descuentoCupon` y `total` = subtotal − descuento + envío. La
 * nota de venta (pedido-nota-venta.ts) y el punto de venta lo tratan como un
 * descuento global que se reparte en el valor unitario de cada línea
 * (comprobante/descuento-global.ts): la base imponible y el IGV bajan con el
 * descuento, que es lo que SUNAT exige para un descuento que afecta la base.
 * El envío nunca se descuenta (salvo el cupón de envío gratis, que lo pone en 0).
 */

export const TIPOS_CUPON = ['PORCENTAJE', 'MONTO_FIJO', 'ENVIO_GRATIS'] as const;
export type TipoCupon = (typeof TIPOS_CUPON)[number];

export const ALCANCES_CUPON = ['TODO', 'CATEGORIAS', 'PRODUCTOS'] as const;
export type AlcanceCupon = (typeof ALCANCES_CUPON)[number];

/** Lo que las reglas necesitan del cupón guardado. */
export interface CuponParaEvaluar {
  id: number;
  codigo: string;
  tipo: TipoCupon;
  valor: unknown;
  montoMinimo?: unknown;
  descuentoMaximo?: unknown;
  fechaInicio?: Date | null;
  fechaFin?: Date | null;
  usosMaximos?: number | null;
  usosPorCliente?: number | null;
  soloPrimeraCompra?: boolean | null;
  activo: boolean;
  alcance: AlcanceCupon;
  categoriaIds?: number[] | null;
  productoIds?: number[] | null;
  /** Reglas de combinación (ver `cuponesCombinables`). Sin dato: las de antes. */
  combinaConPromociones?: boolean | null;
  combinaConCupones?: boolean | null;
  combinaConEnvioGratis?: boolean | null;
  /** Fila "padre" de un lote: no se canjea, solo agrupa los códigos. */
  esLote?: boolean | null;
}

/** Una línea del carrito ya con su precio resuelto por el servidor. */
export interface LineaParaCupon {
  productoId: number;
  subtotal: number;
  /** Producto padre si la línea es una variante (talla/color). */
  productoPadreId?: number | null;
  /** Categorías de la línea (principal, extra y sus madres). */
  categoriaIds?: number[];
}

/** Usos contados en la base (pedidos no cancelados). */
export interface UsosDelCupon {
  usosTotales: number;
  /** Pedidos de este cliente con este cupón. */
  usosDelCliente: number;
  /** Pedidos de este cliente en la tienda, con o sin cupón. */
  pedidosPreviosCliente: number;
  /** Sin celular ni documento no se pueden mirar las reglas por cliente. */
  clienteIdentificado: boolean;
}

export interface ContextoCupon {
  lineas: LineaParaCupon[];
  ahora: Date;
  usos: UsosDelCupon;
  tipoEntrega?: 'RECOJO' | 'ENVIO';
  /** El negocio coordina el envío aparte: no hay costo que regalar. */
  envioACoordinar?: boolean | null;
}

export type MotivoCupon =
  | 'NO_VALIDO'
  | 'VENCIDO'
  | 'AGOTADO'
  | 'YA_USADO'
  | 'PRIMERA_COMPRA'
  | 'MINIMO'
  | 'NO_APLICA'
  | 'SOLO_DELIVERY'
  /** El segundo cupón no se acepta con el primero (`motivoNoCombinables`). */
  | 'NO_COMBINABLE';

export interface ResultadoCupon {
  valido: boolean;
  /** Texto para el comprador (solo cuando no es válido). */
  motivo?: string;
  codigoMotivo?: MotivoCupon;
  codigo?: string;
  tipo?: TipoCupon;
  /** Descuento sobre los productos, en soles (0 en envío gratis). */
  descuento: number;
  subtotalElegible: number;
  envioGratis: boolean;
}

export const MENSAJE_CUPON_NO_VALIDO = 'Cupón no válido';

const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export const redondear2 = (n: number): number =>
  Math.round((n + Number.EPSILON) * 100) / 100;

const soles = (n: number) => `S/ ${n.toFixed(2)}`;

/** "  bienvenida 10 " → "BIENVENIDA10". Mismo código escrito de cualquier forma. */
export function normalizarCodigoCupon(codigo: unknown): string {
  if (typeof codigo !== 'string') return '';
  return codigo.normalize('NFKC').replace(/\s+/g, '').toUpperCase();
}

/** Formato permitido al crear: letras, números, guion y guion bajo. */
export const FORMATO_CODIGO_CUPON = /^[A-Z0-9Ñ_-]{3,30}$/;

/** Celular del comprador para contar sus usos: los últimos 9 dígitos. */
export function normalizarCelularCupon(celular: unknown): string | null {
  const digitos = String(celular ?? '').replace(/\D/g, '');
  if (digitos.length < 6) return null;
  return digitos.slice(-9);
}

/** DNI/CE/RUC sin espacios ni guiones, en mayúsculas. */
export function normalizarDocumentoCupon(documento: unknown): string | null {
  const limpio = String(documento ?? '')
    .replace(/[^0-9A-Za-z]/g, '')
    .toUpperCase();
  return limpio.length >= 8 ? limpio : null;
}

// Perú no tiene horario de verano: Lima es UTC−5 todo el año.
const OFFSET_LIMA = '-05:00';
const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-12-01" → 2026-12-01 00:00 en Lima. */
export function inicioDelDiaLima(fecha: string): Date {
  if (!FECHA_ISO.test(fecha)) throw new Error(`Fecha inválida: ${fecha}`);
  return new Date(`${fecha}T00:00:00.000${OFFSET_LIMA}`);
}

/** "2026-12-31" → 2026-12-31 23:59:59.999 en Lima: el último día cuenta entero. */
export function finDelDiaLima(fecha: string): Date {
  if (!FECHA_ISO.test(fecha)) throw new Error(`Fecha inválida: ${fecha}`);
  return new Date(`${fecha}T23:59:59.999${OFFSET_LIMA}`);
}

/** Fecha calendario en Lima (YYYY-MM-DD) de un instante. */
export function fechaLima(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(d);
}

/** ¿La línea entra en el alcance del cupón? */
export function lineaElegible(cupon: CuponParaEvaluar, linea: LineaParaCupon): boolean {
  if (cupon.alcance === 'TODO') return true;
  if (cupon.alcance === 'PRODUCTOS') {
    const ids = new Set(cupon.productoIds ?? []);
    return ids.has(linea.productoId) || (linea.productoPadreId != null && ids.has(linea.productoPadreId));
  }
  const ids = new Set(cupon.categoriaIds ?? []);
  return (linea.categoriaIds ?? []).some((c) => ids.has(c));
}

/** Descuento sobre lo elegible según el tipo, con sus topes. */
export function calcularDescuento(cupon: CuponParaEvaluar, subtotalElegible: number): number {
  const base = Math.max(0, subtotalElegible);
  let descuento = 0;
  if (cupon.tipo === 'PORCENTAJE') {
    const pct = Math.min(Math.max(num(cupon.valor), 0), 100);
    descuento = redondear2((base * pct) / 100);
    const tope = num(cupon.descuentoMaximo);
    if (tope > 0) descuento = Math.min(descuento, tope);
  } else if (cupon.tipo === 'MONTO_FIJO') {
    descuento = Math.max(num(cupon.valor), 0);
  }
  // Nunca más que lo que vale lo elegible: el total no puede quedar negativo.
  return redondear2(Math.min(descuento, base));
}

const rechazo = (
  codigoMotivo: MotivoCupon,
  motivo: string,
  extra: Partial<ResultadoCupon> = {},
): ResultadoCupon => ({
  valido: false,
  codigoMotivo,
  motivo,
  descuento: 0,
  subtotalElegible: 0,
  envioGratis: false,
  ...extra,
});

/**
 * ¿Se puede canjear el cupón con este carrito? El mensaje es genérico
 * ("Cupón no válido") cuando no existe, está apagado o aún no empieza —no se
 * revela qué códigos existen— y concreto solo cuando le sirve al comprador
 * (vencido, agotado, compra mínima, no aplica a su carrito, ya lo usó).
 */
export function evaluarCupon(
  cupon: CuponParaEvaluar | null | undefined,
  ctx: ContextoCupon,
): ResultadoCupon {
  if (!cupon || !cupon.activo || cupon.esLote) return rechazo('NO_VALIDO', MENSAJE_CUPON_NO_VALIDO);
  const ahora = ctx.ahora.getTime();
  if (cupon.fechaInicio && ahora < new Date(cupon.fechaInicio).getTime()) {
    return rechazo('NO_VALIDO', MENSAJE_CUPON_NO_VALIDO);
  }
  if (cupon.fechaFin && ahora > new Date(cupon.fechaFin).getTime()) {
    return rechazo('VENCIDO', 'Este cupón ya venció');
  }
  if (cupon.usosMaximos != null && ctx.usos.usosTotales >= cupon.usosMaximos) {
    return rechazo('AGOTADO', 'Este cupón ya se agotó');
  }
  if (ctx.usos.clienteIdentificado) {
    if (cupon.usosPorCliente != null && ctx.usos.usosDelCliente >= cupon.usosPorCliente) {
      return rechazo(
        'YA_USADO',
        cupon.usosPorCliente === 1
          ? 'Ya usaste este cupón'
          : `Ya usaste este cupón las ${cupon.usosPorCliente} veces permitidas`,
      );
    }
    if (cupon.soloPrimeraCompra && ctx.usos.pedidosPreviosCliente > 0) {
      return rechazo('PRIMERA_COMPRA', 'Este cupón es solo para tu primera compra');
    }
  }

  const subtotal = redondear2(ctx.lineas.reduce((s, l) => s + num(l.subtotal), 0));
  const minimo = num(cupon.montoMinimo);
  if (minimo > 0 && subtotal < minimo) {
    return rechazo('MINIMO', `Este cupón requiere una compra mínima de ${soles(minimo)}`);
  }

  const subtotalElegible = redondear2(
    ctx.lineas.filter((l) => lineaElegible(cupon, l)).reduce((s, l) => s + num(l.subtotal), 0),
  );
  if (!(subtotalElegible > 0)) {
    return rechazo('NO_APLICA', 'Este cupón no aplica a los productos de tu carrito');
  }

  if (cupon.tipo === 'ENVIO_GRATIS') {
    if (ctx.envioACoordinar) {
      return rechazo('SOLO_DELIVERY', 'Esta tienda coordina el envío aparte: el cupón de envío gratis no aplica');
    }
    if (ctx.tipoEntrega === 'RECOJO') {
      return rechazo('SOLO_DELIVERY', 'El cupón de envío gratis solo aplica a pedidos con delivery');
    }
    return {
      valido: true,
      codigo: cupon.codigo,
      tipo: cupon.tipo,
      descuento: 0,
      subtotalElegible,
      envioGratis: true,
    };
  }

  return {
    valido: true,
    codigo: cupon.codigo,
    tipo: cupon.tipo,
    descuento: calcularDescuento(cupon, subtotalElegible),
    subtotalElegible,
    envioGratis: false,
  };
}

/**
 * Totales del pedido con el cupón: el descuento baja los productos, el envío
 * gratis pone el envío en 0 y el total nunca es negativo.
 */
export function totalesConCupon(
  subtotal: number,
  costoEnvio: number,
  cupon: Pick<ResultadoCupon, 'descuento' | 'envioGratis'> | null,
): { descuentoCupon: number; costoEnvio: number; baseProductos: number; total: number } {
  const descuentoCupon = cupon ? redondear2(Math.min(Math.max(cupon.descuento, 0), Math.max(subtotal, 0))) : 0;
  const envio = cupon?.envioGratis ? 0 : costoEnvio;
  const baseProductos = Math.max(subtotal - descuentoCupon, 0);
  return { descuentoCupon, costoEnvio: envio, baseProductos, total: baseProductos + envio };
}

// ==================== COMBINACIÓN DE CUPONES ====================

/** Hasta dos cupones por pedido (p. ej. uno de descuento + uno de envío gratis). */
export const MAX_CUPONES_POR_PEDIDO = 2;

type ReglasCombinacion = Pick<
  CuponParaEvaluar,
  'codigo' | 'tipo' | 'combinaConCupones' | 'combinaConEnvioGratis'
>;

/** ¿`a` acepta ir junto a `b`? Depende de qué es `b`. */
function acepta(a: ReglasCombinacion, b: ReglasCombinacion): boolean {
  if (b.tipo === 'ENVIO_GRATIS' && a.tipo !== 'ENVIO_GRATIS') return a.combinaConEnvioGratis !== false;
  return a.combinaConCupones === true;
}

/**
 * ¿Pueden ir juntos en el mismo pedido? Los dos tienen que aceptarse:
 *  - un cupón de descuento acepta uno de envío gratis si `combinaConEnvioGratis`
 *    (por defecto sí) y otro de descuento solo si `combinaConCupones`;
 *  - un cupón de envío gratis acepta uno de descuento si `combinaConCupones`;
 *  - dos de envío gratis nunca (no suman nada) ni el mismo código dos veces.
 * Devuelve el motivo para el comprador o null si van juntos.
 */
export function motivoNoCombinables(a: ReglasCombinacion, b: ReglasCombinacion): string | null {
  if (a.codigo === b.codigo) return 'Ya aplicaste este cupón';
  if (a.tipo === 'ENVIO_GRATIS' && b.tipo === 'ENVIO_GRATIS') return 'Ya tienes un cupón de envío gratis';
  if (!acepta(a, b) || !acepta(b, a)) return `El cupón ${b.codigo} no se puede combinar con ${a.codigo}`;
  return null;
}

const ORDEN_TIPO: Record<TipoCupon, number> = { PORCENTAJE: 0, MONTO_FIJO: 1, ENVIO_GRATIS: 2 };

/**
 * Orden determinista en que se aplican: porcentaje, monto fijo, envío gratis
 * y, a igual tipo, por código. No depende del orden en que se escribieron.
 */
export function ordenarCupones<T extends Pick<CuponParaEvaluar, 'tipo' | 'codigo'>>(cupones: T[]): T[] {
  return [...cupones].sort(
    (a, b) => ORDEN_TIPO[a.tipo] - ORDEN_TIPO[b.tipo] || (a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0),
  );
}

/**
 * Reparte los descuentos de varios cupones sobre lo que queda de productos:
 * cada uno se calcula sobre la misma base (no se encadenan) y, en el orden de
 * `ordenarCupones`, se recorta a lo que todavía vale el pedido. El total
 * nunca queda negativo.
 */
export function descuentosEnOrden(base: number, descuentos: number[]): number[] {
  let queda = Math.max(0, redondear2(base));
  return descuentos.map((d) => {
    const monto = redondear2(Math.min(Math.max(0, d), queda));
    queda = redondear2(queda - monto);
    return monto;
  });
}

// ==================== LOTES DE CÓDIGOS ÚNICOS ====================

/** Sin 0/O ni 1/I: el cliente los copia de una tarjeta o de una foto. */
export const ALFABETO_LOTE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const LOTE_MAX_CODIGOS = 10000;
export const LOTE_LONGITUD_MIN = 6;
export const LOTE_LONGITUD_MAX = 16;
export const FORMATO_PREFIJO_LOTE = /^[A-Z0-9]{0,10}$/;

/**
 * ¿Alcanza el espacio de códigos? Se pide 1000 veces más combinaciones que
 * códigos: las colisiones (con otros cupones o entre sí) quedan en casi cero
 * y nadie adivina un código probando al azar.
 */
export function validarLote(opts: { cantidad: number; longitud: number; prefijo?: string | null }): string | null {
  const { cantidad, longitud } = opts;
  const prefijo = normalizarCodigoCupon(opts.prefijo ?? '');
  if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > LOTE_MAX_CODIGOS) {
    return `La cantidad debe estar entre 1 y ${LOTE_MAX_CODIGOS}`;
  }
  if (!Number.isInteger(longitud) || longitud < LOTE_LONGITUD_MIN || longitud > LOTE_LONGITUD_MAX) {
    return `La longitud debe estar entre ${LOTE_LONGITUD_MIN} y ${LOTE_LONGITUD_MAX}`;
  }
  if (!FORMATO_PREFIJO_LOTE.test(prefijo)) return 'El prefijo puede tener hasta 10 letras o números';
  const total = (prefijo ? prefijo.length + 1 : 0) + longitud;
  if (total > 30) return 'El código (prefijo + longitud) no puede pasar de 30 caracteres';
  if (Math.pow(ALFABETO_LOTE.length, longitud) < cantidad * 1000) {
    return 'Aumenta la longitud: hay muy pocas combinaciones para tantos códigos';
  }
  return null;
}

/**
 * Un código del lote: `PREFIJO-XXXXXXXX`. `aleatorio(n)` devuelve un entero
 * en [0, n) —en producción `crypto.randomInt`—; se inyecta para los tests.
 */
export function generarCodigoLote(prefijo: string | null | undefined, longitud: number, aleatorio: (n: number) => number): string {
  let cuerpo = '';
  for (let i = 0; i < longitud; i++) cuerpo += ALFABETO_LOTE[aleatorio(ALFABETO_LOTE.length)];
  const p = normalizarCodigoCupon(prefijo ?? '');
  return p ? `${p}-${cuerpo}` : cuerpo;
}

/** Campo de CSV seguro: comillas dobladas y sin fórmulas (=, +, -, @) para Excel. */
export function campoCsv(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
