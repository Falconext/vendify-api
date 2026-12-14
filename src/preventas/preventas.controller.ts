import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { User } from '../common/decorators/user.decorator';
import { PreventasService } from './preventas.service';

/**
 * Preventas en notas de pedido. Todo exige `Empresa.preventaEnPedidos`: sin el
 * interruptor los listados salen vacíos y el recálculo no hace nada.
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('preventas')
export class PreventasController {
  constructor(private readonly service: PreventasService) {}

  @Get()
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  listar(
    @User() user: any,
    @Query('estado') estado?: string,
    @Query('productoId') productoId?: string,
    @Query('buscar') buscar?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.listar(user, {
      estado,
      productoId: productoId ? Number(productoId) : undefined,
      buscar,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('productos')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  productos(@User() user: any) {
    return this.service.porProducto(user);
  }

  /** Herramienta de soporte: vuelve a repartir el stock entre las preventas. */
  @Post('recalcular')
  @Roles('ADMIN_EMPRESA')
  recalcular(@User() user: any, @Body() body: { productoId?: number }) {
    const productoId = Number(body?.productoId);
    return this.service.recalcularTodo(
      user.empresaId,
      Number.isInteger(productoId) && productoId > 0 ? productoId : undefined,
    );
  }
}
