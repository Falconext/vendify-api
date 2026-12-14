/**
 * Reglas puras de las gift cards de la tienda virtual.
 *
 * Una gift card es un MEDIO DE PAGO, no un descuento: el pedido conserva su
 * `total` (la boleta o nota sale por la venta completa, que es lo que SUNAT
 * espera: el vale no es la venta, la venta es cuando se entrega el producto)
 * y lo que pagan las tarjetas queda en `montoGiftCard`, dentro de
 * `montoPagado`. La tarjeta o Mercado Pago cobran solo lo que falta.
 *
 * En la nota de venta lo pagado con gift card es una línea de pago "GIFT
 * CARD" (medios-pago.ts → grupo GIFT_CARD): no se suma al efectivo ni a lo
 * que se espera en el cierre de caja, porque esa plata entró cuando se vendió
 * la tarjeta.
 */

import { finDelDiaLima } from '../cupones/cupon-tienda';

/** Sin 0/O ni 1/I/L: se dicta por teléfono y se copia de una foto sin confundirse. */
export const ALFABETO_GIFT_CARD = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** 16 caracteres de 31 símbolos ≈ 79 bits: no se adivina probando. */
export const LONGITUD_GIFT_CARD = 16;
export const MONTO_MAXIMO_GIFT_CARD = 10000;
/** Tarjetas por pedido: más que eso suele ser un error del comprador. */
export const MAX_GIFT_CARDS_POR_PEDIDO = 3;

export const MENSAJE_GIFT_CARD_NO_VALIDA = 'Esa gift card no existe en esta tienda.';

export interface GiftCardParaEvaluar {
  id: number;
  codigo: string;
  saldo: unknown;
  activo: boolean;
  fechaVence?: Date | null;
  /** Comprada en la tienda y sin pago confirmado. */
  pendientePago?: boolean;
}

export interface AplicacionGiftCard {
  giftCardId: number;
  /** Solo los últimos 4: el pedido lo ve el repartidor, el vendedor, el correo. */
  codigo: string;
  monto: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** "abcd-efgh ijkl" → "ABCDEFGHIJKL". */
export function normalizarCodigoGiftCard(codigo: unknown): string {
  return String(codigo ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/** "ABCDEFGHJKMNPQRS" → "ABCD-EFGH-JKMN-PQRS" (como se muestra y se envía). */
export function formatearCodigoGiftCard(codigo: string): string {
  return normalizarCodigoGiftCard(codigo).replace(/(.{4})(?=.)/g, '$1-');
}

/** "•••• PQRS": lo que se ve fuera del panel de gift cards. */
export function mascaraGiftCard(codigo: string): string {
  return `•••• ${normalizarCodigoGiftCard(codigo).slice(-4)}`;
}

/** `aleatorio(n)` → entero en [0, n): en producción, crypto.randomInt. */
export function generarCodigoGiftCard(aleatorio: (n: number) => number): string {
  let s = '';
  for (let i = 0; i < LONGITUD_GIFT_CARD; i++) {
    s += ALFABETO_GIFT_CARD[aleatorio(ALFABETO_GIFT_CARD.length)];
  }
  return s;
}

/** Código escrito a mano por el negocio (p. ej. impreso en una tarjeta física). */
export function motivoCodigoManual(codigo: string): string | null {
  if (codigo.length < 8) return 'El código debe tener al menos 8 letras o números.';
  if (codigo.length > 24) return 'El código puede tener hasta 24 letras o números.';
  return null;
}

/** Vencimiento "YYYY-MM-DD" (Lima) → fin de ese día. */
export function fechaVenceGiftCard(fecha?: string | null): Date | null {
  return fecha ? finDelDiaLima(fecha) : null;
}

/** Por qué no se puede usar ahora; null si se puede. */
export function motivoNoUsable(card: GiftCardParaEvaluar | null, ahora: Date): string | null {
  if (!card) return MENSAJE_GIFT_CARD_NO_VALIDA;
  if (!card.activo) return 'Esta gift card está desactivada.';
  if (card.pendientePago) return 'Esta gift card aún no está activa: falta confirmar su pago.';
  if (card.fechaVence && card.fechaVence.getTime() < ahora.getTime()) return 'Esta gift card ya venció.';
  if (!(Number(card.saldo) > 0)) return 'Esta gift card ya no tiene saldo.';
  return null;
}

/**
 * Cuánto paga cada tarjeta, en el orden en que se pusieron, hasta cubrir
 * `montoACubrir`. Una tarjeta que ya no hace falta no se toca (queda fuera).
 */
export function repartirGiftCards(cards: GiftCardParaEvaluar[], montoACubrir: number): AplicacionGiftCard[] {
  let falta = r2(Math.max(0, montoACubrir));
  const out: AplicacionGiftCard[] = [];
  for (const c of cards) {
    if (falta <= 0) break;
    const monto = r2(Math.min(Number(c.saldo) || 0, falta));
    if (monto <= 0) continue;
    out.push({ giftCardId: c.id, codigo: normalizarCodigoGiftCard(c.codigo).slice(-4), monto });
    falta = r2(falta - monto);
  }
  return out;
}

export const sumaGiftCards = (a: Pick<AplicacionGiftCard, 'monto'>[]): number =>
  r2(a.reduce((s, x) => s + x.monto, 0));

/** Códigos del pedido: normalizados, sin repetir y con tope. */
export function codigosGiftCardDelPedido(codigos: unknown): string[] {
  if (!Array.isArray(codigos)) return [];
  const limpios = codigos.map(normalizarCodigoGiftCard).filter(Boolean);
  return Array.from(new Set(limpios));
}

/** Lo que el pedido guardó en `giftCardsAplicadas`, leído con cuidado. */
export function giftCardsDelPedido(json: unknown): AplicacionGiftCard[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((x: any) =>
    Number.isInteger(x?.giftCardId) && Number(x?.monto) > 0
      ? [{ giftCardId: x.giftCardId, codigo: String(x.codigo ?? ''), monto: r2(Number(x.monto)) }]
      : [],
  );
}

/** Texto para enviar la gift card por WhatsApp o correo. */
export function textoParaEnviar(opts: {
  tienda: string;
  codigo: string;
  saldo: number;
  fechaVence?: Date | null;
  destinatario?: string | null;
  mensaje?: string | null;
  urlTienda?: string | null;
}): string {
  const vence = opts.fechaVence
    ? opts.fechaVence.toLocaleDateString('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: '2-digit', year: 'numeric' })
    : null;
  return [
    opts.destinatario ? `¡Hola ${opts.destinatario}!` : '¡Hola!',
    `Tienes una gift card de S/ ${opts.saldo.toFixed(2)} para comprar en ${opts.tienda}.`,
    opts.mensaje?.trim() ? `"${opts.mensaje.trim()}"` : '',
    `Código: ${formatearCodigoGiftCard(opts.codigo)}`,
    vence ? `Válida hasta el ${vence}.` : '',
    opts.urlTienda ? `Úsala al pagar en ${opts.urlTienda}` : 'Úsala al pagar en nuestra tienda online.',
  ]
    .filter(Boolean)
    .join('\n');
}

export interface ConfigVentaGiftCards {
  activo: boolean;
  montos: number[];
  montoLibre: boolean;
  montoMin: number;
  montoMax: number;
}

export const CONFIG_VENTA_POR_DEFECTO: Readonly<ConfigVentaGiftCards> = Object.freeze({
  activo: false,
  montos: [50, 100, 200],
  montoLibre: true,
  montoMin: 20,
  montoMax: 1000,
});

export function configVentaDe(fila: Partial<ConfigVentaGiftCards> | null | undefined): ConfigVentaGiftCards {
  if (!fila) return { ...CONFIG_VENTA_POR_DEFECTO, montos: [...CONFIG_VENTA_POR_DEFECTO.montos] };
  const montos = [...new Set((fila.montos ?? []).map((m) => Math.trunc(Number(m))).filter((m) => m >= 1 && m <= MONTO_MAXIMO_GIFT_CARD))].sort((a, b) => a - b);
  const montoMin = Math.max(1, Math.trunc(Number(fila.montoMin ?? 20)) || 1);
  return {
    activo: fila.activo === true,
    montos,
    montoLibre: fila.montoLibre !== false,
    montoMin,
    montoMax: Math.min(MONTO_MAXIMO_GIFT_CARD, Math.max(montoMin, Math.trunc(Number(fila.montoMax ?? 1000)) || montoMin)),
  };
}

/** ¿Se puede comprar ese monto en la tienda? Devuelve el motivo si no. */
export function motivoMontoVenta(c: ConfigVentaGiftCards, monto: number): string | null {
  if (!(monto > 0)) return 'Elige un monto.';
  if (c.montos.includes(monto)) return null;
  if (!c.montoLibre) return 'Elige uno de los montos de la tienda.';
  if (!Number.isInteger(monto)) return 'El monto debe ser en soles enteros.';
  if (monto < c.montoMin || monto > c.montoMax) return `El monto va de S/ ${c.montoMin} a S/ ${c.montoMax}.`;
  return null;
}
