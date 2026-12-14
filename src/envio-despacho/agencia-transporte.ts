/**
 * Envío a provincia por una agencia que no es Shalom ni Olva (Cavassa Cargo,
 * Emtrafesa…, 26-11). El despacho lleva `transportista = OTRA_AGENCIA` y el
 * nombre en `agenciaTransporte`; la agencia de destino, el N° de guía y la
 * clave van en los mismos campos de siempre. No hay rastreo automático: el
 * estado se cambia a mano. Puro, para probarlo sin base.
 */

export const OTRA_AGENCIA = 'OTRA_AGENCIA';

/** "  cavassa   cargo " → "cavassa cargo"; vacío → null. */
export function normalizarAgenciaTransporte(valor: unknown): string | null {
  const t = String(valor ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return t || null;
}

const esOtraAgencia = (transportista?: string | null) =>
  String(transportista ?? '').trim().toUpperCase() === OTRA_AGENCIA;

/** Nombre del courier para el panel y los reportes. */
export function nombreDeOtraAgencia(transportista?: string | null, agenciaTransporte?: string | null): string | null {
  if (!esOtraAgencia(transportista)) return null;
  return normalizarAgenciaTransporte(agenciaTransporte) ?? 'Otra agencia';
}

/**
 * Lo que dice el aviso "ya llegó a la agencia": con otra agencia el cliente
 * tiene que saber a cuál ir ("Cavassa Cargo – Arequipa"), aunque en el destino
 * solo hayan escrito la ciudad.
 */
export function agenciaParaAviso(
  agenciaDestino: string | null | undefined,
  transportista?: string | null,
  agenciaTransporte?: string | null,
): string {
  const destino = String(agenciaDestino ?? '').trim();
  const nombre = esOtraAgencia(transportista) ? normalizarAgenciaTransporte(agenciaTransporte) : null;
  if (!nombre) return destino || 'la agencia';
  if (!destino) return nombre;
  return destino.toUpperCase().includes(nombre.toUpperCase()) ? destino : `${nombre} – ${destino}`;
}
