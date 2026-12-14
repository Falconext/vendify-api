import { Decimal } from '@prisma/client/runtime/library';

/**
 * Peso y medidas del producto ("Datos para envío", PUNTO FERRETERO 28-11) tal
 * como se guardan: `undefined` no toca el dato, `null`, vacío o 0 lo borran y
 * un número positivo se guarda. Un valor que no es número se ignora.
 */
export function medidaEnvio(v: unknown): Decimal | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || (typeof v === 'string' && v.trim() === '')) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return n === 0 ? null : new Decimal(n);
}

/**
 * Paquetes en que viaja una unidad del producto, tal como se guarda: entero
 * de 1 en adelante. `undefined` no toca el dato; `null`, vacío o 0 lo borran
 * (vuelve a ir en la caja común). Un valor que no es entero positivo se ignora.
 */
export function paquetesEnvio(v: unknown): number | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || (typeof v === 'string' && v.trim() === '')) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 999) return undefined;
  return n === 0 ? null : n;
}

/** Encabezados del Excel de productos para los datos de envío. */
export const COLUMNAS_ENVIO = {
  pesoGramos: 'PESO (G)',
  altoCm: 'ALTO (CM)',
  anchoCm: 'ANCHO (CM)',
  largoCm: 'LARGO (CM)',
  paquetesEnvio: 'PAQUETES POR UNIDAD',
} as const;

/**
 * Celda del Excel de productos con un peso o una medida. Vacía, ilegible o en
 * 0 no cambia nada: importar una plantilla sin esas columnas no borra lo que
 * el negocio ya cargó en la ficha. Acepta coma decimal ("12,5").
 */
export function medidaDeCelda(celda: unknown): number | undefined {
  if (celda == null) return undefined;
  const n = Number(String(celda).trim().replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Los datos de envío de una fila, solo los que traen valor. */
export function medidasDeFila(
  leer: (nombres: string[]) => unknown,
): Partial<Record<keyof typeof COLUMNAS_ENVIO, number>> {
  const medidas: Partial<Record<keyof typeof COLUMNAS_ENVIO, number>> = {};
  const columnas: [keyof typeof COLUMNAS_ENVIO, string[]][] = [
    ['pesoGramos', [COLUMNAS_ENVIO.pesoGramos, 'PESO', 'PESO GRAMOS', 'PESO (GR)']],
    ['altoCm', [COLUMNAS_ENVIO.altoCm, 'ALTO']],
    ['anchoCm', [COLUMNAS_ENVIO.anchoCm, 'ANCHO']],
    ['largoCm', [COLUMNAS_ENVIO.largoCm, 'LARGO']],
    ['paquetesEnvio', [COLUMNAS_ENVIO.paquetesEnvio, 'PAQUETES', 'BULTOS', 'BULTOS POR UNIDAD']],
  ];
  for (const [campo, nombres] of columnas) {
    const valor = medidaDeCelda(leer(nombres));
    if (valor === undefined) continue;
    // Paquetes por unidad: entero de 1 a 999; "1,5" o 5000 se ignoran.
    if (campo === 'paquetesEnvio' && (!Number.isInteger(valor) || valor > 999)) continue;
    medidas[campo] = valor;
  }
  return medidas;
}
