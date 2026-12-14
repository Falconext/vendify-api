/**
 * De quién es una venta cuando se LEE o se filtra.
 *
 * Es del usuario si la emitió o si está a su nombre como vendedor
 * (`vendedorCampoId`): la nota de venta que administración genera desde el
 * pedido de un asesor la emite otra persona, pero sigue siendo venta del asesor.
 */
export const esVentaDelUsuario = (
  venta: { usuarioId?: number | null; vendedorCampoId?: number | null } | null | undefined,
  usuarioId: number | null | undefined,
): boolean => {
  const propio = Number(usuarioId);
  if (!venta || !Number.isFinite(propio) || propio <= 0) return false;
  return venta.usuarioId === propio || venta.vendedorCampoId === propio;
};

/**
 * Filtro de Prisma con las ventas de un usuario: las que emitió y las que están
 * a su nombre. Va dentro de `AND` para no pisar un `OR` de búsqueda del mismo
 * `where`. Sin usuario no filtra.
 */
export const ventasDelUsuario = (
  usuarioId: number | null | undefined,
): { AND?: Array<{ OR: Array<Record<string, number>> }> } =>
  usuarioId
    ? { AND: [{ OR: [{ usuarioId }, { vendedorCampoId: usuarioId }] }] }
    : {};

/**
 * Filtro de Prisma sobre `Comprobante` para lo que un asesor puede abrir: lo
 * suyo y lo que salió de un pedido suyo (la nota o la boleta que emitió
 * administración). Es el mismo criterio de `exigirPuedeVerComprobante`, para
 * los listados que no pasan por el de comprobantes (envíos).
 */
export const comprobantesDelAsesor = (usuarioId: number) => ({
  OR: [
    { usuarioId },
    { vendedorCampoId: usuarioId },
    { comprobanteOrigen: { usuarioId } },
    { comprobanteOrigen: { vendedorCampoId: usuarioId } },
  ],
});
