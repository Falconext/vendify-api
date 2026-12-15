import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Token del enlace público del PDF (`/comprobante/:id/pdf-publico?token=…`).
 *
 * Formato viejo: HMAC del id, 64 hex, sin vencimiento. Esos enlaces ya se
 * mandaron por WhatsApp y correo a clientes finales, y un comprobante se abre
 * meses después (el contador lo pide a fin de año): se siguen aceptando.
 *
 * Formato nuevo (`v2.<vence>.<firma>`): la firma cubre el id y el vencimiento,
 * así que no se puede alargar a mano. Vence al año de generado; al reenviar el
 * comprobante sale un enlace nuevo.
 *
 * Mientras el formato viejo valga, el vencimiento no protege un comprobante
 * cuyo enlace viejo ya circuló. `PDF_TOKEN_LEGACY_MAX_ID` (opcional) corta eso:
 * con el id del último comprobante emitido antes de este cambio, los enlaces
 * viejos solo abren comprobantes hasta ese id.
 */
export const VIGENCIA_ENLACE_PDF_MS = 365 * 24 * 60 * 60 * 1000;

const FORMATO_V2 = /^v2\.([0-9a-z]{1,12})\.([0-9a-f]{64})$/;

const firmar = (secreto: string, texto: string): string =>
  createHmac('sha256', secreto).update(texto).digest('hex');

/** Compara sin filtrar por tiempo cuántos caracteres coinciden. */
const iguales = (a: string, b: string): boolean => {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
};

/** El token viejo (sin vencimiento). Solo para validar enlaces ya enviados. */
export const tokenPdfViejo = (secreto: string, id: number): string =>
  firmar(secreto, `pdf:${id}`);

export function generarTokenPdf(
  secreto: string,
  id: number,
  ahora: Date = new Date(),
): string {
  const vence = Math.floor((ahora.getTime() + VIGENCIA_ENLACE_PDF_MS) / 1000);
  const venceTxt = vence.toString(36);
  return `v2.${venceTxt}.${firmar(secreto, `pdf:v2:${id}:${venceTxt}`)}`;
}

export function validarTokenPdf(
  secreto: string,
  id: number,
  token: unknown,
  ahora: Date = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (typeof token !== 'string' || !token) return false;
  const v2 = FORMATO_V2.exec(token);
  if (v2) {
    const [, venceTxt, firma] = v2;
    if (!iguales(firma, firmar(secreto, `pdf:v2:${id}:${venceTxt}`))) return false;
    return parseInt(venceTxt, 36) * 1000 > ahora.getTime();
  }
  const maxIdViejo = Number(env.PDF_TOKEN_LEGACY_MAX_ID);
  if (Number.isFinite(maxIdViejo) && maxIdViejo > 0 && id > maxIdViejo) return false;
  return iguales(token, tokenPdfViejo(secreto, id));
}
