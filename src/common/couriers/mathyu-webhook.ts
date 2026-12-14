import * as crypto from 'crypto';

/**
 * Avisos de Mathyu por webhook (`tracking.updated`), según lo que documentó
 * Mathyu el 25-11:
 *
 * - Cabecera `x-mathyu-signature: t=<unix s>,v1=<hex>` con
 *   v1 = HMAC-SHA256(secreto "whsec_…" tal cual, "<t>.<cuerpo crudo>").
 *   Se rechaza la firma con más de 5 minutos.
 * - El cuerpo trae `data.carrier` + `data.trackingNumber` (= nroOrden; la
 *   clave NO viene) y el historial completo en `data.events`, del más antiguo
 *   al más reciente.
 * - Hay reintentos: un aviso viejo puede llegar después de uno nuevo. Se
 *   compara la cantidad de eventos contra lo guardado.
 */

export const TOLERANCIA_FIRMA_S = 300;

export function firmaMathyuValida(
  rawBody: Buffer | string | undefined,
  cabecera: string | undefined,
  secreto: string | undefined,
  ahoraMs = Date.now(),
): boolean {
  if (!rawBody || !cabecera || !secreto) return false;
  const partes = Object.fromEntries(
    cabecera.split(',').map((p) => {
      const i = p.indexOf('=');
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  );
  const t = Number(partes.t);
  const v1 = String(partes.v1 ?? '');
  if (!Number.isFinite(t) || Math.abs(ahoraMs / 1000 - t) > TOLERANCIA_FIRMA_S) return false;
  const esperado = crypto
    .createHmac('sha256', secreto)
    .update(`${partes.t}.`)
    .update(rawBody)
    .digest('hex');
  return esperado.length === v1.length && crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(v1));
}

export interface EventoMathyu {
  id?: string;
  type?: string;
  createdAt?: string;
  data?: {
    carrier?: string;
    trackingNumber?: string;
    status?: string;
    delivered?: boolean;
    deliveredAt?: string | null;
    events?: { status?: string; rawStatus?: string; at: string }[];
  };
}

/** Cuántos eventos trae un snapshot guardado (para descartar avisos viejos). */
export function eventosEnSnapshot(json: any): number {
  const n = Number(json?.eventosMathyu);
  return Number.isFinite(n) ? n : 0;
}
