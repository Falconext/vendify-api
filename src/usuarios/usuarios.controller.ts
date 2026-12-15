import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Optional,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { UsersService } from './usuarios.service';
import { AuthService } from '../auth/auth.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { cumplePermiso } from '../common/guards/permissions.guard';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ListUsersDto } from './dto/list-users.dto';
import { ChangeStateDto } from './dto/change-state.dto';
import { EditProfileDto } from './dto/edit-profile.dto';
import type { Response } from 'express';
import { User } from '../common/decorators/user.decorator';
import { Auditar } from '../auditoria/auditar.decorator';
import { AUD } from '../auditoria/reglas';
import { ExportarTablaService } from '../common/export/exportar-tabla.service';
import { enviarArchivo, formatoDeExport } from '../common/export/exportar-tabla';
import { tablaRankingVendedores } from './exporte-ranking-vendedores';

@UseGuards(JwtAuthGuard)
@Controller('usuario')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly exportes: ExportarTablaService,
    // Opcional: los specs arman el controlador sin AuthService.
    @Optional() private readonly authService?: AuthService,
  ) {}

  /**
   * Anti-escalada para `puedeAnularComprobantes`: es un poder reservado al
   * admin, así que solo ADMIN_EMPRESA/ADMIN_SISTEMA puede otorgarlo o
   * quitarlo. Un USUARIO_EMPRESA que gestiona usuarios no puede dárselo a
   * nadie — ni a sí mismo. Se ignora el campo en vez de rechazar todo el
   * request, para que editar nombre/sedes de un usuario que ya lo tiene siga
   * funcionando.
   */
  private soloAdminOtorgaAnular(user: any, body: any) {
    const esAdmin =
      user?.rol === 'ADMIN_EMPRESA' || user?.rol === 'ADMIN_SISTEMA';
    if (!esAdmin && body && 'puedeAnularComprobantes' in body) {
      delete body.puedeAnularComprobantes;
    }
    // Igual con las restricciones: un usuario que gestiona usuarios no puede
    // quitárselas a sí mismo.
    if (!esAdmin && body) {
      delete body.soloImagenesProductos;
      delete body.ocultarCodigosCourier;
      delete body.ocultarPedidosConvertidos;
      delete body.exigirNroOperacion;
      delete body.sinPanelesDespacho;
      delete body.sinFechaRetroactiva;
      delete body.sedesSinVenta;
      // Las de la vendedora tampoco (restricciones-vendedor.ts).
      delete body.soloNotasPedido;
      delete body.inventarioSoloLectura;
      delete body.bloquearEstadoDespacho;
      delete body.datosCourierProtegidos;
      // Reparto propio: quién es jefe y quién es motorizado lo decide el admin.
      delete body.jefeReparto;
      delete body.repartidorId;
    }
  }

  @Post()
  @Auditar(AUD.usuarioCrear)
  async crear(
    @Body() dto: CreateUserDto,
    @User() user: any,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.soloAdminOtorgaAnular(user, dto);
    const empresaId = user.empresaId;
    const nuevo = await this.usersService.create(dto, empresaId, user);
    res.locals.message = 'Usuario creado exitosamente';
    return nuevo;
  }

  @Get()
  async listar(
    @User() user: any,
    @Query() query: ListUsersDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const empresaId = user.empresaId;
    // Sin el módulo "Usuarios" no se entrega la ficha completa (permisos, DNI,
    // celular, comisiones): solo la lista reducida que usan los filtros de
    // vendedor del panel de ventas, comprobantes y finanzas.
    if (!cumplePermiso(user, ['usuarios'])) {
      const directorio = await this.usersService.directorio({
        empresaId,
        search: query.search,
        page: query.page,
        limit: query.limit,
        sort: query.sort,
        order: query.order,
      });
      res.locals.message = 'Usuarios listados correctamente';
      return directorio;
    }
    const resultado = await this.usersService.list({
      empresaId,
      search: query.search,
      page: query.page,
      limit: query.limit,
      sort: query.sort,
      order: query.order,
    });
    res.locals.message = 'Usuarios listados correctamente';
    return resultado;
  }

  @Patch(':id/estado')
  @Auditar(AUD.usuarioEstado)
  async cambiarEstado(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ChangeStateDto,
    @User() user: any,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.usersService.changeState(
      id,
      dto.estado,
      user.empresaId,
      user?.rol,
      user?.id ?? user?.sub,
    );
    res.locals.message = `Usuario ${dto.estado === 'ACTIVO' ? 'activado' : 'desactivado'} correctamente`;
    return result;
  }

  @Put(':id')
  @Auditar(AUD.usuarioEditar)
  async editar(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Omit<UpdateUserDto, 'id'>,
    @User() user: any,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.soloAdminOtorgaAnular(user, body);
    const empresaId = user.empresaId;
    const dto: UpdateUserDto = { id, ...body } as UpdateUserDto;
    const usuario = await this.usersService.update(dto, empresaId, user);
    res.locals.message = 'Usuario editado correctamente';
    return usuario;
  }

  @Get('me')
  async verMiPerfil(
    @User() user: any,
    @Res({ passthrough: true }) res: Response,
  ) {
    const usuario = await this.usersService.me(user.id ?? user.sub);
    res.locals.message = 'Perfil obtenido correctamente';
    return usuario;
  }

  @Patch('me')
  async editarMiPerfil(
    @User() user: any,
    @Body() dto: EditProfileDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const usuario = await this.usersService.editProfile(
      user.id ?? user.sub,
      dto,
    );
    res.locals.message = 'Perfil actualizado correctamente';
    return usuario;
  }

  @Patch('password')
  @Auditar(AUD.usuarioPasswordPropia)
  async cambiarPassword(
    @User() user: any,
    @Body() body: { actual: string; nueva: string },
    @Res({ passthrough: true }) res: Response,
    @Headers('x-client') xClient?: string,
  ) {
    const result = await this.usersService.changePassword(
      user.id ?? user.sub,
      body.actual,
      body.nueva,
    );
    // La clave nueva cierra las demás sesiones; la que hizo el cambio sigue y
    // recibe tokens nuevos (el cliente que no los lea renueva con su refresh).
    const tokens = await this.authService?.renovarSesionTrasCambioDeClave(
      user.id ?? user.sub,
      { sid: user.sid, sedeId: user.sedeId },
    );
    res.locals.message = result.message;
    return { result, ...(tokens ?? {}) };
  }

  // ─── ADMIN_SISTEMA: Gestión de usuarios del sistema ──────────────────────────

  @UseGuards(RolesGuard)
  @Roles('ADMIN_SISTEMA')
  @Get('sistema')
  async listarSistema(
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @User() user?: any,
  ) {
    return this.usersService.listSistema(
      { search, page: Number(page) || 1, limit: Number(limit) || 50 },
      {
        sistemaNegocio: user?.sistemaNegocio ?? null,
        sistemaProducto: user?.sistemaProducto ?? null,
      },
    );
  }

  @UseGuards(RolesGuard)
  @Roles('ADMIN_SISTEMA')
  @Post('sistema')
  async crearSistema(
    @Body() dto: CreateUserDto,
    @User() user: any,
    @Res({ passthrough: true }) res: Response,
  ) {
    const nuevo = await this.usersService.createSistema(dto, {
      sistemaNegocio: user?.sistemaNegocio ?? null,
      sistemaProducto: user?.sistemaProducto ?? null,
    });
    res.locals.message = 'Administrador creado exitosamente';
    return nuevo;
  }

  @UseGuards(RolesGuard)
  @Roles('ADMIN_SISTEMA')
  @Put('sistema/:id')
  async editarSistema(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Omit<UpdateUserDto, 'id'>,
    @User() user: any,
    @Res({ passthrough: true }) res: Response,
  ) {
    const usuario = await this.usersService.updateSistema(id, body, {
      sistemaNegocio: user?.sistemaNegocio ?? null,
      sistemaProducto: user?.sistemaProducto ?? null,
    });
    res.locals.message = 'Administrador actualizado correctamente';
    return usuario;
  }

  @UseGuards(RolesGuard)
  @Roles('ADMIN_SISTEMA')
  @Patch('sistema/:id/estado')
  async cambiarEstadoSistema(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ChangeStateDto,
    @User() user: any,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.usersService.changeStateSistema(id, dto.estado, {
      sistemaNegocio: user?.sistemaNegocio ?? null,
      sistemaProducto: user?.sistemaProducto ?? null,
    });
    res.locals.message = `Administrador ${dto.estado === 'ACTIVO' ? 'activado' : 'desactivado'} correctamente`;
    return result;
  }

  @UseGuards(RolesGuard)
  @Roles('ADMIN_SISTEMA')
  @Delete('sistema/:id')
  async eliminarSistema(
    @Param('id', ParseIntPipe) id: number,
    @User() user: any,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.usersService.deleteSistema(id, {
      sistemaNegocio: user?.sistemaNegocio ?? null,
      sistemaProducto: user?.sistemaProducto ?? null,
    });
    res.locals.message = 'Administrador eliminado correctamente';
    return result;
  }

  @UseGuards(RolesGuard)
  @Roles('ADMIN_EMPRESA')
  @Get('ranking-vendedores')
  async rankingVendedores(
    @User() user: any,
    @Query('fechaInicio') fechaInicio: string,
    @Query('fechaFin') fechaFin: string,
    @Query('sedeId') sedeId?: string,
  ) {
    if (
      !fechaInicio ||
      !fechaFin ||
      Number.isNaN(Date.parse(fechaInicio)) ||
      Number.isNaN(Date.parse(fechaFin))
    ) {
      throw new BadRequestException(
        'fechaInicio y fechaFin son requeridas (formato YYYY-MM-DD)',
      );
    }
    return this.usersService.getRankingVendedores({
      empresaId: user.empresaId,
      fechaInicio,
      fechaFin,
      sedeId: sedeId ? Number(sedeId) : undefined,
    });
  }

  /**
   * Excel / PDF del ranking con los filtros de la pantalla (rango, sede y el
   * buscador de vendedor). Va antes de `ranking-vendedores/:id` para que
   * "exportar" no se lea como un id.
   */
  @UseGuards(RolesGuard)
  @Roles('ADMIN_EMPRESA')
  @Get('ranking-vendedores/exportar')
  async exportarRankingVendedores(
    @User() user: any,
    @Res() res: Response,
    @Query('fechaInicio') fechaInicio: string,
    @Query('fechaFin') fechaFin: string,
    @Query('sedeId') sedeId?: string,
    @Query('buscar') buscar?: string,
    @Query('formato') formato?: string,
  ) {
    const ranking = await this.rankingVendedores(user, fechaInicio, fechaFin, sedeId);
    const archivo = await this.exportes.exportar(user.empresaId, {
      ...tablaRankingVendedores(ranking, {
        fechaInicio,
        fechaFin,
        buscar,
        sede: await this.exportes.nombreSede(user.empresaId, sedeId ? Number(sedeId) : null),
      }),
      formato: formatoDeExport(formato),
    });
    enviarArchivo(res, archivo, `ranking_vendedores_${fechaInicio}_a_${fechaFin}`);
  }

  @UseGuards(RolesGuard)
  @Roles('ADMIN_EMPRESA')
  @Get('ranking-vendedores/:id')
  async detalleVendedor(
    @User() user: any,
    @Param('id', ParseIntPipe) id: number,
    @Query('fechaInicio') fechaInicio: string,
    @Query('fechaFin') fechaFin: string,
  ) {
    if (
      !fechaInicio ||
      !fechaFin ||
      Number.isNaN(Date.parse(fechaInicio)) ||
      Number.isNaN(Date.parse(fechaFin))
    ) {
      throw new BadRequestException(
        'fechaInicio y fechaFin son requeridas (formato YYYY-MM-DD)',
      );
    }
    return this.usersService.getDetalleVendedor({
      empresaId: user.empresaId,
      usuarioId: id,
      fechaInicio,
      fechaFin,
    });
  }
}
