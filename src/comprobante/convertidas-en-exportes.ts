/**
 * Notas convertidas en los exportes del Panel de ventas y de los listados.
 *
 * El exporte "por producto" y el TOTAL del resumen salían con la nota de venta
 * Y su boleta/factura: la misma venta dos veces. En noviembre, en IRBA, el
 * resumen del mes sumaba más de S/ 40,000 de notas ya facturadas encima de
 * sus formales. Misma regla que el dashboard: la nota convertida deja de contar y
 * cuenta su formal; si se facturó solo en parte, cuenta lo que falta facturar
 * (ver notas-en-parte.ts).
 */
import { formalDeNota, NOTA_CONVERTIDA } from './convertidos';
import { notasEnParteDe } from './notas-en-parte';

/** Documentos internos que se convierten en otro (la OT, en nota de venta). */
export const TIPOS_CONVERTIBLES = ['TICKET', 'NV', 'RH', 'CP', 'NP', 'OT'];

/** Para el `AND` de una consulta: fuera las notas que ya tienen su formal. */
export const SIN_NOTAS_CONVERTIDAS = {
  NOT: { tipoDoc: { in: TIPOS_CONVERTIBLES }, ...NOTA_CONVERTIDA },
};

/** ¿La fila es una nota que ya se convirtió? (necesita SELECT_CONVERSION). */
export const esNotaConvertida = (c: { tipoDoc?: string | null }): boolean =>
  TIPOS_CONVERTIBLES.includes(String(c?.tipoDoc ?? '')) && formalDeNota(c) != null;

/**
 * Cuánto suma al total cada nota convertida de la lista: lo que le falta
 * facturar si se convirtió en parte, 0 si se facturó entera. Las filas que no
 * son notas convertidas no aparecen en el mapa (suman lo suyo).
 */
export async function cuantoSumanLasConvertidas(
  prisma: any,
  filas: Array<{ id: number; tipoDoc?: string | null }>,
): Promise<Map<number, number>> {
  const convertidas = filas.filter(esNotaConvertida);
  const suma = new Map<number, number>(convertidas.map((c) => [c.id, 0]));
  if (convertidas.length === 0) return suma;
  const enParte = await notasEnParteDe(prisma, {
    id: { in: convertidas.map((c) => c.id) },
  });
  for (const n of enParte) suma.set(n.id, Number(n.mtoImpVenta ?? 0));
  return suma;
}
