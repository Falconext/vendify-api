import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  exigirPuedeTocarAlPrincipal,
  exigirSoloPrincipalLimitaAdmins,
} from './usuario-principal';
import { PrismaService } from '../prisma/prisma.service';
import * as bcrypt from 'bcrypt';
import { LARGO_MINIMO_CLAVE, MENSAJE_CLAVE_CORTA } from '../auth/token-sesion';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import {
  esAdmin,
  exigirPermisosQueTiene,
  exigirPuedeGestionar,
  parsearPermisos,
  sinCamposDelAdmin,
} from './usuario-delegado';

type Editor = { id?: number; rol?: string; permisos?: string[] };

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  private buildSistemaScope(actor?: {
    sistemaNegocio?: string | null;
    sistemaProducto?: string | null;
  }) {
    const where: any = {};
    if (actor?.sistemaNegocio) where.sistemaNegocio = actor.sistemaNegocio;
    if (actor?.sistemaProducto) where.sistemaProducto = actor.sistemaProducto;
    return where;
  }

  /**
   * En Vendify el token no trae los permisos: para el delegado se leen de la
   * base. A un admin no hace falta (puede otorgar cualquiera).
   */
  private async permisosDelEditor(editor?: Editor): Promise<string[] | undefined> {
    if (!editor || esAdmin(editor.rol)) return editor?.permisos;
    if (Array.isArray(editor.permisos)) return editor.permisos;
    if (!editor.id) return [];
    const fila = await this.prisma.usuario.findUnique({
      where: { id: editor.id },
      select: { permisos: true },
    });
    return parsearPermisos(fila?.permisos);
  }

  async create(
    dto: CreateUserDto,
    empresaIdFromToken: number,
    editor?: Editor,
  ) {
    if (editor && !esAdmin(editor.rol)) {
      exigirPermisosQueTiene(
        editor.rol,
        await this.permisosDelEditor(editor),
        dto.permisos,
      );
    }
    const {
      nombre,
      email,
      dni,
      celular,
      password,
      permisos,
      sedeIds,
      sedeDefaultId,
      subModuloIds,
    } = dto;

    if (sedeDefaultId && (!sedeIds || !sedeIds.includes(sedeDefaultId))) {
      throw new BadRequestException(
        'La sede por defecto debe estar entre las sedes asignadas',
      );
    }

    const existeEmail = await this.prisma.usuario.findUnique({
      where: { email },
    });
    if (existeEmail) throw new BadRequestException('El email ya está en uso');

    if (dni) {
      const existeDni = await this.prisma.usuario.findFirst({ where: { dni } });
      if (existeDni) throw new BadRequestException('El DNI ya está en uso');
    }

    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaIdFromToken },
      include: {
        plan: true,
        usuarios: { where: { estado: 'ACTIVO' } },
      },
    });
    if (!empresa) throw new NotFoundException('Empresa no encontrada');

    const maxUsuarios = empresa.plan.limiteUsuarios;
    const totalUsuariosActivos = empresa.usuarios.length;
    const usuariosIlimitados =
      maxUsuarios === null || maxUsuarios === undefined || maxUsuarios === 0;

    if (!usuariosIlimitados && totalUsuariosActivos >= maxUsuarios) {
      throw new ForbiddenException(
        `Has alcanzado el límite de ${maxUsuarios} usuarios permitidos por tu plan (${empresa.plan.nombre}), sube de plan para poder crear más usuarios`,
      );
    }

    const repartidorId =
      (await this.repartidorParaUsuario(empresaIdFromToken, dto.repartidorId)) ?? null;

    const hash = await bcrypt.hash(password, 10);

    const nuevo = await this.prisma.usuario.create({
      data: {
        nombre,
        email,
        dni: dni ?? '',
        celular: celular ?? '',
        password: hash,
        rol: 'USUARIO_EMPRESA',
        empresaId: empresaIdFromToken,
        permisos: permisos ? JSON.stringify(permisos) : null,
        comisionGlobal:
          dto.comisionGlobal !== undefined ? dto.comisionGlobal : null,
        comisionGlobalFija:
          dto.comisionGlobalFija !== undefined ? dto.comisionGlobalFija : null,
        comisionGlobalVenta:
          dto.comisionGlobalVenta !== undefined
            ? dto.comisionGlobalVenta
            : null,
        puedeAnularComprobantes: dto.puedeAnularComprobantes ?? false,
        bloquearDescuentos: dto.bloquearDescuentos ?? false,
        ocultarCodigosCourier: dto.ocultarCodigosCourier ?? false,
        ocultarPedidosConvertidos: dto.ocultarPedidosConvertidos ?? false,
        exigirNroOperacion: dto.exigirNroOperacion ?? false,
        sinPanelesDespacho: dto.sinPanelesDespacho ?? false,
        sinFechaRetroactiva: dto.sinFechaRetroactiva ?? false,
        soloImagenesProductos: dto.soloImagenesProductos ?? false,
        sedeId: sedeDefaultId || null,
        soloNotasPedido: dto.soloNotasPedido ?? false,
        inventarioSoloLectura: dto.inventarioSoloLectura ?? false,
        bloquearEstadoDespacho: dto.bloquearEstadoDespacho ?? false,
        datosCourierProtegidos: dto.datosCourierProtegidos ?? false,
        jefeReparto: dto.jefeReparto ?? false,
        repartidorId,
      },
      select: {
        id: true,
        nombre: true,
        email: true,
        dni: true,
        celular: true,
        rol: true,
        empresaId: true,
        permisos: true,
        estado: true,
        comisionGlobal: true,
        comisionGlobalFija: true,
        comisionGlobalVenta: true,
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
      },
    });

    // Asignar sedes si vienen
    if (sedeIds && sedeIds.length > 0) {
      await this.prisma.usuarioSede.createMany({
        data: sedeIds.map((sedeId) => ({
          usuarioId: nuevo.id,
          sedeId,
          puedeVender: !(dto.sedesSinVenta ?? []).includes(sedeId),
        })),
        skipDuplicates: true,
      });
    }

    // Asignar submódulos si vienen
    if (subModuloIds && subModuloIds.length > 0) {
      await this.prisma.usuarioSubModulo.createMany({
        data: subModuloIds.map((subModuloId) => ({
          usuarioId: nuevo.id,
          subModuloId,
        })),
        skipDuplicates: true,
      });
    }

    return nuevo;
  }

  /**
   * Reparto propio: el repartidor al que se liga un usuario (lo vuelve
   * motorizado). `undefined` = no se toca; `null` = se desvincula.
   *
   * Tiene que ser de la empresa y no estar ya ligado a otro usuario: un
   * repartidor con dos cuentas mezclaría las entregas de dos personas.
   */
  private async repartidorParaUsuario(
    empresaId: number,
    repartidorId: number | null | undefined,
    usuarioId?: number,
  ): Promise<number | null | undefined> {
    if (repartidorId === undefined) return undefined;
    if (repartidorId === null) return null;
    const repartidor = await this.prisma.repartidor.findFirst({
      where: { id: Number(repartidorId), empresaId },
      select: {
        id: true,
        nombre: true,
        usuario: { select: { id: true, nombre: true } },
      },
    });
    if (!repartidor) {
      throw new BadRequestException(
        'El repartidor elegido no existe en tu empresa.',
      );
    }
    if (repartidor.usuario && repartidor.usuario.id !== usuarioId) {
      throw new BadRequestException(
        `El repartidor ${repartidor.nombre} ya está vinculado al usuario ${repartidor.usuario.nombre}. Desvincúlalo primero.`,
      );
    }
    return repartidor.id;
  }

  async list(params: {
    empresaId: number;
    search?: string;
    page?: number;
    limit?: number;
    sort?: 'id' | 'nombre' | 'email';
    order?: 'asc' | 'desc';
  }) {
    const {
      empresaId,
      search,
      page = 1,
      limit = 10,
      sort = 'id',
      order = 'desc',
    } = params;

    const where: any = { empresaId };
    if (search) {
      where.OR = [
        { nombre: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { dni: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [total, items] = await this.prisma.$transaction([
      this.prisma.usuario.count({ where }),
      this.prisma.usuario.findMany({
        where,
        orderBy: { [sort]: order },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          nombre: true,
          email: true,
          dni: true,
          celular: true,
          rol: true,
          empresaId: true,
          estado: true,
          permisos: true,
          comisionGlobal: true,
          comisionGlobalFija: true,
          comisionGlobalVenta: true,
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
          sedesAsignadas: {
            select: {
              puedeVender: true,
              sede: {
                select: {
                  id: true,
                  nombre: true,
                  codigo: true,
                  esPrincipal: true,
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
                },
              },
            },
          },
        },
      }),
    ]);

    // Aplanar sedes y submódulos asignados
    const itemsConSedes = items.map((u) => ({
      ...u,
      sedes: (u.sedesAsignadas || []).map((us: any) => ({ ...us.sede, puedeVender: us.puedeVender })),
      sedesAsignadas: undefined,
      subModulos: (u.subModulosAsignados || []).map((us: any) => us.subModulo),
      subModulosAsignados: undefined,
    }));

    return { total, page, limit, items: itemsConSedes };
  }

  /**
   * Lista reducida de usuarios para los filtros de vendedor (panel de ventas,
   * comprobantes, finanzas): solo quién es, sin permisos, DNI, celular ni
   * comisiones. Es lo que recibe quien ve las ventas de todos pero no tiene el
   * módulo "Usuarios" (PUNTO FERRETERO 10-12: Julia, administradora con
   * módulos limitados, veía "Error al cargar usuarios" en el panel).
   */
  async directorio(params: {
    empresaId: number;
    search?: string;
    page?: number;
    limit?: number;
    sort?: 'id' | 'nombre' | 'email';
    order?: 'asc' | 'desc';
  }) {
    const { empresaId, search, page = 1, limit = 10, sort = 'id', order = 'desc' } = params;
    const where: any = { empresaId };
    if (search) {
      where.OR = [
        { nombre: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ];
    }
    const [total, items] = await this.prisma.$transaction([
      this.prisma.usuario.count({ where }),
      this.prisma.usuario.findMany({
        where,
        orderBy: { [sort]: order },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          nombre: true,
          email: true,
          rol: true,
          estado: true,
          sedeId: true,
          sedesAsignadas: {
            select: { puedeVender: true, sede: { select: { id: true, nombre: true, codigo: true, esPrincipal: true } } },
          },
        },
      }),
    ]);
    const activos = await this.prisma.usuario.count({ where: { empresaId, estado: 'ACTIVO' } });
    return {
      total,
      activos,
      page,
      limit,
      items: items.map(({ sedesAsignadas, ...u }) => ({
        ...u,
        sedes: (sedesAsignadas || []).map((us: any) => ({ ...us.sede, puedeVender: us.puedeVender })),
      })),
    };
  }

  /** Usuario principal de la empresa (null si no tiene uno marcado). */
  private async principalDe(empresaId: number): Promise<number | null> {
    const e = await this.prisma.empresa.findUnique({ where: { id: empresaId }, select: { usuarioPrincipalId: true } });
    return e?.usuarioPrincipalId ?? null;
  }

  async changeState(
    id: number,
    estado: 'ACTIVO' | 'INACTIVO',
    empresaId: number,
    editorRol?: string,
    editorId?: number,
  ) {
    const exists = await this.prisma.usuario.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException('Usuario no encontrado');
    if (exists.empresaId !== empresaId)
      throw new ForbiddenException('Empresa no identificada');
    exigirPuedeGestionar(editorRol, exists.rol);
    exigirPuedeTocarAlPrincipal(editorId, exists.id, await this.principalDe(empresaId));
    return this.prisma.usuario.update({ where: { id }, data: { estado } });
  }

  async update(dtoPedido: UpdateUserDto, empresaId: number, editor?: Editor) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: dtoPedido.id },
    });
    if (!usuario) throw new NotFoundException('Usuario no encontrado');
    if (usuario.empresaId !== empresaId)
      throw new ForbiddenException('Empresa no identificada');
    exigirPuedeGestionar(editor?.rol, usuario.rol);
    const principalId = await this.principalDe(empresaId);
    exigirPuedeTocarAlPrincipal(editor?.id, usuario.id, principalId);
    exigirSoloPrincipalLimitaAdmins(editor?.id, usuario.rol, principalId, dtoPedido);
    const dto = sinCamposDelAdmin(
      editor?.rol,
      editor?.id,
      usuario.id,
      dtoPedido,
    );
    if (editor && !esAdmin(editor.rol)) {
      exigirPermisosQueTiene(
        editor.rol,
        await this.permisosDelEditor(editor),
        dto.permisos,
        parsearPermisos(usuario.permisos),
      );
    }

    const {
      id,
      nombre,
      email,
      dni,
      celular,
      password,
      permisos,
      sedeIds,
      sedeDefaultId,
      subModuloIds,
      comisionGlobal,
      comisionGlobalFija,
      comisionGlobalVenta,
    } = dto;

    if (sedeDefaultId) {
      const sedeIdsEfectivos =
        sedeIds !== undefined
          ? sedeIds
          : (
              await this.prisma.usuarioSede.findMany({
                where: { usuarioId: id },
                select: { sedeId: true },
              })
            ).map((us) => us.sedeId);
      if (!sedeIdsEfectivos.includes(sedeDefaultId)) {
        throw new BadRequestException(
          'La sede por defecto debe estar entre las sedes asignadas',
        );
      }
    }

    // Solo se cambia la contraseña si viene una nueva no vacía; si no, se deja igual.
    const nuevaPasswordHash =
      typeof password === 'string' && password.trim() !== ''
        ? await bcrypt.hash(password, 10)
        : undefined;

    const repartidorId = await this.repartidorParaUsuario(
      empresaId,
      dto.repartidorId,
      id,
    );

    if (nuevaPasswordHash) {
      await this.prisma.refreshToken.deleteMany({ where: { usuarioId: id } });
    }
    const updated = await this.prisma.usuario.update({
      where: { id },
      data: {
        nombre,
        email,
        dni,
        celular,
        // Clave nueva puesta por un administrador: las sesiones abiertas de
        // ese usuario dejan de valer (ver jwt.strategy y token-sesion.ts).
        ...(nuevaPasswordHash
          ? { password: nuevaPasswordHash, sesionVersion: { increment: 1 } }
          : {}),
        permisos: permisos ? JSON.stringify(permisos) : undefined,
        comisionGlobal:
          comisionGlobal !== undefined ? comisionGlobal : undefined,
        comisionGlobalFija:
          comisionGlobalFija !== undefined ? comisionGlobalFija : undefined,
        comisionGlobalVenta:
          comisionGlobalVenta !== undefined ? comisionGlobalVenta : undefined,
        puedeAnularComprobantes: dto.puedeAnularComprobantes,
        bloquearDescuentos: dto.bloquearDescuentos,
        ocultarCodigosCourier: dto.ocultarCodigosCourier,
        ocultarPedidosConvertidos: dto.ocultarPedidosConvertidos,
        exigirNroOperacion: dto.exigirNroOperacion,
        sinPanelesDespacho: dto.sinPanelesDespacho,
        sinFechaRetroactiva: dto.sinFechaRetroactiva,
        soloImagenesProductos: dto.soloImagenesProductos,
        sedeId: sedeDefaultId !== undefined ? sedeDefaultId || null : undefined,
        soloNotasPedido: dto.soloNotasPedido,
        inventarioSoloLectura: dto.inventarioSoloLectura,
        bloquearEstadoDespacho: dto.bloquearEstadoDespacho,
        datosCourierProtegidos: dto.datosCourierProtegidos,
        jefeReparto: dto.jefeReparto,
        repartidorId,
      },
      select: {
        id: true,
        nombre: true,
        email: true,
        dni: true,
        celular: true,
        rol: true,
        empresaId: true,
        permisos: true,
        estado: true,
        comisionGlobal: true,
        comisionGlobalFija: true,
        comisionGlobalVenta: true,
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
      },
    });

    // Sincronizar sedes si vienen
    if (sedeIds !== undefined) {
      // Sin `sedesSinVenta` en el body (cliente viejo, app) se conserva lo
      // que había: reasignar sedes no debe volver a habilitar la venta.
      const sinVenta =
        dto.sedesSinVenta ??
        (
          await this.prisma.usuarioSede.findMany({
            where: { usuarioId: id, puedeVender: false },
            select: { sedeId: true },
          })
        ).map((us) => us.sedeId);
      await this.prisma.usuarioSede.deleteMany({ where: { usuarioId: id } });
      if (sedeIds.length > 0) {
        await this.prisma.usuarioSede.createMany({
          data: sedeIds.map((sedeId) => ({
            usuarioId: id,
            sedeId,
            puedeVender: !sinVenta.includes(sedeId),
          })),
          skipDuplicates: true,
        });
      }
      // Si la sede por defecto actual quedó fuera del nuevo set de sedes
      // asignadas (y esta llamada no mandó un nuevo default explícito), se
      // limpia para no dejar un default apuntando a una sede ya no asignada.
      if (
        sedeDefaultId === undefined &&
        usuario.sedeId != null &&
        !sedeIds.includes(usuario.sedeId)
      ) {
        await this.prisma.usuario.update({
          where: { id },
          data: { sedeId: null },
        });
      }
    } else if (dto.sedesSinVenta !== undefined) {
      await this.prisma.usuarioSede.updateMany({
        where: { usuarioId: id },
        data: { puedeVender: true },
      });
      await this.prisma.usuarioSede.updateMany({
        where: { usuarioId: id, sedeId: { in: dto.sedesSinVenta } },
        data: { puedeVender: false },
      });
    }

    // Sincronizar submódulos si vienen
    if (subModuloIds !== undefined) {
      await this.prisma.usuarioSubModulo.deleteMany({
        where: { usuarioId: id },
      });
      if (subModuloIds.length > 0) {
        await this.prisma.usuarioSubModulo.createMany({
          data: subModuloIds.map((subModuloId) => ({
            usuarioId: id,
            subModuloId,
          })),
          skipDuplicates: true,
        });
      }
    }

    const updatedConRelaciones = await this.prisma.usuario.findUnique({
      where: { id },
      select: {
        id: true,
        nombre: true,
        email: true,
        dni: true,
        celular: true,
        rol: true,
        empresaId: true,
        permisos: true,
        estado: true,
        comisionGlobal: true,
        comisionGlobalFija: true,
        comisionGlobalVenta: true,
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
        sedesAsignadas: {
          select: {
            puedeVender: true,
            sede: {
              select: {
                id: true,
                nombre: true,
                codigo: true,
                esPrincipal: true,
              },
            },
          },
        },
        subModulosAsignados: {
          select: {
            subModulo: {
              select: { id: true, codigo: true, nombre: true, moduloId: true },
            },
          },
        },
      },
    });

    return {
      ...updatedConRelaciones,
      sedes: (updatedConRelaciones?.sedesAsignadas || []).map((us) => ({ ...us.sede, puedeVender: us.puedeVender })),
      sedesAsignadas: undefined,
      subModulos: (updatedConRelaciones?.subModulosAsignados || []).map(
        (us) => us.subModulo,
      ),
      subModulosAsignados: undefined,
    };
  }

  async me(userId: number) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: userId },
      select: {
        id: true,
        nombre: true,
        email: true,
        dni: true,
        celular: true,
        rol: true,
        empresaId: true,
        permisos: true,
        estado: true,
      },
    });
    if (!usuario) throw new NotFoundException('Usuario no encontrado');
    return usuario;
  }

  async editProfile(
    userId: number,
    data: {
      nombre?: string;
      email?: string;
      dni?: string;
      celular?: string;
      telefono?: string;
    },
  ) {
    const usuario = await this.prisma.usuario.update({
      where: { id: userId },
      data,
      select: {
        id: true,
        nombre: true,
        email: true,
        dni: true,
        celular: true,
        telefono: true,
        rol: true,
        empresaId: true,
      },
    });
    return usuario;
  }

  async changePassword(userId: number, actual: string, nueva: string) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: userId },
    });
    if (!usuario) throw new NotFoundException('Usuario no encontrado');

    const ok = await bcrypt.compare(actual, usuario.password);
    if (!ok) throw new BadRequestException('Contraseña actual incorrecta');
    // Solo se exige a la contraseña NUEVA; la actual puede ser más corta.
    if (String(nueva ?? '').length < LARGO_MINIMO_CLAVE) {
      throw new BadRequestException(MENSAJE_CLAVE_CORTA);
    }

    const hash = await bcrypt.hash(nueva, 10);
    // Subir la versión invalida los access tokens ya emitidos; el controlador
    // cierra las otras sesiones y renueva la actual (auth.service).
    await this.prisma.usuario.update({
      where: { id: userId },
      data: { password: hash, sesionVersion: { increment: 1 } },
    });
    return { message: 'Contraseña actualizada correctamente' };
  }

  // ─── ADMIN_SISTEMA: Gestión de usuarios del sistema ──────────────────────────

  async listSistema(
    params: { search?: string; page?: number; limit?: number },
    actorScope?: {
      sistemaNegocio?: string | null;
      sistemaProducto?: string | null;
    },
  ) {
    const { search, page = 1, limit = 50 } = params;
    const where: any = {
      rol: 'ADMIN_SISTEMA',
      ...this.buildSistemaScope(actorScope),
    };
    if (search) {
      where.OR = [
        { nombre: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { dni: { contains: search, mode: 'insensitive' } },
      ];
    }
    const [total, items] = await this.prisma.$transaction([
      this.prisma.usuario.count({ where }),
      this.prisma.usuario.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          nombre: true,
          email: true,
          dni: true,
          celular: true,
          rol: true,
          estado: true,
          sistemaNegocio: true,
          sistemaProducto: true,
        },
      }),
    ]);
    return { total, page, limit, items };
  }

  async createSistema(
    dto: CreateUserDto & { sistemaNegocio?: string; sistemaProducto?: string },
    actorScope?: {
      sistemaNegocio?: string | null;
      sistemaProducto?: string | null;
    },
  ) {
    const {
      nombre,
      email,
      dni,
      celular,
      password,
      sistemaNegocio,
      sistemaProducto,
    } = dto;

    const existeEmail = await this.prisma.usuario.findUnique({
      where: { email },
    });
    if (existeEmail) throw new BadRequestException('El email ya está en uso');

    if (dni) {
      const existeDni = await this.prisma.usuario.findFirst({ where: { dni } });
      if (existeDni) throw new BadRequestException('El DNI ya está en uso');
    }

    const hash = await bcrypt.hash(password, 10);

    const sistemaNegocioFinal =
      actorScope?.sistemaNegocio ?? sistemaNegocio ?? null;
    const sistemaProductoFinal =
      actorScope?.sistemaProducto ?? sistemaProducto ?? null;

    return this.prisma.usuario.create({
      data: {
        nombre,
        email,
        dni: dni ?? '',
        celular: celular ?? '',
        password: hash,
        rol: 'ADMIN_SISTEMA',
        sistemaNegocio: sistemaNegocioFinal,
        sistemaProducto: sistemaProductoFinal,
      },
      select: {
        id: true,
        nombre: true,
        email: true,
        dni: true,
        celular: true,
        rol: true,
        estado: true,
        sistemaNegocio: true,
        sistemaProducto: true,
      },
    });
  }

  async updateSistema(
    id: number,
    data: Partial<{
      nombre: string;
      email: string;
      dni: string;
      celular: string;
      password: string;
      sistemaNegocio: string | null;
      sistemaProducto: string | null;
    }>,
    actorScope?: {
      sistemaNegocio?: string | null;
      sistemaProducto?: string | null;
    },
  ) {
    const usuario = await this.prisma.usuario.findFirst({
      where: {
        id,
        rol: 'ADMIN_SISTEMA',
        ...this.buildSistemaScope(actorScope),
      },
    });
    if (!usuario) throw new NotFoundException('Administrador no encontrado');

    const nuevaPasswordHash =
      typeof data.password === 'string' && data.password.trim() !== ''
        ? await bcrypt.hash(data.password, 10)
        : undefined;

    const sistemaNegocioFinal =
      actorScope?.sistemaNegocio !== undefined
        ? actorScope.sistemaNegocio
        : data.sistemaNegocio;
    const sistemaProductoFinal =
      actorScope?.sistemaProducto !== undefined
        ? actorScope.sistemaProducto
        : data.sistemaProducto;

    if (nuevaPasswordHash) {
      await this.prisma.refreshToken.deleteMany({ where: { usuarioId: id } });
    }
    return this.prisma.usuario.update({
      where: { id },
      data: {
        nombre: data.nombre,
        email: data.email,
        dni: data.dni,
        celular: data.celular,
        ...(nuevaPasswordHash
          ? { password: nuevaPasswordHash, sesionVersion: { increment: 1 } }
          : {}),
        ...(sistemaNegocioFinal !== undefined
          ? { sistemaNegocio: sistemaNegocioFinal }
          : {}),
        ...(sistemaProductoFinal !== undefined
          ? { sistemaProducto: sistemaProductoFinal }
          : {}),
      },
      select: {
        id: true,
        nombre: true,
        email: true,
        dni: true,
        celular: true,
        rol: true,
        estado: true,
        sistemaNegocio: true,
        sistemaProducto: true,
      },
    });
  }

  async changeStateSistema(
    id: number,
    estado: 'ACTIVO' | 'INACTIVO',
    actorScope?: {
      sistemaNegocio?: string | null;
      sistemaProducto?: string | null;
    },
  ) {
    const usuario = await this.prisma.usuario.findFirst({
      where: {
        id,
        rol: 'ADMIN_SISTEMA',
        ...this.buildSistemaScope(actorScope),
      },
      select: { id: true },
    });
    if (!usuario) throw new NotFoundException('Administrador no encontrado');
    return this.prisma.usuario.update({ where: { id }, data: { estado } });
  }

  async deleteSistema(
    id: number,
    actorScope?: {
      sistemaNegocio?: string | null;
      sistemaProducto?: string | null;
    },
  ) {
    const usuario = await this.prisma.usuario.findFirst({
      where: {
        id,
        rol: 'ADMIN_SISTEMA',
        ...this.buildSistemaScope(actorScope),
      },
    });
    if (!usuario) throw new NotFoundException('Administrador no encontrado');
    return this.prisma.usuario.update({
      where: { id },
      data: { estado: 'INACTIVO' },
      select: { id: true, nombre: true, estado: true },
    });
  }

  async getRankingVendedores(params: {
    empresaId: number;
    fechaInicio: string;
    fechaFin: string;
    sedeId?: number;
  }) {
    const { empresaId, fechaInicio, fechaFin, sedeId } = params;

    const baseWhere: any = {
      empresaId,
      tipoDoc: { in: ['01', '03'] },
      estadoEnvioSunat: { not: 'ANULADO' },
      usuarioId: { not: null },
      ...(sedeId ? { sedeId } : {}),
    };

    const inicio = new Date(`${fechaInicio}T00:00:00-05:00`);
    const fin = new Date(`${fechaFin}T23:59:59-05:00`);
    const duracionMs = fin.getTime() - inicio.getTime();
    const prevFin = new Date(inicio.getTime() - 1);
    const prevInicio = new Date(inicio.getTime() - duracionMs - 1);

    const [grouped, prevGrouped] = await Promise.all([
      this.prisma.comprobante.groupBy({
        by: ['usuarioId'],
        where: { ...baseWhere, fechaEmision: { gte: inicio, lte: fin } },
        _sum: { mtoImpVenta: true },
        _count: { id: true },
        orderBy: { _sum: { mtoImpVenta: 'desc' } },
      }),
      this.prisma.comprobante.groupBy({
        by: ['usuarioId'],
        where: {
          ...baseWhere,
          fechaEmision: { gte: prevInicio, lte: prevFin },
        },
        _sum: { mtoImpVenta: true },
      }),
    ]);

    const userIds = grouped.map((g) => g.usuarioId).filter(Boolean) as number[];
    const usuarios = await this.prisma.usuario.findMany({
      where: { id: { in: userIds } },
      select: { id: true, nombre: true, email: true, rol: true },
    });

    const prevMap = new Map(
      prevGrouped.map((g) => [g.usuarioId, Number(g._sum.mtoImpVenta || 0)]),
    );
    const usuarioMap = new Map(usuarios.map((u) => [u.id, u]));

    return grouped.map((g, idx) => {
      const totalActual = Number(g._sum.mtoImpVenta || 0);
      const totalAnterior = prevMap.get(g.usuarioId) || 0;
      const count = g._count.id;
      const crecimientoPct =
        totalAnterior > 0
          ? Number(
              (((totalActual - totalAnterior) / totalAnterior) * 100).toFixed(
                1,
              ),
            )
          : null;
      return {
        posicion: idx + 1,
        usuario: usuarioMap.get(g.usuarioId!) ?? null,
        totalVentas: Number(totalActual.toFixed(2)),
        numComprobantes: count,
        ticketPromedio:
          count > 0 ? Number((totalActual / count).toFixed(2)) : 0,
        totalVentasPeriodoAnterior: Number(totalAnterior.toFixed(2)),
        crecimientoPct,
      };
    });
  }

  async getDetalleVendedor(params: {
    empresaId: number;
    usuarioId: number;
    fechaInicio: string;
    fechaFin: string;
  }) {
    const { empresaId, usuarioId, fechaInicio, fechaFin } = params;

    const [usuario, comprobantes] = await Promise.all([
      this.prisma.usuario.findFirst({
        where: { id: usuarioId, empresaId },
        select: { id: true, nombre: true, email: true, rol: true },
      }),
      this.prisma.comprobante.findMany({
        where: {
          empresaId,
          usuarioId,
          tipoDoc: { in: ['01', '03'] },
          estadoEnvioSunat: { not: 'ANULADO' },
          fechaEmision: {
            gte: new Date(`${fechaInicio}T00:00:00-05:00`),
            lte: new Date(`${fechaFin}T23:59:59-05:00`),
          },
        },
        include: {
          cliente: { select: { nombre: true } },
          detalles: {
            select: {
              productoId: true,
              descripcion: true,
              cantidad: true,
              mtoValorVenta: true,
              igv: true,
            },
          },
        },
        orderBy: { fechaEmision: 'desc' },
      }),
    ]);

    if (!usuario) throw new NotFoundException('Vendedor no encontrado');

    // Agrupar por día para el gráfico
    const byDay: Record<string, number> = {};
    for (const c of comprobantes) {
      const d = new Date(c.fechaEmision);
      const peruDate = new Date(d.getTime() - 5 * 60 * 60 * 1000);
      const day = peruDate.toISOString().split('T')[0];
      byDay[day] = (byDay[day] || 0) + Number(c.mtoImpVenta);
    }

    const chartData = Object.entries(byDay)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([fecha, total]) => ({ fecha, total: Number(total.toFixed(2)) }));

    // Agregar productos vendidos por este vendedor en el período (para decidir campañas)
    const productosMap = new Map<
      string,
      {
        productoId: number | null;
        descripcion: string;
        cantidad: number;
        monto: number;
      }
    >();
    for (const c of comprobantes) {
      for (const d of (c as any).detalles ?? []) {
        const key = d.productoId ? `p:${d.productoId}` : `d:${d.descripcion}`;
        const actual = productosMap.get(key) ?? {
          productoId: d.productoId ?? null,
          descripcion: d.descripcion,
          cantidad: 0,
          monto: 0,
        };
        actual.cantidad += Number(d.cantidad || 0);
        actual.monto += Number(d.mtoValorVenta || 0) + Number(d.igv || 0);
        productosMap.set(key, actual);
      }
    }
    const productos = Array.from(productosMap.values())
      .map((p) => ({
        ...p,
        cantidad: Number(p.cantidad.toFixed(2)),
        monto: Number(p.monto.toFixed(2)),
      }))
      .sort((a, b) => b.cantidad - a.cantidad);

    return {
      usuario,
      chartData,
      productos,
      comprobantes: comprobantes.map((c) => ({
        id: c.id,
        serie: c.serie,
        correlativo: c.correlativo,
        tipoDoc: c.tipoDoc,
        fechaEmision: c.fechaEmision,
        clienteNombre: (c as any).cliente?.nombre ?? '-',
        total: Number(c.mtoImpVenta.toFixed(2)),
        estadoEnvioSunat: c.estadoEnvioSunat,
      })),
    };
  }
}
