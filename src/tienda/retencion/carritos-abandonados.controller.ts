import { Body, Controller, Get, Put, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequiresPermission } from '../../common/decorators/permission.decorator';
import { CarritosAbandonadosService } from './carritos-abandonados.service';
import { ConfigCarritosDto } from './dto/retencion.dto';
import { FuncionTiendaGuard, RequiereFuncionTienda } from '../funciones-tienda';

/** Panel → Tienda Virtual → Carritos abandonados (función del plan `tieneRetencionTienda`). */
@Controller('tienda/carritos-abandonados')
@UseGuards(JwtAuthGuard, PermissionsGuard, FuncionTiendaGuard)
@RequiereFuncionTienda('retencion')
@RequiresPermission('tienda', 'tienda:carritos-abandonados')
export class CarritosAbandonadosController {
  constructor(private readonly carritos: CarritosAbandonadosService) {}

  @Get()
  listar(@Req() req: any, @Query('estado') estado?: string) {
    return this.carritos.listar(req.user.empresaId, estado);
  }

  @Get('resumen')
  resumen(@Req() req: any) {
    return this.carritos.resumen(req.user.empresaId);
  }

  @Get('config')
  config(@Req() req: any) {
    return this.carritos.obtenerConfig(req.user.empresaId);
  }

  @Put('config')
  guardarConfig(@Req() req: any, @Body() dto: ConfigCarritosDto) {
    return this.carritos.guardarConfig(req.user.empresaId, dto);
  }
}
