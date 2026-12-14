import { ForbiddenException } from '@nestjs/common';

/**
 * PUNTO FERRETERO 04-12: "la vendedora puede editar el estado del pedido". Marca
 * por usuario en Usuarios ("No cambia el estado del despacho"). Solo vale para
 * USUARIO_EMPRESA: el administrador no se limita. Con la marca, la vendedora ve
 * el estado pero no lo pasa a En camino, Entregado, Devuelto…; sí puede crear el
 * envío de su venta (nace en Preparando) y corregir sus datos.
 * La pantalla lo oculta; aquí se impide aunque llegue igual (web, app o API).
 */
interface UsuarioConEstadoDespacho {
  rol?: string;
  bloquearEstadoDespacho?: boolean;
}

export const MENSAJE_ESTADO_DESPACHO_BLOQUEADO =
  'Tu usuario no puede cambiar el estado del despacho. Pídeselo al administrador o al encargado de despacho.';

/** Estado con el que nace un envío. */
export const ESTADO_INICIAL_DESPACHO = 'PREPARANDO';

export function tieneEstadoDespachoBloqueado(user?: UsuarioConEstadoDespacho | null): boolean {
  return String(user?.rol ?? '').toUpperCase() === 'USUARIO_EMPRESA' && !!user?.bloquearEstadoDespacho;
}

/**
 * Lanza si el usuario bloqueado intenta mover el estado. `actual` es el estado
 * guardado (null si el envío aún no existe). Mandar el mismo estado que ya tiene
 * no es un cambio: la pantalla de edición reenvía el formulario completo.
 */
export function asegurarPuedeCambiarEstado(
  user: UsuarioConEstadoDespacho | null | undefined,
  actual: string | null | undefined,
  nuevo: string | null | undefined,
): void {
  if (!tieneEstadoDespachoBloqueado(user)) return;
  if (nuevo === undefined || nuevo === null || nuevo === '') return;
  const referencia = actual ?? ESTADO_INICIAL_DESPACHO;
  if (String(nuevo).toUpperCase() === String(referencia).toUpperCase()) return;
  throw new ForbiddenException(MENSAJE_ESTADO_DESPACHO_BLOQUEADO);
}

/** Acciones que siempre cambian el estado (marcar devuelto, estado de pedido de tienda). */
export function asegurarPuedeCambiarEstadoSiempre(user: UsuarioConEstadoDespacho | null | undefined): void {
  if (tieneEstadoDespachoBloqueado(user)) throw new ForbiddenException(MENSAJE_ESTADO_DESPACHO_BLOQUEADO);
}
