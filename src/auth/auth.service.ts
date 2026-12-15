import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from '../s3/s3.service';
import * as bcrypt from 'bcrypt';
import {
  LARGO_MINIMO_CLAVE,
  MENSAJE_CLAVE_CORTA,
  claimsSesion,
  leerPayloadSinVerificar,
} from './token-sesion';
import * as crypto from 'crypto';
import { planBloqueado } from '../common/utils/fecha-lima';
import { ocultarSecretosEmpresa } from '../common/security/secretos-empresa';

interface LoginPayload {
  email: string;
  password: string;
  brand?: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly accessExpiresInSec: number;
  private readonly refreshExpiresInSec: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly s3Service: S3Service,
  ) {
    const accessEnv =
      this.config.get<string>('JWT_ACCESS_EXPIRES_IN') ?? '86400';
    const refreshEnv =
      this.config.get<string>('JWT_REFRESH_EXPIRES_IN') ?? '604800';
    const nodeEnv =
      this.config.get<string>('NODE_ENV') ||
      process.env.NODE_ENV ||
      'development';
    const isProduction = nodeEnv === 'production';

    this.accessExpiresInSec = isProduction ? Number(accessEnv) || 86400 : 86400;
    this.refreshExpiresInSec = isProduction
      ? Number(refreshEnv) || 604800
      : 604800;
  }

  private resolveBrandFromOrigin(origin: string | undefined): string | null {
    if (!origin) return null;
    // Sistema de marca única (Vendify). Todos los hosts vendify comparten la
    // misma marca; los resellers white-label no restringen por brand aquí.
    if (origin.includes('vendify.pe')) return 'default';
    // localhost/dev y dominios propios de reseller: sin restricción.
    return null;
  }

  // Resuelve el reseller dueño del host desde el que se hace login, matcheando
  // Reseller.dominioPersonalizado (ej. jamble.vendify.pe -> RES-001). Devuelve
  // null para hosts del sistema (app.vendify.pe, landing, localhost) o hosts sin
  // reseller asociado — esos NO restringen el acceso por portal.
  private async resolveResellerFromOrigin(
    origin: string | undefined,
  ): Promise<{ id: number } | null> {
    if (!origin) return null;
    const host = origin
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0]
      .split(':')[0];
    if (!host) return null;
    return this.prisma.reseller.findFirst({
      where: { activo: true, dominioPersonalizado: host },
      select: { id: true },
    });
  }

  async login({ email, password }: LoginPayload, origin?: string) {
    const user: any = await this.prisma.usuario.findUnique({
      where: { email },
      include: { empresa: true },
    } as any);
    if (!user) throw new UnauthorizedException('Credenciales inválidas');
    if (user.estado !== 'ACTIVO')
      throw new ForbiddenException('Cuenta inactiva');

    if (user.empresaId && user.empresa?.estado !== 'ACTIVO') {
      throw new ForbiddenException(
        'La empresa está inactiva. Contacte con soporte.',
      );
    }

    // El día que vence y el siguiente (prórroga) todavía puede entrar.
    if (planBloqueado(user.empresa?.fechaExpiracion)) {
      throw new ForbiddenException(
        'Tu plan venció. Contacta a tu asesor o proveedor para renovarlo y seguir usando el sistema.',
      );
    }

    const isValid = await bcrypt.compare(password, user.password);
    if (!isValid) throw new UnauthorizedException('Credenciales inválidas');

    // ── Portal (reseller) validation ─────────────────────────────
    // ADMIN_SISTEMA y RESELLER no tienen empresa, pueden entrar desde cualquier frontend.
    // Para usuarios de empresa: si el host corresponde al portal de un reseller
    // (ej. jamble.vendify.pe), la empresa debe pertenecer a ese reseller. Los hosts
    // del sistema (app.vendify.pe, landing, localhost) no imponen restricción.
    const rolesLibres = ['ADMIN_SISTEMA', 'RESELLER'];
    if (!rolesLibres.includes(user.rol) && user.empresa) {
      const portalReseller = await this.resolveResellerFromOrigin(origin);
      if (portalReseller && user.empresa.resellerId !== portalReseller.id) {
        throw new ForbiddenException(
          `Esta cuenta no pertenece a este portal. Accede desde el portal correcto.`,
        );
      }
    }

    // ── Multi-sede logic ──────────────────────────────────────────
    // Solo ADMIN_SISTEMA y RESELLER pueden operar sin sede fija.
    const isSuperAdmin =
      user.rol === 'ADMIN_SISTEMA' || user.rol === 'RESELLER';

    let sedeIdFinal: number | null = null;
    let requiresSedeSelection = false;
    let sedesDisponibles: any[] = [];

    if (!isSuperAdmin) {
      let sedesActivas: Array<{
        id: number;
        nombre: string;
        codigo: string | null;
        esPrincipal: boolean;
        activo: boolean;
      }> = [];

      if (user.rol === 'ADMIN_EMPRESA') {
        // Admin de empresa: usar todas las sedes activas de su empresa.
        sedesActivas = await this.prisma.sede.findMany({
          where: { empresaId: user.empresaId, activo: true },
          select: {
            id: true,
            nombre: true,
            codigo: true,
            tipo: true,
            esPrincipal: true,
            activo: true,
            direccion: true,
          },
          orderBy: [{ esPrincipal: 'desc' }, { id: 'asc' }],
        });
      } else {
        // Usuario de empresa: usar sedes asignadas al usuario.
        const usuarioSedes = await this.prisma.usuarioSede.findMany({
          where: { usuarioId: user.id },
          include: {
            sede: {
              select: {
                id: true,
                nombre: true,
                codigo: true,
                tipo: true,
                esPrincipal: true,
                activo: true,
                direccion: true,
              },
            },
          },
        });
        sedesActivas = usuarioSedes
          .filter((us) => us.sede.activo)
          .map((us) => us.sede);
      }

      if (sedesActivas.length === 0) {
        throw new ForbiddenException(
          'No tienes sedes activas disponibles. Contacta al administrador de tu empresa.',
        );
      }

      // Sede por defecto del usuario (Usuario.sedeId): si está seteada y sigue
      // entre sus sedes activas, se usa directo y se evita el selector aunque
      // tenga 2+ sedes asignadas.
      const sedeDefaultValida =
        user.sedeId != null &&
        sedesActivas.some((s) => s.id === user.sedeId);

      if (sedesActivas.length === 1) {
        sedeIdFinal = sedesActivas[0].id;
      } else if (sedeDefaultValida) {
        sedeIdFinal = user.sedeId;
      } else {
        // Múltiples sedes → necesita seleccionar
        requiresSedeSelection = true;
        sedesDisponibles = sedesActivas;
      }
    }

    const usuarioCompleto = await this.obtenerUsuarioActual(user.id);
    if (!usuarioCompleto)
      throw new NotFoundException('Error al obtener datos del usuario');

    if (requiresSedeSelection) {
      // Emitir token temporal (sin sedeId) marcado como pendiente
      const tempPayload = {
        sub: user.id,
        rol: user.rol as string,
        empresaId: user.empresaId ?? null,
        pendingSedeSelection: true,
        typ: 'access',
        sv: user.sesionVersion ?? 0,
      };
      const tempToken = await this.jwt.signAsync(tempPayload, {
        expiresIn: 300, // 5 minutos para elegir sede
      });

      return {
        requiresSedeSelection: true,
        sedes: sedesDisponibles,
        tempToken,
        usuario: usuarioCompleto,
      };
    }

    // Flujo normal: generar tokens definitivos
    const payload: any = {
      sub: user.id,
      rol: user.rol as string,
      empresaId: user.empresaId ?? null,
      sistemaNegocio: user.sistemaNegocio ?? null,
      sistemaProducto: user.sistemaProducto ?? null,
    };
    if (sedeIdFinal) payload.sedeId = sedeIdFinal;

    const sesion = claimsSesion(user);
    const accessToken = await this.jwt.signAsync(
      { ...payload, typ: 'access', ...sesion },
      { expiresIn: this.accessExpiresInSec },
    );
    const refreshToken = await this.jwt.signAsync(
      { sub: user.id, sedeId: sedeIdFinal ?? null, typ: 'refresh', ...sesion },
      { expiresIn: this.refreshExpiresInSec },
    );

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);
    await this.prisma.refreshToken.create({
      data: { token: refreshToken, usuarioId: user.id, expiresAt },
    });

    return { accessToken, refreshToken, usuario: usuarioCompleto };
  }

  async selectSede(userId: number, sedeId: number) {
    const user = await this.prisma.usuario.findUnique({
      where: { id: userId },
      include: { empresa: true },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');

    const isAdmin =
      user.rol === 'ADMIN_EMPRESA' ||
      user.rol === 'ADMIN_SISTEMA' ||
      user.rol === 'RESELLER';

    let sede: any;

    if (isAdmin) {
      console.log(
        `[selectSede] isAdmin=true, userId=${userId}, user.empresaId=${user.empresaId}, sedeId=${sedeId}, typeof sedeId=${typeof sedeId}`,
      );
      // ADMIN_EMPRESA puede seleccionar cualquier sede activa de su empresa
      sede = await this.prisma.sede.findFirst({
        where: {
          id: sedeId,
          empresaId: user.empresaId ?? undefined,
          activo: true,
        },
      });
      if (!sede) {
        console.log(
          `[selectSede] sede NOT FOUND! Params -> id: ${sedeId}, empresaId: ${user.empresaId}`,
        );
        const debugSede = await this.prisma.sede.findUnique({
          where: { id: sedeId },
        });
        console.log(
          `[selectSede] Database actually has for id ${sedeId}:`,
          debugSede,
        );
        throw new ForbiddenException('Sede no encontrada o inactiva');
      }
    } else {
      // USUARIO_EMPRESA: validar a través de la tabla de asignación
      const usuarioSede = await this.prisma.usuarioSede.findUnique({
        where: { usuarioId_sedeId: { usuarioId: userId, sedeId } },
        include: { sede: true },
      });
      if (!usuarioSede)
        throw new ForbiddenException('No tienes acceso a esta sede');
      if (!usuarioSede.sede.activo)
        throw new ForbiddenException('Esta sede está inactiva');
      sede = usuarioSede.sede;
    }

    const payload: any = {
      sub: user.id,
      rol: user.rol as string,
      empresaId: user.empresaId ?? null,
      sedeId,
      sistemaNegocio: user.sistemaNegocio ?? null,
      sistemaProducto: user.sistemaProducto ?? null,
    };

    const sesion = claimsSesion(user);
    const accessToken = await this.jwt.signAsync(
      { ...payload, typ: 'access', ...sesion },
      { expiresIn: this.accessExpiresInSec },
    );
    const refreshToken = await this.jwt.signAsync(
      { sub: user.id, sedeId, typ: 'refresh', ...sesion },
      { expiresIn: this.refreshExpiresInSec },
    );

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);
    await this.prisma.refreshToken.create({
      data: { token: refreshToken, usuarioId: user.id, expiresAt },
    });

    const usuarioCompleto = await this.obtenerUsuarioActual(user.id);
    return {
      accessToken,
      refreshToken,
      usuario: usuarioCompleto,
      sede,
    };
  }

  async refresh(refreshToken: string) {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { token: refreshToken },
      include: {
        usuario: { include: { empresa: true } },
      },
    });
    if (!stored) throw new UnauthorizedException('Refresh token inválido');
    if (stored.expiresAt < new Date()) {
      await this.prisma.refreshToken.delete({ where: { id: stored.id } });
      throw new UnauthorizedException('Refresh token expirado');
    }

    const user = stored.usuario;

    if (user.estado !== 'ACTIVO') {
      throw new ForbiddenException('Cuenta inactiva');
    }

    if (
      user.rol !== 'ADMIN_SISTEMA' &&
      user.rol !== 'RESELLER' &&
      user.empresaId &&
      user.empresa?.estado !== 'ACTIVO'
    ) {
      throw new ForbiddenException(
        'La empresa está inactiva. Contacte con soporte.',
      );
    }

    // Recuperar sedeId del refresh token anterior (incluido en el payload al hacer login)
    const decoded = this.jwt.decode(refreshToken);
    // Un refresh emitido antes del campo `typ` no lo trae y se sigue aceptando;
    // lo que no se acepta es un token marcado como otra cosa.
    if (decoded?.typ !== undefined && decoded.typ !== 'refresh') {
      throw new UnauthorizedException('Refresh token inválido');
    }
    const sedeId: number | null = decoded?.sedeId ?? null;

    const payload: any = {
      sub: user.id,
      rol: user.rol as string,
      empresaId: user.empresaId ?? null,
      sistemaNegocio: (user as any).sistemaNegocio ?? null,
      sistemaProducto: (user as any).sistemaProducto ?? null,
    };
    if (sedeId) payload.sedeId = sedeId;

    // La versión sale del usuario (no del refresh): un refresh que sigue en la
    // tabla es una sesión viva, y al cambiar la clave se borran los demás. El
    // `sid` se conserva para que la sesión siga siendo la misma al renovar.
    const sesion = claimsSesion(user as any, decoded?.sid);
    const accessToken = await this.jwt.signAsync(
      { ...payload, typ: 'access', ...sesion },
      { expiresIn: this.accessExpiresInSec },
    );
    const newRefreshToken = await this.jwt.signAsync(
      { sub: user.id, sedeId, typ: 'refresh', ...sesion },
      { expiresIn: this.refreshExpiresInSec },
    );

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    await this.prisma.$transaction([
      this.prisma.refreshToken.delete({ where: { id: stored.id } }),
      this.prisma.refreshToken.create({
        data: { token: newRefreshToken, usuarioId: user.id, expiresAt },
      }),
    ]);

    return { accessToken, refreshToken: newRefreshToken };
  }

  async obtenerUsuarioActual(userId: number) {
    const usuario: any = await this.prisma.usuario.findUnique({
      where: { id: userId },
      select: {
        id: true,
        nombre: true,
        email: true,
        rol: true,
        celular: true,
        telefono: true,
        empresaId: true,
        resellerId: true,
        estado: true,
        permisos: true,
        sistemaNegocio: true,
        sistemaProducto: true,
        puedeAnularComprobantes: true,
        bloquearDescuentos: true,
        ocultarCodigosCourier: true,
        ocultarPedidosConvertidos: true,
        exigirNroOperacion: true,
        sinPanelesDespacho: true,
        sinFechaRetroactiva: true,
        soloImagenesProductos: true,
        sedeId: true,
        soloNotasPedido: true,
        inventarioSoloLectura: true,
        bloquearEstadoDespacho: true,
        datosCourierProtegidos: true,
        jefeReparto: true,
        repartidorId: true,
        repartidor: { select: { id: true, nombre: true } },
        sedesAsignadas: {
          select: {
            puedeVender: true,
            sede: {
              select: {
                id: true,
                nombre: true,
                codigo: true,
                tipo: true,
                esPrincipal: true,
                activo: true,
                direccion: true,
              },
            },
          },
        },
        subModulosAsignados: {
          select: {
            subModulo: {
              select: {
                id: true,
                codigo: true,
                nombre: true,
                moduloId: true,
                ruta: true,
                orden: true,
              },
            },
          },
        },
        empresa: {
          select: {
            id: true,
            razonSocial: true,
            nombreComercial: true,
            paginaWeb: true,
            cuentaDetraccionBN: true,
            direccion: true,
            logo: true,
            esAgenteRetencion: true,
            usaCodigoBarrasManual: true,
            ticketLogoSize: true,
            usarPrecioLoteFefo: true,
            permitirVentaSinStock: true,
            mayoristaMezclaActivo: true,
            mayoristaMezclaCategoriaIds: true,
            offlineHabilitado: true,
            cobranzaCampo: true,
            requiereAprobacionGastos: true,
            requiereAprobacionCompras: true,
            requiereCajaParaEmitir: true,
            cajaPrellenarMontosCierre: true,
            catalogoPorSede: true,
            criterioIgvVentas: true,
            leyAmazonia: true,
            cotizMostrarEmail: true,
            cotizMostrarCuentas: true,
            cotizMostrarRazonSocial: true,
            cotizMostrarDetraccion: true,
            cotizFormatoConfig: true,
            cotizTerminosDefault: true,
            cotizObservacionesDefault: true,
            ventaObservacionesDefault: true,
            posMantenerBusqueda: true,
            posComprobanteDefault: true,
            posExigirCpeMedioPago: true,
            mediosPagoExtra: true,
            notaVentaFormatoConfig: true,
            facturaFormatoConfig: true,
            boletaFormatoConfig: true,
            mostrarQrSunat: true,
            mostrarMarcaSistema: true,
            creditoNotasSinVencimiento: true,
            notaCobranzaDetalle: true,
            adelantoConVoucher: true,
            agenciasPropiasActivo: true,
            productoDatosLogisticosPos: true,
            whatsappBotonesNota: true,
            filtrosFechaRapidos: true,
            fotosDespachoObligatorias: true,
            urlResenaNegocio: true,
            mensajeResena: true,
            mensajePedidoRecibido: true,
            mensajePedidoEnviado: true,
            // Usuario principal: el panel limita también a los demás admins.
            usuarioPrincipalId: true,
            mostrarUsuarioPdf: true,
            preciosSinIgv: true,
            nroOperacionUnico: true,
            preventaEnPedidos: true,
            envioPesoMedidas: true,
            formatoImpresionDefault: true,
            imprimirAutomatico: true,
            permitirFechaAnteriorEnSerie: true,
            // Aviso "te faltan X días" / prórroga en el layout del POS.
            fechaExpiracion: true,
            tipoEmpresa: true,
            // Nuevo RUS solo emite boletas: el POS no debe arrancar en Factura.
            regimenTributario: true,
            rubroId: true,
            cuentasBancarias: {
              where: { activo: true },
              orderBy: { id: 'asc' },
              select: {
                banco: true,
                numeroCuenta: true,
                cci: true,
                titular: true,
                moneda: true,
                mostrarEnCotizacion: true,
              },
            },
            rubro: {
              include: {
                features: {
                  select: {
                    featureKey: true,
                    enabledByDefault: true,
                  },
                },
              },
            },
            slugTienda: true,
            ruc: true,
            brand: true,
            producto: true,
            plan: {
              select: {
                nombre: true,
                tieneTienda: true,
                tieneDeliveryGPS: true,
                tieneGestionLotes: true,
                tieneGestionProvisiones: true,
                features: {
                  select: {
                    featureKey: true,
                    enabled: true,
                  },
                },
                maxSedes: true,
                modulosAsignados: {
                  include: {
                    modulo: {
                      include: {
                        subModulos: {
                          where: { activo: true },
                          orderBy: { orden: 'asc' },
                        },
                      },
                    },
                  },
                },
                subModulosAsignados: {
                  include: {
                    subModulo: {
                      select: {
                        id: true,
                        codigo: true,
                        nombre: true,
                        moduloId: true,
                        ruta: true,
                        orden: true,
                      },
                    },
                  },
                },
              },
            },
            bancoNombre: true,
            numeroCuenta: true,
            cci: true,
            monedaCuenta: true,
            yapeNumero: true,
            yapeQrUrl: true,
            plinNumero: true,
            plinQrUrl: true,
            reseller: {
              select: {
                id: true,
                codigo: true,
                nombre: true,
                whiteLabelNombre: true,
                whiteLabelWebsite: true,
              },
            },
          },
        },
      },
    } as any);

    if (!usuario) return null;

    // QR de pago (Yape/Plin): el bucket es privado; se entregan firmados para
    // poder mostrarse (p. ej. en el formato de cotización).
    if (usuario.empresa) {
      usuario.empresa.yapeQrUrl = await this.signIfS3(usuario.empresa.yapeQrUrl);
      usuario.empresa.plinQrUrl = await this.signIfS3(usuario.empresa.plinQrUrl);
    }

    if (usuario.empresa?.plan?.features) {
      usuario.empresa.plan.features = Object.fromEntries(
        usuario.empresa.plan.features.map((feature: any) => [
          feature.featureKey,
          feature.enabled,
        ]),
      );
    }

    if (usuario.empresa?.rubro?.features) {
      usuario.empresa.rubro.features = Object.fromEntries(
        usuario.empresa.rubro.features.map((feature: any) => [
          feature.featureKey,
          feature.enabledByDefault,
        ]),
      );
    }

    // Parsear permisos
    if (usuario.permisos) {
      try {
        usuario.permisos = JSON.parse(usuario.permisos);
      } catch {
        usuario.permisos = [];
      }
    }

    // Aplanar sedes
    if (usuario.rol === 'ADMIN_EMPRESA' && usuario.empresaId) {
      usuario.sedes = await this.prisma.sede.findMany({
        where: { empresaId: usuario.empresaId, activo: true },
        select: {
          id: true,
          nombre: true,
          codigo: true,
          tipo: true,
          esPrincipal: true,
          activo: true,
          direccion: true,
        },
        orderBy: [{ esPrincipal: 'desc' }, { id: 'asc' }],
      });
    } else {
      usuario.sedes = (usuario.sedesAsignadas || []).map((us: any) => ({
        ...us.sede,
        puedeVender: us.puedeVender,
      }));
    }
    delete usuario.sedesAsignadas;

    // Aplanar submódulos del usuario
    usuario.subModulos = (usuario.subModulosAsignados || []).map(
      (us: any) => us.subModulo,
    );
    delete usuario.subModulosAsignados;

    // Contacto principal del negocio para la cabecera de los comprobantes:
    // el email y celular del ADMIN_EMPRESA (las credenciales principales), no
    // los del usuario que emite. Mismo criterio que el PDF del servidor.
    if (usuario.empresa && usuario.empresaId) {
      const admin = await this.prisma.usuario.findFirst({
        where: { empresaId: usuario.empresaId, rol: 'ADMIN_EMPRESA' },
        select: { email: true, celular: true, telefono: true },
        orderBy: { id: 'asc' },
      });
      usuario.empresa.contactoPrincipal = {
        email: admin?.email ?? usuario.email ?? null,
        celular: admin?.celular || admin?.telefono || null,
      };
    }

    return usuario;
  }

  async obtenerPerfilCompleto(userId: number) {
    const usuario: any = await this.prisma.usuario.findUnique({
      where: { id: userId },
      select: {
        id: true,
        nombre: true,
        email: true,
        rol: true,
        celular: true,
        telefono: true,
        empresaId: true,
        resellerId: true,
        estado: true,
        permisos: true,
        empresa: {
          select: {
            id: true,
            razonSocial: true,
            nombreComercial: true,
            paginaWeb: true,
            cuentaDetraccionBN: true,
            direccion: true,
            logo: true,
            esAgenteRetencion: true,
            usaCodigoBarrasManual: true,
            ticketLogoSize: true,
            usarPrecioLoteFefo: true,
            permitirVentaSinStock: true,
            mayoristaMezclaActivo: true,
            mayoristaMezclaCategoriaIds: true,
            offlineHabilitado: true,
            cobranzaCampo: true,
            requiereAprobacionGastos: true,
            requiereAprobacionCompras: true,
            requiereCajaParaEmitir: true,
            cajaPrellenarMontosCierre: true,
            catalogoPorSede: true,
            criterioIgvVentas: true,
            leyAmazonia: true,
            cotizMostrarEmail: true,
            cotizMostrarCuentas: true,
            cotizMostrarRazonSocial: true,
            cotizMostrarDetraccion: true,
            cotizFormatoConfig: true,
            cotizTerminosDefault: true,
            cotizObservacionesDefault: true,
            ventaObservacionesDefault: true,
            posMantenerBusqueda: true,
            posComprobanteDefault: true,
            posExigirCpeMedioPago: true,
            mediosPagoExtra: true,
            notaVentaFormatoConfig: true,
            facturaFormatoConfig: true,
            boletaFormatoConfig: true,
            mostrarQrSunat: true,
            mostrarMarcaSistema: true,
            creditoNotasSinVencimiento: true,
            notaCobranzaDetalle: true,
            adelantoConVoucher: true,
            agenciasPropiasActivo: true,
            productoDatosLogisticosPos: true,
            whatsappBotonesNota: true,
            filtrosFechaRapidos: true,
            fotosDespachoObligatorias: true,
            urlResenaNegocio: true,
            mensajeResena: true,
            mensajePedidoRecibido: true,
            mensajePedidoEnviado: true,
            // Usuario principal: el panel limita también a los demás admins.
            usuarioPrincipalId: true,
            mostrarUsuarioPdf: true,
            preciosSinIgv: true,
            nroOperacionUnico: true,
            preventaEnPedidos: true,
            envioPesoMedidas: true,
            formatoImpresionDefault: true,
            imprimirAutomatico: true,
            permitirFechaAnteriorEnSerie: true,
            directorTecnico: true,
            sunatClientId: true,
            // Del SIRE se expone lo no sensible: el id de cliente y el usuario
            // SOL. El secret y la clave SOL se leen solo para responder
            // `tieneSireClientSecret`/`tieneSireClaveSol` (ocultarSecretosEmpresa).
            sireClientId: true,
            sireClientSecret: true,
            sireUsuarioSol: true,
            sireClaveSol: true,
            // Sale como `tieneSunatClientSecret` (+ marcador para la app ya
            // publicada); nunca el valor.
            sunatClientSecret: true,
            whatsappProvider: true,
            whatsappApiToken: true,
            shalomEmail: true,
            shalomPassword: true,
            whatsappPhoneNumberId: true,
            whatsappBusinessId: true,
            whatsappActivo: true,
            ruc: true,
            fechaActivacion: true,
            fechaExpiracion: true,
            tipoEmpresa: true,
            // Precio mensual que el reseller le cobra a este cliente (si lo definió).
            // Se muestra en "Plan Actual → Precio" en vez del costo base del plan.
            precioClienteFinal: true,
            regimenTributario: true,
            rubroId: true,
            departamento: true,
            provincia: true,
            distrito: true,
            cuentasBancarias: {
              where: { activo: true },
              orderBy: { id: 'asc' },
              select: {
                banco: true,
                numeroCuenta: true,
                cci: true,
                titular: true,
                moneda: true,
                mostrarEnCotizacion: true,
              },
            },
            rubro: {
              select: {
                id: true,
                nombre: true,
                features: {
                  select: {
                    featureKey: true,
                    enabledByDefault: true,
                  },
                },
              },
            },
            plan: {
              select: {
                id: true,
                nombre: true,
                descripcion: true,
                costo: true,
                duracionDias: true,
                tipoFacturacion: true,
                esPrueba: true,
                tieneDeliveryGPS: true,
                tieneGestionLotes: true,
                tieneGestionProvisiones: true,
                features: {
                  select: {
                    featureKey: true,
                    enabled: true,
                  },
                },
                modulosAsignados: {
                  include: {
                    modulo: {
                      include: {
                        subModulos: {
                          where: { activo: true },
                          orderBy: { orden: 'asc' },
                        },
                      },
                    },
                  },
                },
              },
            },
            ubicacion: {
              select: {
                codigo: true,
                departamento: true,
                provincia: true,
                distrito: true,
              },
            },
            bancoNombre: true,
            numeroCuenta: true,
            cci: true,
            monedaCuenta: true,
            yapeNumero: true,
            yapeQrUrl: true,
            plinNumero: true,
            plinQrUrl: true,
            reseller: {
              select: {
                id: true,
                codigo: true,
                nombre: true,
                whiteLabelNombre: true,
                whiteLabelWebsite: true,
              },
            },
          },
        },
      },
    } as any);

    if (usuario?.permisos) {
      try {
        usuario.permisos = JSON.parse(usuario.permisos);
      } catch {
        usuario.permisos = [];
      }
    }

    if (usuario?.empresa) {
      if (usuario.empresa.plan?.features) {
        usuario.empresa.plan.features = Object.fromEntries(
          usuario.empresa.plan.features.map((feature: any) => [
            feature.featureKey,
            feature.enabled,
          ]),
        );
      }
      if (usuario.empresa.rubro?.features) {
        usuario.empresa.rubro.features = Object.fromEntries(
          usuario.empresa.rubro.features.map((feature: any) => [
            feature.featureKey,
            feature.enabledByDefault,
          ]),
        );
      }
      usuario.empresa.whatsappApiTokenConfigured = Boolean(
        usuario.empresa.whatsappApiToken,
      );
      delete usuario.empresa.whatsappApiToken;
      // Shalom Pro: exponer solo un booleano; nunca la contraseña.
      usuario.empresa.shalomConfigured = Boolean(
        usuario.empresa.shalomPassword,
      );
      delete usuario.empresa.shalomPassword;

      // QR de pago (Yape/Plin): el bucket es privado, así que se entregan
      // firmados para que puedan mostrarse (p. ej. en el formato de cotización).
      usuario.empresa.yapeQrUrl = await this.signIfS3(usuario.empresa.yapeQrUrl);
      usuario.empresa.plinQrUrl = await this.signIfS3(usuario.empresa.plinQrUrl);

      // Ningún secret sale de aquí: `tiene<Campo>` en su lugar.
      usuario.empresa = ocultarSecretosEmpresa(usuario.empresa);
    }

    return usuario;
  }

  /**
   * Si la URL apunta a nuestro bucket S3 (privado), devuelve una URL firmada
   * temporal para poder mostrar el recurso; en caso contrario la deja igual.
   */
  private async signIfS3(url?: string | null): Promise<string | null> {
    try {
      if (!url) return url ?? null;
      const idx = url.indexOf('amazonaws.com/');
      if (idx === -1) return url;
      const key = url.substring(idx + 'amazonaws.com/'.length);
      if (!key) return url;
      return (await this.s3Service.getSignedGetUrl(key, 3600)) || url;
    } catch {
      return url ?? null;
    }
  }

  async forgotPassword(
    email: string,
    brand?: string,
    origin?: string,
  ): Promise<void> {
    const user = await (this.prisma.usuario as any).findUnique({
      where: { email },
      include: { empresa: { select: { brand: true } } },
    });
    // Always return silently to avoid user enumeration
    if (!user) return;

    // DB es la fuente de verdad — empresa.brand tiene prioridad sobre lo que
    // envía el frontend, que depende del modo de arranque del dev server.
    const resolvedBrand =
      user.empresa?.brand || this.resolveBrandFromOrigin(origin) || brand;

    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes

    await (this.prisma.usuario as any).update({
      where: { id: user.id },
      data: {
        passwordResetToken: token,
        passwordResetExpires: expires,
      },
    });

    const resendKey =
      this.config.get<string>('RESEND_API_KEY') || process.env.RESEND_API_KEY;
    if (!resendKey) return;

    const defaultFromEmail =
      this.config.get<string>('RESEND_FROM_EMAIL') ||
      process.env.RESEND_FROM_EMAIL ||
      'noreply@vendify.pe';

    const brandConfigs: Record<
      string,
      {
        appName: string;
        fromEmail: string;
        frontendUrl: string;
        primaryColor: string;
        replyToEmail: string;
      }
    > = {
      // Sistema de marca única (Vendify). Los resellers white-label usan su
      // propia config vía el módulo branding; aquí solo la marca base.
      default: {
        appName: process.env.APP_BRAND_NAME || 'Vendify',
        fromEmail: defaultFromEmail,
        frontendUrl: 'https://app.vendify.pe',
        primaryColor: '#4F46E5',
        replyToEmail: 'ventas@vendify.pe',
      },
    };

    const cfg = brandConfigs[resolvedBrand?.toLowerCase() ?? ''] ?? {
      appName:
        this.config.get<string>('APP_NAME') ||
        process.env.APP_NAME ||
        'Vendify',
      fromEmail: defaultFromEmail,
      frontendUrl:
        this.config.get<string>('FRONTEND_URL') ||
        process.env.FRONTEND_URL ||
        'http://localhost:5173',
      primaryColor: '#4F46E5',
      replyToEmail:
        this.config.get<string>('RESEND_REPLY_TO_EMAIL') ||
        process.env.RESEND_REPLY_TO_EMAIL ||
        'ventas@vendify.pe',
    };

    const resetUrl = `${cfg.frontendUrl}/restablecer-contrasena?token=${token}`;

    const { Resend } = await import('resend');
    const { render } = await import('@react-email/components');
    const { RecuperacionPasswordEmail } = await import(
      './emails/RecuperacionPasswordEmail'
    );

    const html = await render(
      RecuperacionPasswordEmail({
        nombre: user.nombre,
        resetUrl,
        appName: cfg.appName,
        expiresInMinutes: 15,
        primaryColor: cfg.primaryColor,
      }) as any,
    );

    const resend = new Resend(resendKey);
    const { error } = await resend.emails.send({
      from: `${cfg.appName} <${cfg.fromEmail}>`,
      to: [email],
      subject: `🔐 Recupera tu contraseña — ${cfg.appName}`,
      html,
      replyTo: cfg.replyToEmail,
    });

    if (error) {
      this.logger.error(
        `Error enviando recuperación de contraseña (${cfg.appName})`,
        error,
      );
      throw new BadRequestException(
        'No se pudo enviar el correo de recuperación. Intenta nuevamente.',
      );
    }
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    if (String(newPassword ?? '').length < LARGO_MINIMO_CLAVE) {
      throw new BadRequestException(MENSAJE_CLAVE_CORTA);
    }
    const user = await (this.prisma.usuario as any).findFirst({
      where: {
        passwordResetToken: token,
        passwordResetExpires: { gt: new Date() },
      },
    });

    if (!user) {
      throw new BadRequestException(
        'El enlace de recuperación es inválido o ha expirado.',
      );
    }

    const hashed = await bcrypt.hash(newPassword, 10);

    await (this.prisma.usuario as any).update({
      where: { id: user.id },
      data: {
        password: hashed,
        passwordResetToken: null,
        passwordResetExpires: null,
        // Los access tokens ya emitidos dejan de valer (jwt.strategy compara `sv`).
        sesionVersion: { increment: 1 },
      },
    });

    // Invalidate all refresh tokens
    await this.prisma.refreshToken.deleteMany({
      where: { usuarioId: user.id },
    });
  }

  /**
   * "Cerrar todas las sesiones": sube la versión (mueren los access tokens) y
   * borra los refresh. También cae la sesión desde la que se pide.
   */
  async cerrarTodasLasSesiones(userId: number): Promise<void> {
    await this.prisma.usuario.update({
      where: { id: userId },
      data: { sesionVersion: { increment: 1 } },
    });
    await this.prisma.refreshToken.deleteMany({ where: { usuarioId: userId } });
  }

  /**
   * Después de que el usuario cambia SU contraseña (la versión ya subió): cierra
   * las demás sesiones y deja viva la que hizo el cambio.
   *
   * La web y la app publicadas no leen tokens de esta respuesta: siguen con su
   * access viejo, reciben 401 y renuevan con su refresh. Por eso el refresh de
   * la sesión actual (mismo `sid`) NO se borra. Una sesión anterior a `sid` no
   * se puede identificar: se le emite un par nuevo en la respuesta y, si el
   * cliente no lo guarda, tendrá que volver a entrar.
   */
  async renovarSesionTrasCambioDeClave(
    userId: number,
    actual: { sid?: string | null; sedeId?: number | null },
  ): Promise<{ accessToken: string; refreshToken: string }> {
    const user: any = await this.prisma.usuario.findUnique({
      where: { id: userId },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');

    const guardados = await this.prisma.refreshToken.findMany({
      where: { usuarioId: userId },
    });
    const propio = actual.sid
      ? guardados.find(
          (r) =>
            leerPayloadSinVerificar(r.token)?.sid === actual.sid &&
            r.expiresAt > new Date(),
        )
      : undefined;
    await this.prisma.refreshToken.deleteMany({
      where: { usuarioId: userId, ...(propio ? { id: { not: propio.id } } : {}) },
    });

    const sedeId = actual.sedeId ?? null;
    const sesion = claimsSesion(user, propio ? actual.sid : null);
    const payload: any = {
      sub: user.id,
      rol: user.rol as string,
      empresaId: user.empresaId ?? null,
      sistemaNegocio: user.sistemaNegocio ?? null,
      sistemaProducto: user.sistemaProducto ?? null,
    };
    if (sedeId) payload.sedeId = sedeId;
    const accessToken = await this.jwt.signAsync(
      { ...payload, typ: 'access', ...sesion },
      { expiresIn: this.accessExpiresInSec },
    );
    if (propio) return { accessToken, refreshToken: propio.token };

    const refreshToken = await this.jwt.signAsync(
      { sub: user.id, sedeId, typ: 'refresh', ...sesion },
      { expiresIn: this.refreshExpiresInSec },
    );
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);
    await this.prisma.refreshToken.create({
      data: { token: refreshToken, usuarioId: user.id, expiresAt },
    });
    return { accessToken, refreshToken };
  }
}
