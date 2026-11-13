import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Quién puede CAMBIAR la configuración de la tienda virtual (datos, envío,
 * diseño, logo). Leerla sigue abierto: el POS y la vendedora usan
 * `GET /tienda/config` para las sedes y los medios de pago.
 *
 * Mismo criterio que la configuración de la empresa: el administrador siempre;
 * un empleado solo si se le dio el módulo Tienda (o `*`) Y, explícitamente, el
 * submódulo que corresponde (p. ej. `tienda:configuracion`). Tener solo el
 * módulo Tienda para atender pedidos no basta para cambiar la tienda.
 */
const META_SUBMODULOS = 'tienda:submodulos-config';

export const SUBMODULO_CONFIGURACION = 'tienda:configuracion';
export const SUBMODULO_TEMPLATE = 'tienda:template';
export const SUBMODULO_BLOG = 'tienda:blog';

/** Submódulos (cualquiera) que habilitan al empleado en ese endpoint. */
export const ConfigTienda = (...submodulos: string[]) =>
  SetMetadata(
    META_SUBMODULOS,
    submodulos.length ? submodulos : [SUBMODULO_CONFIGURACION],
  );

interface UsuarioJwt {
  id?: number;
  rol?: string;
  permisos?: unknown;
}

/** Roles que administran la empresa completa (incluye cobros). */
export function esAdministradorEmpresa(rol: unknown): boolean {
  return rol === 'ADMIN_EMPRESA' || rol === 'ADMIN_SISTEMA';
}

export const MENSAJE_SIN_PERMISO_TIENDA =
  'Solo el administrador de la empresa (o quien tenga el permiso de configurar la tienda) puede cambiar esto.';

@Injectable()
export class ConfigTiendaGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const submodulos = this.reflector.getAllAndOverride<string[] | undefined>(
      META_SUBMODULOS,
      [context.getHandler(), context.getClass()],
    );
    if (!submodulos?.length) return true;

    const { user } = context.switchToHttp().getRequest<{ user?: UsuarioJwt }>();
    if (esAdministradorEmpresa(user?.rol)) return true;

    if (user?.rol === 'USUARIO_EMPRESA' && user.id) {
      const permisos = Array.isArray(user.permisos)
        ? (user.permisos as unknown[])
        : [];
      if (permisos.includes('*')) return true;
      if (permisos.includes('tienda')) {
        const asignado = await this.prisma.usuarioSubModulo.findFirst({
          where: {
            usuarioId: user.id,
            subModulo: { codigo: { in: submodulos }, activo: true },
          },
          select: { id: true },
        });
        if (asignado) return true;
      }
    }

    throw new ForbiddenException(MENSAJE_SIN_PERMISO_TIENDA);
  }
}

/** Campos de cobro: a dónde le pagan los clientes al negocio. */
export const CAMPOS_COBRO_TIENDA = [
  'yapeNumero',
  'yapeQrUrl',
  'plinNumero',
  'plinQrUrl',
] as const;

/**
 * ¿El cuerpo cambia algún dato de cobro? Mandar el mismo valor que ya está
 * guardado (formularios que reenvían todo) no cuenta como cambio.
 */
export function cambiaCobrosTienda(
  dto: Record<string, unknown>,
  actual: Partial<Record<(typeof CAMPOS_COBRO_TIENDA)[number], unknown>>,
): boolean {
  const normal = (v: unknown) =>
    v === undefined || v === null ? '' : String(v).trim();
  return CAMPOS_COBRO_TIENDA.some(
    (campo) =>
      dto[campo] !== undefined && normal(dto[campo]) !== normal(actual[campo]),
  );
}
