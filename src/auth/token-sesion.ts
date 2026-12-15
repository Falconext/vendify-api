import { randomUUID } from 'crypto';

/**
 * Claims de sesión que llevan los JWT del ERP.
 *
 * - `typ`: 'access' o 'refresh'. El refresh se firma con el mismo secreto, así
 *   que sin esta marca servía como Bearer durante 7 o 30 días.
 * - `sv`: versión de sesión del usuario (`Usuario.sesionVersion`) al emitir.
 * - `sid`: identificador de la sesión, igual en el access y en su refresh, para
 *   saber cuál conservar cuando el usuario cambia su propia contraseña.
 *
 * Los tokens emitidos antes de este cambio no traen ninguno de los tres y
 * siguen valiendo: sin `typ` se distingue por `rol` (el access siempre lo
 * llevó; el refresh y el `state` de Mercado Pago, nunca) y sin `sv` se toma 0.
 */
export type TipoToken = 'access' | 'refresh';

export function claimsSesion(
  usuario: { sesionVersion?: number | null },
  sid?: string | null,
): { sv: number; sid: string } {
  return { sv: usuario?.sesionVersion ?? 0, sid: sid || randomUUID() };
}

/** ¿Este payload sirve como token de acceso (Bearer)? */
export function esTokenDeAcceso(payload: any): boolean {
  if (!payload || typeof payload !== 'object') return false;
  if (payload.typ !== undefined) return payload.typ === 'access';
  // Token anterior al campo `typ`: solo el access llevaba `rol`.
  return payload.rol !== undefined && payload.rol !== null;
}

/** Versión de sesión con la que se emitió el token (los viejos: 0). */
export function versionDeToken(payload: any): number {
  const sv = Number(payload?.sv);
  return Number.isInteger(sv) && sv >= 0 ? sv : 0;
}

/** Lee el payload de un JWT sin verificar la firma (solo para datos no sensibles). */
export function leerPayloadSinVerificar(token: string): any {
  try {
    const cuerpo = String(token ?? '').split('.')[1];
    if (!cuerpo) return null;
    return JSON.parse(Buffer.from(cuerpo, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/** Largo mínimo de una contraseña NUEVA (cambio y reseteo). Las ya guardadas no se tocan. */
export const LARGO_MINIMO_CLAVE = 8;
export const MENSAJE_CLAVE_CORTA = `La contraseña debe tener al menos ${LARGO_MINIMO_CLAVE} caracteres`;
