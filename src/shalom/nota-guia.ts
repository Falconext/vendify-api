/**
 * Nota del historial del despacho al generar una guía. Si reemplaza a otra, se
 * guardan el N° de orden, el código y la clave anteriores: son los del paquete
 * si ya había salido, y la guía nueva los pisa.
 */
export function notaGuiaGenerada(
  previo: { nroOrden?: string | null; claveOrden?: string | null; claveEnvio?: string | null } | null | undefined,
  nuevaOrden: string,
): string {
  const antes = String(previo?.nroOrden ?? '').trim();
  if (!antes || antes === nuevaOrden) return `Guía Shalom generada: orden ${nuevaOrden}`;
  const extras = [
    previo?.claveOrden ? `código ${previo.claveOrden}` : '',
    previo?.claveEnvio ? `clave ${previo.claveEnvio}` : '',
  ].filter(Boolean);
  return `Guía Shalom regenerada: orden ${nuevaOrden}. Reemplazó a la orden ${antes}${extras.length ? ` (${extras.join(', ')})` : ''}, que sigue registrada en Shalom`;
}
