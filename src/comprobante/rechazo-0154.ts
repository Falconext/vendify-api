/**
 * QPSE rechaza a veces con 0154 ("el RUC del archivo no corresponde al RUC del
 * usuario o el proveedor no está autorizado") comprobantes de negocios que
 * emiten bien todo el día: el mismo documento, reenviado, sale aceptado. Entre
 * el 6 y el 8-12 la cajera tuvo que darle "Emitir" hasta 13 veces seguidas.
 *
 * Solo se reintenta solo cuando el negocio ya tiene comprobantes aceptados: a
 * uno que nunca emitió (proveedor no autorizado en SUNAT de verdad) reintentar
 * no lo arregla.
 */
export const ESPERA_REINTENTO_0154_MS = 2_000;

export function esRechazo0154(err: unknown): boolean {
  const e = err as { name?: string; message?: string } | null | undefined;
  if (!e || e.name === 'SunatPayloadException') return false;
  return /\b0154\b/.test(String(e.message ?? ''));
}

/** Lo que ve la cajera: la venta quedó hecha y no tiene que volver a emitir. */
export function mensajeBoletaGuardada(
  serie: string | null | undefined,
  correlativo: number | string | null | undefined,
): string {
  const numero = serie && correlativo != null ? ` ${serie}-${correlativo}` : '';
  return `La boleta${numero} quedó guardada y se enviará sola a SUNAT. No la emitas de nuevo.`;
}
