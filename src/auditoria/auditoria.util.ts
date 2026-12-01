/**
 * Piezas puras de la auditoría: qué cambió entre dos fotos de un registro y
 * qué no se guarda nunca en claro.
 */

/** Campos que se anotan como "cambió", pero sin guardar el valor. */
const SECRETOS =
  /pass(word)?|contrasena|clave|secret|token|apikey|api_key|credencial/i;

export const OCULTO = '••••••';

export function esSecreto(campo: string): boolean {
  return SECRETOS.test(campo);
}

/** Decimal de Prisma, fechas y demás: a algo que se pueda comparar y guardar. */
export function normalizar(valor: unknown): unknown {
  if (valor === undefined) return null;
  if (valor === null) return null;
  if (valor instanceof Date) return valor.toISOString();
  if (typeof valor === 'bigint') return valor.toString();
  if (Array.isArray(valor)) return valor.map(normalizar);
  if (typeof valor === 'object') {
    const v = valor as { toNumber?: () => number; toFixed?: unknown };
    // Prisma.Decimal: se compara como número, no como objeto. Se reconoce por
    // forma y no por nombre de clase, que en el cliente generado viene minificado.
    if (typeof v.toNumber === 'function' && typeof v.toFixed === 'function') {
      return v.toNumber();
    }
    const salida: Record<string, unknown> = {};
    for (const k of Object.keys(valor as object).sort()) {
      salida[k] = normalizar((valor as Record<string, unknown>)[k]);
    }
    return salida;
  }
  return valor;
}

function iguales(a: unknown, b: unknown): boolean {
  return JSON.stringify(normalizar(a)) === JSON.stringify(normalizar(b));
}

export type Diferencia = {
  antes: Record<string, unknown>;
  despues: Record<string, unknown>;
  campos: string[];
};

/**
 * Solo los campos que cambiaron. Si `campos` viene, se mira nada más esa lista;
 * si no, la unión de las llaves de las dos fotos. Los secretos entran en la
 * lista de cambios con el valor tapado.
 */
export function diferencias(
  antes: Record<string, unknown> | null | undefined,
  despues: Record<string, unknown> | null | undefined,
  campos?: readonly string[],
): Diferencia {
  const a = antes ?? {};
  const d = despues ?? {};
  const llaves = campos ?? [...new Set([...Object.keys(a), ...Object.keys(d)])];
  const salida: Diferencia = { antes: {}, despues: {}, campos: [] };
  for (const k of llaves) {
    if (iguales(a[k], d[k])) continue;
    salida.campos.push(k);
    if (esSecreto(k)) {
      salida.antes[k] = a[k] == null || a[k] === '' ? null : OCULTO;
      salida.despues[k] = d[k] == null || d[k] === '' ? null : OCULTO;
    } else {
      salida.antes[k] = normalizar(a[k]);
      salida.despues[k] = normalizar(d[k]);
    }
  }
  return salida;
}

/** Una foto para guardar: normalizada y con los secretos tapados. */
export function foto(
  registro: Record<string, unknown> | null | undefined,
  campos?: readonly string[],
): Record<string, unknown> | null {
  if (!registro) return null;
  const salida: Record<string, unknown> = {};
  for (const k of campos ?? Object.keys(registro)) {
    const v = registro[k];
    if (v === undefined) continue;
    salida[k] = esSecreto(k)
      ? v == null || v === ''
        ? null
        : OCULTO
      : normalizar(v);
  }
  return salida;
}
