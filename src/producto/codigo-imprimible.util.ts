/**
 * Con qué código de barras se imprime la etiqueta de un producto.
 *
 * El EAN-13 solo sirve para códigos de 13 dígitos con verificador. Muchos
 * negocios ya etiquetaron su mercadería con su propio código ("1124",
 * "EL0622", 14 dígitos…) y la pantalla de etiquetas los daba por "sin código".
 * Esos se imprimen como Code 128, que acepta cualquier largo y lo lee cualquier
 * escáner: la etiqueta lleva el código que el producto ya tiene.
 */
import { esEan13Valido } from './ean13.util';

export type SimbologiaCodigo = 'EAN13' | 'CODE128';

/** Largo máximo que entra en una etiqueta y sigue leyéndose. */
export const MAX_LARGO_CODE128 = 24;

/** `true` si se puede imprimir como Code 128: hasta 24 caracteres ASCII imprimibles. */
export function esCode128Imprimible(codigo: string | null | undefined): boolean {
  const raw = String(codigo ?? '').trim();
  return (
    raw.length > 0 &&
    raw.length <= MAX_LARGO_CODE128 &&
    /^[\x20-\x7e]+$/.test(raw)
  );
}

/** `null` solo cuando no hay código o trae algo que un escáner no leería. */
export function simbologiaDeCodigo(
  codigo: string | null | undefined,
): SimbologiaCodigo | null {
  const raw = String(codigo ?? '').trim();
  if (!raw) return null;
  if (esEan13Valido(raw)) return 'EAN13';
  return esCode128Imprimible(raw) ? 'CODE128' : null;
}
