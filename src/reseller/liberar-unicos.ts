/**
 * Un cliente demo eliminado no se borra: queda con estado ELIMINADO. Pero el
 * RUC de la empresa y el correo de sus usuarios son únicos en la base, así que
 * seguían "ocupados": el distribuidor no podía volver a crear al cliente ni
 * ponerle ese RUC a otro (Arlo, 15-12: "Error al actualizar cliente").
 *
 * Al eliminar se les agrega un sufijo que los saca del camino y deja rastro de
 * cuál era el valor original.
 */
const MARCA = '-ELIM-';

export const yaLiberado = (valor: string | null | undefined): boolean =>
  String(valor ?? '').includes(MARCA);

/** `10455925768` → `10455925768-ELIM-62`. No lo aplica dos veces. */
export function rucLiberado(ruc: string, empresaId: number): string {
  return yaLiberado(ruc) ? ruc : `${ruc}${MARCA}${empresaId}`;
}

/** `a@b.com` → `a@b.com-ELIM-62-9` (empresa y usuario: sigue siendo único). */
export function emailLiberado(
  email: string,
  empresaId: number,
  usuarioId: number,
): string {
  return yaLiberado(email) ? email : `${email}${MARCA}${empresaId}-${usuarioId}`;
}
