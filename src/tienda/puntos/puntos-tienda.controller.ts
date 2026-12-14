import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequiresPermission } from '../../common/decorators/permission.decorator';
import { FuncionTiendaGuard, RequiereFuncionTienda } from '../funciones-tienda';
import { PuntosTiendaService } from './puntos-tienda.service';
import { AjustarPuntosDto, GuardarProgramaPuntosDto, ListarClientesPuntosDto } from './dto/puntos-tienda.dto';

/**
 * Puntos de fidelidad (panel → Tienda Virtual → Puntos). Función del plan
 * `tienePuntosTienda`. ADMIN_EMPRESA siempre; un USUARIO_EMPRESA si tiene el
 * permiso del submódulo.
 */
@Controller('tienda/puntos')
@UseGuards(JwtAuthGuard, PermissionsGuard, FuncionTiendaGuard)
@RequiresPermission('tienda', 'tienda:puntos')
@RequiereFuncionTienda('puntos')
export class PuntosTiendaController {
  constructor(private readonly puntos: PuntosTiendaService) {}

  @Get('programa')
  programa(@Req() req: any) {
    return this.puntos.programa(req.user.empresaId);
  }

  @Put('programa')
  guardar(@Req() req: any, @Body() dto: GuardarProgramaPuntosDto) {
    return this.puntos.guardarPrograma(req.user.empresaId, dto);
  }

  @Get('clientes')
  clientes(@Req() req: any, @Query() q: ListarClientesPuntosDto) {
    return this.puntos.listarClientes(req.user.empresaId, q);
  }

  @Get('clientes/:id')
  cliente(@Req() req: any, @Param('id', ParseIntPipe) id: number) {
    return this.puntos.movimientosCliente(req.user.empresaId, id);
  }

  @Post('clientes/:id/ajuste')
  ajustar(@Req() req: any, @Param('id', ParseIntPipe) id: number, @Body() dto: AjustarPuntosDto) {
    return this.puntos.ajustar(req.user.empresaId, id, dto, req.user.id);
  }
}
