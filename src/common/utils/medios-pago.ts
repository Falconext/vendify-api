/**
 * Catálogo de medios de pago.
 *
 * Los cinco de siempre (Efectivo, Yape, Plin, Transferencia, Tarjeta) salen en
 * todas las empresas. Los adicionales (Izipay, Niubiz, Mercado Pago, BBVA QR)
 * solo aparecen en el POS si la empresa los activa en Configuración
 * (`Empresa.mediosPagoExtra`).
 *
 * El texto guardado en `medioPago` es el código en mayúsculas ("IZIPAY LINK"):
 * así se lee bien tal cual en el ticket, el PDF y los reportes.
 *
 * La caja no conoce cada pasarela: cada medio cae en uno de los cinco grupos
 * del arqueo. Lo importante es que **ninguno nuevo cuente como efectivo**:
 * antes, un medio desconocido se sumaba al cajón y descuadraba la caja.
 */

export type GrupoCaja = 'EFECTIVO' | 'YAPE' | 'PLIN' | 'TRANSFERENCIA' | 'TARJETA' | 'GIFT_CARD';

/**
 * Lo pagado con gift card de la tienda (tienda/gift-cards). No es plata que
 * entra hoy: entró cuando se vendió la tarjeta. Tiene su propio grupo para que
 * no se sume al efectivo ni a lo que se espera en el cierre de caja.
 */
export const MEDIO_GIFT_CARD = 'GIFT CARD';

export interface MedioPagoExtra {
  codigo: string;
  /** Cómo se ve en el POS. */
  etiqueta: string;
  /** Columna del arqueo de caja donde se suma. */
  grupo: GrupoCaja;
}

export const MEDIOS_PAGO_BASE = ['EFECTIVO', 'YAPE', 'PLIN', 'TRANSFERENCIA', 'TARJETA'] as const;

export const MEDIOS_PAGO_EXTRA: MedioPagoExtra[] = [
  { codigo: 'IZIPAY LINK', etiqueta: 'Izipay link', grupo: 'TARJETA' },
  { codigo: 'IZIPAY WEB', etiqueta: 'Izipay web', grupo: 'TARJETA' },
  { codigo: 'NIUBIZ POS', etiqueta: 'Niubiz POS', grupo: 'TARJETA' },
  { codigo: 'MERCADO PAGO', etiqueta: 'Mercado Pago', grupo: 'TARJETA' },
  { codigo: 'BBVA QR', etiqueta: 'BBVA QR', grupo: 'TRANSFERENCIA' },
];

export const CODIGOS_MEDIOS_EXTRA = MEDIOS_PAGO_EXTRA.map((m) => m.codigo);

/**
 * Medios que abonan directo a una cuenta bancaria: se vinculan a una cuenta y
 * cada cobro queda atribuido a ella (trazabilidad del dinero).
 */
export const MEDIOS_VINCULABLES = ['YAPE', 'PLIN', ...CODIGOS_MEDIOS_EXTRA];

const normalizar = (medio?: string | null) =>
  String(medio ?? '')
    .trim()
    .toUpperCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');

/** "izipay_link" → "IZIPAY LINK"; null si no es un medio adicional conocido. */
export function codigoMedioExtra(medio?: string | null): string | null {
  const n = normalizar(medio);
  return CODIGOS_MEDIOS_EXTRA.includes(n) ? n : null;
}

/** En qué columna del arqueo cae un medio. Desconocido o vacío = efectivo (como siempre). */
export function grupoCajaDeMedio(medio?: string | null): GrupoCaja {
  const m = normalizar(medio || 'EFECTIVO');
  if (m === 'EFECTIVO' || m === 'CASH') return 'EFECTIVO';
  if (m === 'YAPE') return 'YAPE';
  if (m === 'PLIN') return 'PLIN';
  if (m === 'TRANSFERENCIA' || m === 'TRANSFER') return 'TRANSFERENCIA';
  if (m === 'TARJETA' || m === 'CARD') return 'TARJETA';
  if (m === MEDIO_GIFT_CARD) return 'GIFT_CARD';
  const extra = MEDIOS_PAGO_EXTRA.find((x) => x.codigo === m);
  return extra ? extra.grupo : 'EFECTIVO';
}

/** Lo que llega del cliente, limpio: solo medios adicionales conocidos, sin repetir. */
export function mediosExtraValidos(valor: unknown): string[] {
  if (!Array.isArray(valor)) return [];
  const codigos = valor.map((v) => codigoMedioExtra(String(v))).filter((c): c is string => !!c);
  return Array.from(new Set(codigos));
}

/** Medios vinculables a una cuenta, limpios y sin repetir. */
export function mediosVinculablesValidos(valor: unknown): string[] {
  if (!Array.isArray(valor)) return [];
  const codigos = valor
    .map((v) => normalizar(String(v)))
    .filter((c) => MEDIOS_VINCULABLES.includes(c));
  return Array.from(new Set(codigos));
}
