/**
 * Compras recurrentes de la tienda ("Suscríbete y ahorra"): reglas puras.
 *
 * Un comprador con cuenta (tienda/retencion) se suscribe a un producto que el
 * negocio ofrece en compra recurrente: cada semana, 2 semanas, 4 semanas o
 * mes el cron genera un pedido PENDIENTE con su medio de pago preferido (no
 * hay cobro automático con tarjeta) y el precio vigente menos el descuento.
 *
 * Las fechas son días de Lima en texto `AAAA-MM-DD`: así sumar semanas o
 * meses no depende del huso del servidor. En la base van como `@db.Date`.
 */

export const FRECUENCIAS = ['CADA_SEMANA', 'CADA_2_SEMANAS', 'CADA_4_SEMANAS', 'CADA_MES'] as const;
export type Frecuencia = (typeof FRECUENCIAS)[number];

export const esFrecuencia = (v: unknown): v is Frecuencia => FRECUENCIAS.includes(v as Frecuencia);

export const NOMBRE_FRECUENCIA: Record<Frecuencia, string> = {
  CADA_SEMANA: 'cada semana',
  CADA_2_SEMANAS: 'cada 2 semanas',
  CADA_4_SEMANAS: 'cada 4 semanas',
  CADA_MES: 'cada mes',
};

/** Pedidos por mes de cada frecuencia (para el ingreso mensual estimado). */
export const PEDIDOS_POR_MES: Record<Frecuencia, number> = {
  CADA_SEMANA: 52 / 12,
  CADA_2_SEMANAS: 26 / 12,
  CADA_4_SEMANAS: 13 / 12,
  CADA_MES: 1,
};

/** Tope del descuento por suscribirse (%). */
export const DESCUENTO_MAXIMO = 50;
/** Unidades por pedido recurrente. */
export const CANTIDAD_MAXIMA = 99;
/** Suscripciones activas o pausadas por comprador en una tienda. */
export const MAX_SUSCRIPCIONES_POR_CLIENTE = 20;
/** La primera entrega se puede programar hasta 60 días adelante. */
export const DIAS_MAXIMOS_PRIMERA_ENTREGA = 60;
/** Intentos de un ciclo sin stock (uno por día) antes de saltarlo. */
export const MAX_INTENTOS_CICLO = 3;

/**
 * Medios con los que sale el pedido recurrente: los que se pagan después de
 * crear el pedido. Tarjeta y Mercado Pago no, porque no hay cobro
 * recurrente tokenizado: el pedido no tendría con qué cobrarse.
 */
export const MEDIOS_RECURRENTES = ['YAPE', 'PLIN', 'EFECTIVO', 'TRANSFERENCIA'] as const;
export type MedioRecurrente = (typeof MEDIOS_RECURRENTES)[number];
export const esMedioRecurrente = (v: unknown): v is MedioRecurrente => MEDIOS_RECURRENTES.includes(v as MedioRecurrente);

export const NOMBRE_MEDIO: Record<MedioRecurrente, string> = {
  YAPE: 'Yape',
  PLIN: 'Plin',
  EFECTIVO: 'efectivo',
  TRANSFERENCIA: 'transferencia',
};

/** Cuáles ofrece la tienda según su configuración de pagos (lo mismo que mira el checkout). */
export function mediosDeTienda(c: {
  aceptaEfectivo?: boolean | null;
  yapeNumero?: string | null;
  yapeQrUrl?: string | null;
  plinNumero?: string | null;
  plinQrUrl?: string | null;
  cuentasBancarias?: number;
}): MedioRecurrente[] {
  const medios: MedioRecurrente[] = [];
  if (c.yapeNumero || c.yapeQrUrl) medios.push('YAPE');
  if (c.plinNumero || c.plinQrUrl) medios.push('PLIN');
  if (c.aceptaEfectivo) medios.push('EFECTIVO');
  if ((c.cuentasBancarias ?? 0) > 0) medios.push('TRANSFERENCIA');
  return medios;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Descuento por suscribirse (0–50 %) redondeado a 2 decimales; nunca negativo ni mayor que la base. */
export function descuentoRecurrenteDe(base: number, pct: unknown): number {
  const p = Math.min(Math.max(Number(pct) || 0, 0), DESCUENTO_MAXIMO);
  const b = Math.max(Number(base) || 0, 0);
  return Math.min(r2((b * p) / 100), b);
}

/** Normaliza el porcentaje que guarda el negocio (0–50, 2 decimales). */
export function normalizarDescuento(pct: unknown): number {
  const n = Number(pct);
  if (!Number.isFinite(n) || n < 0) return 0;
  return r2(Math.min(n, DESCUENTO_MAXIMO));
}

// ── Fechas de Lima ──────────────────────────────────────────────────────────

const FECHA_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Hoy en Lima como `AAAA-MM-DD`. */
export const hoyLima = (ahora = new Date()): string => ahora.toLocaleDateString('en-CA', { timeZone: 'America/Lima' });

export function esFechaValida(s: unknown): s is string {
  const m = FECHA_RE.exec(String(s ?? ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** `AAAA-MM-DD` → Date a medianoche UTC (lo que Prisma guarda en `@db.Date`). */
export const fechaADate = (s: string): Date => new Date(`${s}T00:00:00.000Z`);
/** Date de `@db.Date` → `AAAA-MM-DD`. */
export const dateAFecha = (d: Date): string => d.toISOString().slice(0, 10);

export function sumarDias(fecha: string, dias: number): string {
  const d = fechaADate(fecha);
  d.setUTCDate(d.getUTCDate() + dias);
  return dateAFecha(d);
}

const diasDelMes = (anio: number, mes0: number) => new Date(Date.UTC(anio, mes0 + 1, 0)).getUTCDate();

/** Un mes después, en el día ancla (31 → 30 o 28/29 si el mes no lo tiene). */
export function sumarMes(fecha: string, diaAncla: number): string {
  const [a, m] = fecha.split('-').map(Number);
  const anio = m === 12 ? a + 1 : a;
  const mes0 = m === 12 ? 0 : m; // m es 1-based: el siguiente mes en base 0 es m
  const dia = Math.min(Math.max(1, diaAncla), diasDelMes(anio, mes0));
  return `${anio}-${String(mes0 + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

/** La fecha del siguiente ciclo. */
export function siguienteFecha(fecha: string, frecuencia: Frecuencia, diaAncla: number): string {
  switch (frecuencia) {
    case 'CADA_SEMANA':
      return sumarDias(fecha, 7);
    case 'CADA_2_SEMANAS':
      return sumarDias(fecha, 14);
    case 'CADA_4_SEMANAS':
      return sumarDias(fecha, 28);
    case 'CADA_MES':
      return sumarMes(fecha, diaAncla);
  }
}

/**
 * La próxima fecha DESPUÉS de hoy: si el servidor estuvo caído varios días
 * (o el ciclo se generó tarde), no se acumulan pedidos atrasados.
 */
export function proximaDespuesDe(fecha: string, frecuencia: Frecuencia, diaAncla: number, hoy: string): string {
  let f = siguienteFecha(fecha, frecuencia, diaAncla);
  for (let i = 0; f <= hoy && i < 400; i++) f = siguienteFecha(f, frecuencia, diaAncla);
  return f;
}

/** Al reanudar una pausada con la fecha ya pasada: la próxima es hoy. */
export const fechaAlReanudar = (proxima: string, hoy: string): string => (proxima < hoy ? hoy : proxima);

/** Ingreso mensual estimado de una suscripción activa. */
export function ingresoMensual(precio: number, cantidad: number, descuentoPct: unknown, frecuencia: Frecuencia): number {
  const bruto = Math.max(0, Number(precio) || 0) * Math.max(0, Number(cantidad) || 0);
  return (bruto - descuentoRecurrenteDe(bruto, descuentoPct)) * PEDIDOS_POR_MES[frecuencia];
}

/**
 * ¿El error al crear el pedido es por stock? Se reintenta al día siguiente.
 * Los demás (producto que ya no se vende, mínimo de compra…) también se
 * reintentan, pero al agotarse los intentos pausan la suscripción.
 */
export function esErrorDeStock(mensaje: string): boolean {
  return /stock|agotad|no hay suficiente|solo quedan|quedan \d/i.test(mensaje);
}

// ── Textos ──────────────────────────────────────────────────────────────────

/** "12 de diciembre" (fecha de Lima). */
export function fechaLarga(fecha: string): string {
  return fechaADate(fecha).toLocaleDateString('es-PE', { day: 'numeric', month: 'long', timeZone: 'UTC' });
}

const primerNombre = (n?: string | null) => String(n ?? '').trim().split(/\s+/)[0] || '';
const soles = (n: number) => `S/ ${n.toFixed(2)}`;

export function textoPedidoGenerado(p: {
  nombre?: string | null;
  producto: string;
  cantidad: number;
  tienda: string;
  codigo: string;
  total: number;
  ahorro: number;
  medio: string;
  proxima: string;
  urlSeguimiento: string;
  urlCuenta: string;
}): string {
  const nombre = primerNombre(p.nombre);
  const medio = NOMBRE_MEDIO[p.medio as MedioRecurrente] ?? String(p.medio).toLowerCase();
  return [
    `¡Hola${nombre ? ` ${nombre}` : ''}! Ya generamos tu compra recurrente en ${p.tienda}: ${p.producto}${p.cantidad > 1 ? ` ×${p.cantidad}` : ''}.`,
    `Pedido ${p.codigo} por ${soles(p.total)}${p.ahorro > 0 ? ` (ahorras ${soles(p.ahorro)})` : ''}. Pago: ${medio}.`,
    `Síguelo aquí: ${p.urlSeguimiento}`,
    `Próxima entrega: ${fechaLarga(p.proxima)}. Puedes pausarla, saltarla o cambiarla en Mi cuenta: ${p.urlCuenta}`,
  ].join('\n');
}

export function textoSinStock(p: { nombre?: string | null; producto: string; tienda: string; omitido: boolean; proxima?: string | null; urlCuenta: string }): string {
  const nombre = primerNombre(p.nombre);
  return [
    `¡Hola${nombre ? ` ${nombre}` : ''}! Hoy tocaba tu compra recurrente de ${p.producto} en ${p.tienda}, pero no nos queda stock.`,
    p.omitido
      ? `Esta vez no pudimos enviarla${p.proxima ? `: la siguiente es el ${fechaLarga(p.proxima)}` : ''}.`
      : 'Lo intentaremos de nuevo mañana y te avisamos.',
    `Tu suscripción: ${p.urlCuenta}`,
  ].join('\n');
}
