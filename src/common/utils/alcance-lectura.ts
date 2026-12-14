/**
 * Hasta dónde ve un usuario cuando LEE ventas.
 *
 * El administrador ve todo; cualquier otro usuario queda en lo suyo y en su
 * sede. Esto es SOLO LECTURA: no decide si alguien puede anular, editar ni
 * emitir.
 */
export interface UsuarioConAlcance {
  id?: number;
  rol?: string;
  sedeId?: number | null;
}

/** Dueño de la empresa o admin de la plataforma. */
export const esAdministrador = (user: UsuarioConAlcance | null | undefined): boolean =>
  user?.rol === 'ADMIN_EMPRESA' || user?.rol === 'ADMIN_SISTEMA';

/** ¿Puede leer las ventas de los demás usuarios? Solo responde por la LECTURA. */
export const puedeLeerVentasDeTodos = (user: UsuarioConAlcance | null | undefined): boolean =>
  esAdministrador(user);

/**
 * El `usuarioId` con el que se filtra un listado de ventas.
 *
 * - Quien puede ver todo: respeta el filtro que eligió en pantalla, o ninguno.
 * - El resto: queda clavado en sí mismo, pida lo que pida.
 */
export const usuarioIdParaListado = (
  user: UsuarioConAlcance | null | undefined,
  usuarioIdPedido?: string | number | null,
): number | undefined => {
  if (!puedeLeerVentasDeTodos(user)) {
    const propio = Number(user?.id);
    return Number.isFinite(propio) ? propio : undefined;
  }
  if (usuarioIdPedido === null || usuarioIdPedido === undefined || usuarioIdPedido === '') {
    return undefined;
  }
  const pedido = Number(usuarioIdPedido);
  return Number.isFinite(pedido) && pedido > 0 ? pedido : undefined;
};

/** La sede con la que se filtra un listado: el usuario común queda en la suya. */
export const sedeIdParaListado = (
  user: UsuarioConAlcance | null | undefined,
  sedeIdPedida?: string | number | null,
): number | undefined => {
  const elegida =
    sedeIdPedida === null || sedeIdPedida === undefined || sedeIdPedida === ''
      ? undefined
      : Number(sedeIdPedida);
  if (puedeLeerVentasDeTodos(user)) {
    return Number.isFinite(elegida as number) && (elegida as number) > 0 ? elegida : undefined;
  }
  const propia = Number(user?.sedeId);
  return Number.isFinite(propia) && propia > 0 ? propia : undefined;
};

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
