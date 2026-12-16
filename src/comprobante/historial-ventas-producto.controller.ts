import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { User } from '../common/decorators/user.decorator';
import {
  ConsultaHistorialVentas,
  HistorialVentasProductoService,
} from './historial-ventas-producto.service';

/**
 * Historial de ventas de un producto, abierto desde la tarjeta del punto de
 * venta. Aparte del controlador de comprobantes para no tocar su constructor.
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('comprobante')
export class HistorialVentasProductoController {
  constructor(private readonly historial: HistorialVentasProductoService) {}

  @Get('historial-ventas-producto/:productoId')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  historialDeVentas(
    @User() user: any,
    @Param('productoId', ParseIntPipe) productoId: number,
    @Query() query: ConsultaHistorialVentas,
  ) {
    return this.historial.historial(user, productoId, query);
  }
}
