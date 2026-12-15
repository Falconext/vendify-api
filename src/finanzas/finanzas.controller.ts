import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Param,
  Body,
  Query,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { FinanzasService } from './finanzas.service';
import { ConciliacionBancariaService } from './conciliacion-bancaria.service';
import { ConciliacionImportarDto } from './dto/conciliacion.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { ModuleAccessGuard } from '../common/guards/module-access.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { RequiresModule } from '../common/decorators/module.decorator';
import { RequiresPermission } from '../common/decorators/permission.decorator';
import { User } from '../common/decorators/user.decorator';
import { sedeIdParaListado } from '../common/utils/alcance-lectura';

/**
 * Flujo de caja, conciliación e ingresos/egresos: es la pantalla de Finanzas,
 * que vive en el módulo "Mi negocio" (`reportes`/`finanzas` son sus nombres
 * viejos). Igual que el menú: el plan tiene que incluirlo y el usuario tener
 * el permiso. Sin esto, cualquier cajero o un plan sin Finanzas leía el flujo
 * de caja llamando a la API directo.
 */
@Controller('finanzas')
@UseGuards(JwtAuthGuard, RolesGuard, ModuleAccessGuard, PermissionsGuard)
@RequiresModule('mi-negocio', 'reportes', 'finanzas')
@RequiresPermission('mi-negocio', 'reportes', 'finanzas')
export class FinanzasController {
  constructor(
    private readonly finanzasService: FinanzasService,
    private readonly conciliacionService: ConciliacionBancariaService,
  ) {}

  // ── Conciliación bancaria ─────────────────────────────────────────────────

  @Get('conciliacion/plantilla')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  plantillaConciliacion() {
    return this.conciliacionService.plantilla();
  }

  @Post('conciliacion/importar')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  importarConciliacion(
    @User() user: any,
    @Body() dto: ConciliacionImportarDto,
  ) {
    return this.conciliacionService.conciliar(
      user.empresaId,
      dto.archivoBase64,
      dto.fechaInicio,
      dto.fechaFin,
    );
  }

  // Exporta a Excel el resultado de una conciliación ya calculada (sin persistir).
  // Se recibe el `resultado` tal cual lo devolvió el endpoint /conciliacion/importar
  // más las observaciones opcionales del usuario. Body tipado como `any` a propósito
  // para no perder el objeto anidado con el ValidationPipe (whitelist).
  @Post('conciliacion/exportar-excel')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  exportarConciliacionExcel(@Body() body: any) {
    return this.conciliacionService.exportarExcel(
      body?.resultado,
      body?.observaciones,
      body?.rango,
    );
  }

  // Persiste una conciliación para poder consultarla luego (historial).
  // Body tipado como `any` a propósito: lleva el objeto anidado `resultado` que
  // el ValidationPipe (whitelist) descartaría con un DTO estricto.
  @Post('conciliacion/guardar')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  guardarConciliacion(@User() user: any, @Body() body: any) {
    return this.conciliacionService.guardar(user.empresaId, {
      resultado: body?.resultado,
      observaciones: body?.observaciones,
      fechaInicio: body?.fechaInicio,
      fechaFin: body?.fechaFin,
      usuarioId: user?.sub ?? user?.id ?? undefined,
    });
  }

  @Get('conciliacion/guardadas')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  listarConciliacionesGuardadas(@User() user: any) {
    return this.conciliacionService.listarGuardadas(user.empresaId);
  }

  @Get('conciliacion/guardadas/:id')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  obtenerConciliacionGuardada(
    @User() user: any,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.conciliacionService.obtenerGuardada(user.empresaId, id);
  }

  @Delete('conciliacion/guardadas/:id')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  eliminarConciliacionGuardada(
    @User() user: any,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.conciliacionService.eliminarGuardada(user.empresaId, id);
  }

  @Get('ecommerce')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async getResumenEcommerce(
    @User() user: any,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
    @Query('sedeId') sedeIdQuery?: string,
  ) {
    const empresaId = user.empresaId;
    const isAdmin =
      user.rol === 'ADMIN_EMPRESA' || user.rol === 'ADMIN_SISTEMA';
    const sedeId = isAdmin
      ? sedeIdQuery
        ? Number(sedeIdQuery)
        : null
      : (user.sedeId ?? null);

    return this.finanzasService.getResumenEcommerce(
      empresaId,
      fechaInicio,
      fechaFin,
      sedeId,
    );
  }

  @Get('resumen')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async getResumen(
    @User() user: any,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
    @Query('sedeId') sedeIdQuery?: string,
    @Query('usuarioId') usuarioIdQuery?: string,
  ) {
    const empresaId = user.empresaId;
    const isAdmin =
      user.rol === 'ADMIN_EMPRESA' || user.rol === 'ADMIN_SISTEMA';
    const sedeId = isAdmin
      ? sedeIdQuery
        ? Number(sedeIdQuery)
        : null
      : (user.sedeId ?? null);
    // El filtro por vendedor solo aplica para administradores de empresa
    const usuarioId = isAdmin
      ? usuarioIdQuery
        ? Number(usuarioIdQuery)
        : null
      : null;
    return this.finanzasService.getResumenFinanciero(
      empresaId,
      fechaInicio,
      fechaFin,
      sedeId,
      usuarioId ?? undefined,
    );
  }

  /** Pedidos por hora, vendedor y canal (hora de registro, en Perú). */
  @Get('ventas-por-horario')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  ventasPorHorario(
    @User() user: any,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
    @Query('sedeId') sedeIdQuery?: string,
  ) {
    const sedeId = sedeIdParaListado(user, sedeIdQuery) ?? null;
    return this.finanzasService.ventasPorHorario(
      user.empresaId,
      fechaInicio,
      fechaFin,
      sedeId ?? undefined,
    );
  }

  // ── Turnos de venta (lives) ───────────────────────────────────────────────

  @Get('turnos')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  obtenerTurnos(@User() user: any) {
    return this.finanzasService.obtenerTurnos(user.empresaId);
  }

  @Put('turnos')
  @Roles('ADMIN_EMPRESA')
  fijarTurnos(@User() user: any, @Body() body: { turnos?: unknown }) {
    return this.finanzasService.fijarTurnos(user.empresaId, body?.turnos);
  }

  // ── Compromisos mensuales ─────────────────────────────────────────────────

  @Get('compromisos')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  listarCompromisos(@User() user: any) {
    return this.finanzasService.listarCompromisos(user.empresaId);
  }

  @Post('compromisos')
  @Roles('ADMIN_EMPRESA')
  crearCompromiso(@User() user: any, @Body() body: { nombre?: string; monto?: number }) {
    return this.finanzasService.crearCompromiso(user.empresaId, body);
  }

  @Patch('compromisos/:id')
  @Roles('ADMIN_EMPRESA')
  actualizarCompromiso(
    @User() user: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { nombre?: string; monto?: number },
  ) {
    return this.finanzasService.actualizarCompromiso(user.empresaId, id, body);
  }

  @Delete('compromisos/:id')
  @Roles('ADMIN_EMPRESA')
  eliminarCompromiso(@User() user: any, @Param('id', ParseIntPipe) id: number) {
    return this.finanzasService.eliminarCompromiso(user.empresaId, id);
  }

  // ── Ingresos Manuales ─────────────────────────────────────────────────────

  @Get('ingresos-manuales')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  listarIngresos(
    @User() user: any,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
    @Query('tipo') tipo?: string,
  ) {
    return this.finanzasService.listarIngresos(
      user.empresaId,
      fechaInicio,
      fechaFin,
      tipo,
    );
  }

  @Post('ingresos-manuales')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  crearIngreso(
    @User() user: any,
    @Body()
    body: {
      concepto: string;
      tipo: string;
      monto: number;
      fecha: string;
      descripcion?: string;
    },
  ) {
    return this.finanzasService.crearIngreso(user.empresaId, body);
  }

  @Patch('ingresos-manuales/:id')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  actualizarIngreso(
    @User() user: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: any,
  ) {
    return this.finanzasService.actualizarIngreso(user.empresaId, id, body);
  }

  @Delete('ingresos-manuales/:id')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  eliminarIngreso(@User() user: any, @Param('id', ParseIntPipe) id: number) {
    return this.finanzasService.eliminarIngreso(user.empresaId, id);
  }

  // ── Egresos ───────────────────────────────────────────────────────────────

  @Get('egresos')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  listarEgresos(
    @User() user: any,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
    @Query('categoria') categoria?: string,
  ) {
    return this.finanzasService.listarEgresos(
      user.empresaId,
      fechaInicio,
      fechaFin,
      categoria,
    );
  }

  @Post('egresos')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  crearEgreso(
    @User() user: any,
    @Body()
    body: {
      categoria: string;
      etiqueta?: string;
      monto: number;
      fecha: string;
      descripcion?: string;
    },
  ) {
    return this.finanzasService.crearEgreso(user.empresaId, body);
  }

  @Patch('egresos/:id')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  actualizarEgreso(
    @User() user: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: any,
  ) {
    return this.finanzasService.actualizarEgreso(user.empresaId, id, body);
  }

  @Delete('egresos/:id')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  eliminarEgreso(@User() user: any, @Param('id', ParseIntPipe) id: number) {
    return this.finanzasService.eliminarEgreso(user.empresaId, id);
  }
}
