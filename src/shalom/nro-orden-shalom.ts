/**
 * El N° de orden de Shalom lo da Shalom al generar la guía: 8 a 10 dígitos.
 * TIENDA MINERA (13-11) escribía "1", "2" o "123" pensando que era un número
 * interno; el sistema creía que la guía existía, ocultaba "Generar guía" y al
 * rastrear Shalom respondía en inglés "orderNumber must NOT have fewer than 8
 * characters". En producción había además "xs", "aaaaaaaaaaaa" o "3333333".
 */
const NRO_ORDEN_SHALOM = /^\d{8,10}$/;

export const esCourierShalom = (transportista?: string | null) =>
  String(transportista ?? '').trim().toUpperCase().startsWith('SHALOM');

export const nroOrdenShalomValido = (nro?: string | null) => NRO_ORDEN_SHALOM.test(String(nro ?? '').trim());

/** Vacío vale (aún no hay guía); escrito, tiene que ser un número de Shalom. */
export function errorNroOrdenShalom(transportista?: string | null, nro?: string | null): string | null {
  const t = String(nro ?? '').trim();
  if (!t || !esCourierShalom(transportista) || nroOrdenShalomValido(t)) return null;
  return `"${t}" no es un N° de orden de Shalom. Ese número lo da Shalom al generar la guía (8 a 10 dígitos): déjalo vacío y usa "Generar guía Shalom".`;
}

export const MENSAJE_SIN_GUIA_SHALOM =
  'Este despacho todavía no tiene una guía de Shalom. Genérala con "Generar guía Shalom" y luego podrás rastrearla.';
