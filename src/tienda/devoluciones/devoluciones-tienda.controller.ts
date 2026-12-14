import { Body, Controller, Get, Param, ParseIntPipe, Patch, Put, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequiresPermission } from '../../common/decorators/permission.decorator';
import { FuncionTiendaGuard, RequiereFuncionTienda } from '../funciones-tienda';
import { DevolucionesTiendaService } from './devoluciones-tienda.service';
import { CambiarEstadoDevolucionDto, GuardarPoliticaDevolucionesDto, ListarDevolucionesDto } from './dto/devolucion-tienda.dto';

/**
 * Devoluciones y cambios (panel → Tienda Virtual → Devoluciones). Función del
 * plan `tieneDevolucionesTienda`. ADMIN_EMPRESA siempre; un USUARIO_EMPRESA si
 * tiene el permiso del submódulo.
 */
@Controller('tienda/devoluciones')
@UseGuards(JwtAuthGuard, PermissionsGuard, FuncionTiendaGuard)
@RequiresPermission('tienda', 'tienda:devoluciones')
@RequiereFuncionTienda('devoluciones')
export class DevolucionesTiendaController {
  constructor(private readonly devoluciones: DevolucionesTiendaService) {}

  @Get('politica')
  politica(@Req() req: any) {
    return this.devoluciones.politica(req.user.empresaId);
  }

  @Put('politica')
  guardarPolitica(@Req() req: any, @Body() dto: GuardarPoliticaDevolucionesDto) {
    return this.devoluciones.guardarPolitica(req.user.empresaId, dto);
  }

  @Get()
  listar(@Req() req: any, @Query() q: ListarDevolucionesDto) {
    return this.devoluciones.listar(req.user.empresaId, q);
  }

  @Get(':id')
  detalle(@Req() req: any, @Param('id', ParseIntPipe) id: number) {
    return this.devoluciones.detalle(req.user.empresaId, id);
  }

  @Patch(':id/estado')
  cambiarEstado(@Req() req: any, @Param('id', ParseIntPipe) id: number, @Body() dto: CambiarEstadoDevolucionDto) {
    return this.devoluciones.cambiarEstado(req.user.empresaId, id, dto, req.user.id, req.user.sedeId ?? null);
  }
}
