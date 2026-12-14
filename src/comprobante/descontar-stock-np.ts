/**
 * "Descontar del stock ahora" de la nota de pedido es decisión del
 * administrador (PUNTO FERRETERO 19-11): la vendedora levanta el pedido y el
 * stock baja recién con la guía o la boleta. La casilla ya no se le muestra,
 * y aquí se ignora si igual llega (app vieja, API, otra pestaña).
 */
const PUEDEN_DESCONTAR = ['ADMIN_EMPRESA', 'ADMIN_SISTEMA'];

export function puedeDescontarStockNP(rol: unknown): boolean {
  return PUEDEN_DESCONTAR.includes(String(rol ?? '').toUpperCase());
}

/** Quita `descontarStock` del pedido si quien lo manda no puede decidirlo. */
export function aplicarPermisoDescontarStock<T extends { descontarStock?: boolean }>(
  user: { rol?: unknown } | null | undefined,
  dto: T,
): T {
  if (dto && dto.descontarStock === true && !puedeDescontarStockNP(user?.rol)) {
    dto.descontarStock = false;
  }
  return dto;
}
