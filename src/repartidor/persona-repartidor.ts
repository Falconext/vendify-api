/**
 * Personas de un repartidor. Un "repartidor" como INDRIVER agrupa a varias
 * personas de confianza (Pepe, Juan); al coordinar el envío se elige cuál
 * lleva el paquete (Gerni, 04-12).
 */

export const MAX_PERSONAS = 30;
export const MAX_LARGO_PERSONA = 60;

/** Nombre limpio, o null si viene vacío. */
export function normalizarPersona(valor: unknown): string | null {
  const t = String(valor ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_LARGO_PERSONA);
  return t || null;
}

/** Lista sin vacíos ni repetidos (sin importar mayúsculas), en el orden en que se escribieron. */
export function normalizarPersonas(lista: unknown): string[] {
  if (!Array.isArray(lista)) return [];
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const v of lista) {
    const p = normalizarPersona(v);
    if (!p || vistos.has(p.toLowerCase())) continue;
    vistos.add(p.toLowerCase());
    out.push(p);
    if (out.length >= MAX_PERSONAS) break;
  }
  return out;
}

/** "INDRIVER · Pepe" para el rótulo y los exportes; sin persona, solo el repartidor. */
export function conPersona(repartidor?: string | null, persona?: string | null): string | null {
  const r = String(repartidor ?? '').trim();
  const p = normalizarPersona(persona);
  if (!r) return p;
  return p ? `${r} · ${p}` : r;
}

/**
 * Qué guardar en `repartidorPersona` al editar un despacho. La persona es de
 * ESE repartidor: si se quita el repartidor (pasó a Shalom/Olva) o se cambia
 * por otro sin elegir persona, la anterior ya no corresponde.
 */
export function personaAlEditar(p: {
  quitarRepartidor: boolean;
  persona: unknown;
  repartidorId: number | null | undefined;
  repartidorActual: number | null | undefined;
}): { repartidorPersona?: string | null } {
  if (p.quitarRepartidor || p.repartidorId === null) return { repartidorPersona: null };
  if (p.persona !== undefined) return { repartidorPersona: normalizarPersona(p.persona) };
  if (p.repartidorId !== undefined && p.repartidorId !== p.repartidorActual) return { repartidorPersona: null };
  return {};
}
