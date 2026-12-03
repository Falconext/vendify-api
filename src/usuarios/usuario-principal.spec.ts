import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import {
  adminConModulosLimitados,
  exigirPuedeTocarAlPrincipal,
  exigirSoloPrincipalLimitaAdmins,
} from './usuario-principal';

const PRINCIPAL = 300;

describe('usuario principal (PUNTO FERRETERO 03-12)', () => {
  it('un admin con lista de módulos queda limitado solo si la empresa tiene principal', () => {
    const gabriela = { id: 219, rol: 'ADMIN_EMPRESA', permisos: ['comprobantes', 'ventas'] };
    expect(adminConModulosLimitados(gabriela, PRINCIPAL)).toBe(true);
    expect(adminConModulosLimitados(gabriela, null)).toBe(false); // otras empresas: como siempre
    expect(adminConModulosLimitados({ ...gabriela, permisos: ['*'] }, PRINCIPAL)).toBe(false);
    expect(adminConModulosLimitados({ ...gabriela, permisos: [] }, PRINCIPAL)).toBe(false);
    expect(adminConModulosLimitados({ ...gabriela, id: PRINCIPAL }, PRINCIPAL)).toBe(false); // el principal ve todo
    expect(adminConModulosLimitados({ id: 221, rol: 'USUARIO_EMPRESA', permisos: ['ventas'] }, PRINCIPAL)).toBe(false);
  });

  it('nadie más que el principal toca la cuenta del principal', () => {
    expect(() => exigirPuedeTocarAlPrincipal(217, PRINCIPAL, PRINCIPAL)).toThrow('Solo el usuario principal puede modificar su propia cuenta.');
    expect(() => exigirPuedeTocarAlPrincipal(PRINCIPAL, PRINCIPAL, PRINCIPAL)).not.toThrow();
    expect(() => exigirPuedeTocarAlPrincipal(217, 219, PRINCIPAL)).not.toThrow();
    expect(() => exigirPuedeTocarAlPrincipal(217, 219, null)).not.toThrow();
  });

  it('solo el principal cambia los permisos de un administrador', () => {
    expect(() => exigirSoloPrincipalLimitaAdmins(219, 'ADMIN_EMPRESA', PRINCIPAL, { permisos: ['*'] })).toThrow(ForbiddenException);
    expect(() => exigirSoloPrincipalLimitaAdmins(219, 'ADMIN_EMPRESA', PRINCIPAL, { subModuloIds: [1] })).toThrow(ForbiddenException);
    // Otros datos del admin (nombre, sedes) sí; y a usuarios normales, como siempre.
    expect(() => exigirSoloPrincipalLimitaAdmins(219, 'ADMIN_EMPRESA', PRINCIPAL, {})).not.toThrow();
    expect(() => exigirSoloPrincipalLimitaAdmins(219, 'USUARIO_EMPRESA', PRINCIPAL, { permisos: ['ventas'] })).not.toThrow();
    expect(() => exigirSoloPrincipalLimitaAdmins(PRINCIPAL, 'ADMIN_EMPRESA', PRINCIPAL, { permisos: ['ventas'] })).not.toThrow();
    expect(() => exigirSoloPrincipalLimitaAdmins(219, 'ADMIN_EMPRESA', null, { permisos: ['ventas'] })).not.toThrow();
  });

  describe('PermissionsGuard', () => {
    const guard = (requerido: string) => new PermissionsGuard({ getAllAndOverride: () => requerido } as unknown as Reflector);
    const ctx = (user: any) => ({ getHandler: () => null, getClass: () => null, switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as any;

    it('admin limitado: entra a lo suyo, no a lo demás', () => {
      const u = { id: 219, rol: 'ADMIN_EMPRESA', permisos: ['comprobantes'], principalId: PRINCIPAL };
      expect(guard('comprobantes').canActivate(ctx(u))).toBe(true);
      expect(() => guard('usuarios').canActivate(ctx(u))).toThrow('No tienes el permiso requerido: usuarios');
    });

    it('el principal y los admins de empresas sin principal pasan siempre', () => {
      expect(guard('usuarios').canActivate(ctx({ id: PRINCIPAL, rol: 'ADMIN_EMPRESA', permisos: ['ventas'], principalId: PRINCIPAL }))).toBe(true);
      expect(guard('usuarios').canActivate(ctx({ id: 5, rol: 'ADMIN_EMPRESA', permisos: ['ventas'], principalId: null }))).toBe(true);
    });
  });
});
