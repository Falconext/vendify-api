import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequiresPermission } from '../../common/decorators/permission.decorator';
import { FuncionTiendaGuard, RequiereFuncionTienda } from '../funciones-tienda';
import { RecurrentesTiendaService } from './recurrentes-tienda.service';
import {
  CambiarEstadoSuscripcionDto,
  GuardarPlanRecurrenteDto,
  ListarProductosRecurrentesDto,
  ListarSuscripcionesDto,
} from './dto/recurrentes-tienda.dto';

/**
 * Compras recurrentes (panel → Tienda Virtual → Compras recurrentes). Función
 * del plan `tieneComprasRecurrentesTienda` (requiere Retención).
 */
@Controller('tienda/recurrentes')
@UseGuards(JwtAuthGuard, PermissionsGuard, FuncionTiendaGuard)
@RequiresPermission('tienda', 'tienda:recurrentes')
@RequiereFuncionTienda('recurrentes')
export class RecurrentesTiendaController {
  constructor(private readonly recurrentes: RecurrentesTiendaService) {}

  @Get('productos')
  productos(@Req() req: any, @Query() q: ListarProductosRecurrentesDto) {
    return this.recurrentes.productos(req.user.empresaId, q);
  }

  @Put('productos/:id')
  guardarPlan(@Req() req: any, @Param('id', ParseIntPipe) id: number, @Body() dto: GuardarPlanRecurrenteDto) {
    return this.recurrentes.guardarPlan(req.user.empresaId, id, dto);
  }

  @Get('suscripciones')
  suscripciones(@Req() req: any, @Query() q: ListarSuscripcionesDto) {
    return this.recurrentes.suscripciones(req.user.empresaId, q);
  }

  @Patch('suscripciones/:id/estado')
  cambiarEstado(@Req() req: any, @Param('id', ParseIntPipe) id: number, @Body() dto: CambiarEstadoSuscripcionDto) {
    return this.recurrentes.cambiarEstado(req.user.empresaId, id, dto.estado);
  }

  /** Genera ya los pedidos de las suscripciones cuyo día llegó (lo mismo que hace el cron). */
  @Post('generar')
  @HttpCode(200)
  generar(@Req() req: any) {
    return this.recurrentes.generarAhora(req.user.empresaId);
  }
}
