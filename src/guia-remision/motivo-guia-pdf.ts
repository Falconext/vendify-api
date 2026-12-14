/**
 * Texto del motivo en el PDF de la guía. Con "Otros" (13) SUNAT recibe la
 * descripción libre (las observaciones de la guía, ver sunat-guia.service), así
 * que el PDF la muestra igual: "OTROS: SERVICIO".
 */
export function motivoTrasladoPdf(
  tipoTraslado: string | null | undefined,
  observaciones: string | null | undefined,
  motivos: Record<string, string>,
): string {
  const code = String(tipoTraslado ?? '').trim();
  const base = motivos[code] || code || 'VENTA';
  if (code !== '13') return base;
  const desc = String(observaciones ?? '').trim();
  return desc ? `${base}: ${desc.toUpperCase()}` : base;
}
