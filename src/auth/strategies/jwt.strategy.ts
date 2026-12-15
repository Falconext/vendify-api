import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveJwtSecret } from '../jwt-secret';
import { esTokenDeAcceso, versionDeToken } from '../token-sesion';
import { planBloqueado } from '../../common/utils/fecha-lima';

export type JwtPayload = {
  sub: number;
  rol: string;
  empresaId: number | null;
  sedeId?: number | null;
  sistemaNegocio?: string | null;
  sistemaProducto?: string | null;  // Ver token-sesion.ts. Opcionales: los tokens anteriores no los traen.
  typ?: 'access' | 'refresh';
  sv?: number;
  sid?: string;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: resolveJwtSecret(config),
    });
  }

  async validate(payload: JwtPayload) {
    // El refresh token se firma con el mismo secreto: no sirve como Bearer.
    if (!esTokenDeAcceso(payload)) {
      throw new UnauthorizedException('Sesion invalida');
    }
    const user = await this.prisma.usuario.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        rol: true,
        estado: true,
        sesionVersion: true,
        empresaId: true,
        sistemaNegocio: true,
        sistemaProducto: true,
        puedeAnularComprobantes: true,
        permisos: true,
        bloquearDescuentos: true,
        ocultarCodigosCourier: true,
        ocultarPedidosConvertidos: true,
        exigirNroOperacion: true,
        sinPanelesDespacho: true,
        sinFechaRetroactiva: true,
        soloImagenesProductos: true,
        soloNotasPedido: true,
        inventarioSoloLectura: true,
        bloquearEstadoDespacho: true,
        datosCourierProtegidos: true,
        jefeReparto: true,
        repartidorId: true,
        sedesAsignadas: { where: { puedeVender: false }, select: { sedeId: true } },
        empresa: {
          select: {
            estado: true,
            fechaExpiracion: true,
            usuarioPrincipalId: true,
          },
        },
      },
    });

    if (!user || user.estado !== 'ACTIVO') {
      throw new UnauthorizedException('Sesion invalida');
    }
    // Cambio de clave o "cerrar todas las sesiones" suben la versión: el token
    // emitido antes ya no vale. Un token sin `sv` (anterior al campo) es versión 0.
    if (versionDeToken(payload) !== (user.sesionVersion ?? 0)) {
      throw new UnauthorizedException('Sesion expirada');
    }

    const isSystemUser =
      user.rol === 'ADMIN_SISTEMA' || user.rol === 'RESELLER';
    if (!isSystemUser && user.empresaId) {
      if (!user.empresa || user.empresa.estado !== 'ACTIVO') {
        throw new UnauthorizedException('Empresa inactiva');
      }
      if (planBloqueado(user.empresa.fechaExpiracion)) {
        throw new UnauthorizedException('Plan vencido');
      }
    }

    // permisos se guarda como JSON string (ej. '["*"]' o '["usuarios",...]').
    // Lo normalizamos a string[] para que los guards por permiso lo consuman.
    let permisos: string[] = [];
    if (Array.isArray(user.permisos)) {
      permisos = user.permisos as string[];
    } else if (typeof user.permisos === 'string' && user.permisos.trim()) {
      try {
        const parsed = JSON.parse(user.permisos);
        if (Array.isArray(parsed)) permisos = parsed;
      } catch {
        permisos = [];
      }
    }

    return {
      id: user.id,
      rol: user.rol,
      permisos,
      empresaId: user.empresaId ?? null,
      // Usuario principal de la empresa (usuario-principal.ts): con él marcado,
      // los permisos también limitan a los demás administradores.
      principalId: user.empresa?.usuarioPrincipalId ?? null,
      esPrincipal: !!user.empresa?.usuarioPrincipalId && user.empresa.usuarioPrincipalId === user.id,
      sedeId: payload.sedeId ?? null,
      sistemaNegocio: user.sistemaNegocio ?? payload.sistemaNegocio ?? null,
      sistemaProducto: user.sistemaProducto ?? payload.sistemaProducto ?? null,
      puedeAnularComprobantes: user.puedeAnularComprobantes,
      bloquearDescuentos: user.bloquearDescuentos,
      ocultarCodigosCourier: user.ocultarCodigosCourier,
      ocultarPedidosConvertidos: user.ocultarPedidosConvertidos,
      exigirNroOperacion: user.exigirNroOperacion,
      sinPanelesDespacho: user.sinPanelesDespacho,
      sinFechaRetroactiva: user.sinFechaRetroactiva,
      soloImagenesProductos: user.soloImagenesProductos,
      soloNotasPedido: user.soloNotasPedido,
      inventarioSoloLectura: user.inventarioSoloLectura,
      bloquearEstadoDespacho: user.bloquearEstadoDespacho,
      datosCourierProtegidos: user.datosCourierProtegidos,
      // Reparto propio: jefe de reparto y motorizado con cuenta (cerco-motorizado.ts).
      jefeReparto: user.jefeReparto,
      repartidorId: user.repartidorId ?? null,
      // Sedes asignadas donde no emite ventas (ver puede-vender-en-sede.util).
      sedesSinVenta: user.sedesAsignadas.map((s) => s.sedeId),
      // Sesión del token: para conservarla cuando el usuario cambia su clave.
      sid: payload.sid ?? null,
    };
  }
}
