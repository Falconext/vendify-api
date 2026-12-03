import { ForbiddenException } from '@nestjs/common';

/**
 * Usuario principal (dueño) de la cuenta (PUNTO FERRETERO 03-12): el dueño
 * quiere poder limitar lo que ven sus otros administradores, y que ellos no
 * puedan tocar su cuenta. Solo aplica a las empresas que tienen el principal
 * marcado (`Empresa.usuarioPrincipalId`); en las demás todo admin ve todo,
 * como siempre.
 */

interface QuienEs {
  id?: number | null;
  rol?: string | null;
  permisos?: string[] | null;
}

/**
 * ¿Es un administrador al que el principal le limitó los módulos? Solo con
 * principal marcado, sin ser él, y con una lista concreta: vacía o con '*'
 * sigue viendo todo (así quedaron los admins que nadie configuró).
 */
export function adminConModulosLimitados(u: QuienEs, principalId?: number | null): boolean {
  if (u.rol !== 'ADMIN_EMPRESA' || !principalId || u.id === principalId) return false;
  const permisos = Array.isArray(u.permisos) ? u.permisos : [];
  return permisos.length > 0 && !permisos.includes('*');
}

/** Nadie más que el principal modifica la cuenta del principal (correo, clave, permisos, estado). */
export function exigirPuedeTocarAlPrincipal(
  editorId: number | null | undefined,
  objetivoId: number,
  principalId?: number | null,
): void {
  if (principalId && objetivoId === principalId && editorId !== principalId) {
    throw new ForbiddenException('Solo el usuario principal puede modificar su propia cuenta.');
  }
}

/**
 * Los permisos de un administrador los decide solo el principal: si no, un
 * admin limitado se devolvería todo (o se lo daría a otro admin).
 */
export function exigirSoloPrincipalLimitaAdmins(
  editorId: number | null | undefined,
  objetivoRol: string | null | undefined,
  principalId: number | null | undefined,
  cambios: { permisos?: unknown; subModuloIds?: unknown },
): void {
  if (!principalId || objetivoRol !== 'ADMIN_EMPRESA' || editorId === principalId) return;
  if (cambios.permisos !== undefined || cambios.subModuloIds !== undefined) {
    throw new ForbiddenException('Solo el usuario principal puede cambiar los permisos de un administrador.');
  }
}
