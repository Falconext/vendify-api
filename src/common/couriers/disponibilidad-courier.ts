import { ServiceUnavailableException } from '@nestjs/common';

/**
 * Shalom y Olva llegan por intermediarios no oficiales (api.shalom-api.lat,
 * api.olva-api.lat). Cuando se caen —el 19-11 respondían 522 de Cloudflare tras
 * ~20 s, los dos a la vez— nada de Krezka debe quedarse colgado ni confundir:
 * se corta a los 15 s, se avisa claro que el problema es del courier, la guía
 * queda pendiente y se reintenta sola (ver guia-pendiente.ts).
 */
export type Courier = 'SHALOM' | 'OLVA';

export const NOMBRE_COURIER: Record<Courier, string> = { SHALOM: 'Shalom', OLVA: 'Olva' };

/** Tope por llamada al intermediario. */
export const TIMEOUT_COURIER_MS = 15_000;

/** HTTP que significan "el courier no está", no "datos mal": se reintenta luego. */
export function esEstadoDeCaida(status: unknown): boolean {
  const s = Number(status);
  return s === 429 || s === 408 || (s >= 500 && s <= 599);
}

/** Error de red/timeout (fetch no llegó a tener respuesta). */
export function esErrorDeRed(err: any): boolean {
  const n = String(err?.name ?? '');
  const c = String(err?.cause?.code ?? err?.code ?? '');
  return (
    n === 'AbortError' || n === 'TimeoutError' ||
    (n === 'TypeError' && /fetch/i.test(String(err?.message))) ||
    /ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|UND_ERR/.test(c)
  );
}

/** ¿El fallo es porque el courier no responde (y no porque rechazó los datos)? */
export function esCaidaDelCourier(err: any, campoStatus: string): boolean {
  if (err?.courierCaido === true) return true;
  const status = err?.[campoStatus];
  if (status != null) return esEstadoDeCaida(status);
  return esErrorDeRed(err);
}

export function mensajeCaida(courier: Courier, desde?: Date | null): string {
  const n = NOMBRE_COURIER[courier];
  const hora = desde
    ? ` desde las ${desde.toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Lima' })}`
    : '';
  return `${n} no está respondiendo${hora} (es un problema de su sistema). Tu venta y tu despacho están guardados.`;
}

/** 503 con marca para que el panel lo distinga de un rechazo de datos. */
export function excepcionCaida(courier: Courier, extra = '', desde?: Date | null) {
  return new ServiceUnavailableException({
    message: `${mensajeCaida(courier, desde)}${extra ? ' ' + extra : ''}`,
    codigo: 'COURIER_CAIDO',
    courier,
  });
}

/**
 * Salud del intermediario, en memoria por proceso: 3 fallos de caída seguidos
 * = caído (con la hora del primero); un éxito lo levanta.
 */
export class SaludCourier {
  private fallosSeguidos = 0;
  private primerFallo: Date | null = null;
  private ultimoFallo = 0;
  constructor(private readonly umbral = 3, private readonly pausaMs = 60_000) {}
  exito() {
    this.fallosSeguidos = 0;
    this.primerFallo = null;
  }
  /** `grave`: 15 s sin respuesta ya basta para darlo por caído. */
  fallo(ahora = new Date(), grave = false) {
    if (this.fallosSeguidos === 0) this.primerFallo = ahora;
    this.ultimoFallo = ahora.getTime();
    this.fallosSeguidos = grave ? Math.max(this.fallosSeguidos + 1, this.umbral) : this.fallosSeguidos + 1;
  }
  /**
   * Corte rápido: caído y con un fallo en el último minuto → no se vuelve a
   * esperar 15 s en cada llamada (generar una guía hace tres). Pasado el minuto
   * se deja pasar una llamada para ver si volvió.
   */
  enPausa(ahora = Date.now()): boolean {
    return this.estado().caido && ahora - this.ultimoFallo < this.pausaMs;
  }
  estado(): { caido: boolean; desde: Date | null } {
    const caido = this.fallosSeguidos >= this.umbral;
    return { caido, desde: caido ? this.primerFallo : null };
  }
}
