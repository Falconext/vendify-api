import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequiresPermission } from '../../common/decorators/permission.decorator';
import { FuncionTiendaGuard, RequiereFuncionTienda } from '../funciones-tienda';
import { PreventaTiendaService } from './preventa-tienda.service';
import { ActualizarPreventaDto, ListarPreventaDto } from './dto/preventa-tienda.dto';

/**
 * Preventa y avisos de stock (panel → Tienda Virtual → Preventa y avisos).
 * Función del plan `tienePreventaTienda`.
 */
@Controller('tienda/preventa')
@UseGuards(JwtAuthGuard, PermissionsGuard, FuncionTiendaGuard)
@RequiresPermission('tienda', 'tienda:preventa')
@RequiereFuncionTienda('preventa')
export class PreventaTiendaController {
  constructor(private readonly preventa: PreventaTiendaService) {}

  @Get('productos')
  listar(@Req() req: any, @Query() q: ListarPreventaDto) {
    return this.preventa.listar(req.user.empresaId, q);
  }

  @Patch('productos/:id')
  actualizar(@Req() req: any, @Param('id', ParseIntPipe) id: number, @Body() dto: ActualizarPreventaDto) {
    return this.preventa.actualizarPreventa(req.user.empresaId, id, dto);
  }

  @Get('productos/:id/avisos')
  avisos(@Req() req: any, @Param('id', ParseIntPipe) id: number) {
    return this.preventa.avisosDeProducto(req.user.empresaId, id);
  }

  @Post('productos/:id/avisar')
  avisarAhora(@Req() req: any, @Param('id', ParseIntPipe) id: number) {
    return this.preventa.avisarAhora(req.user.empresaId, id);
  }
}
