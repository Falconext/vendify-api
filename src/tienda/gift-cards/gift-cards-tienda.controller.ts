import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequiresPermission } from '../../common/decorators/permission.decorator';
import { FuncionTiendaGuard, RequiereFuncionTienda } from '../funciones-tienda';
import { GiftCardsTiendaService } from './gift-cards-tienda.service';
import {
  ActualizarGiftCardDto,
  AjustarSaldoGiftCardDto,
  CrearGiftCardDto,
  ListarGiftCardsQueryDto,
} from './dto/gift-card-tienda.dto';

/**
 * Gift cards de la tienda (panel → Tienda Virtual → Gift cards). Función del
 * plan `tieneGiftCardsTienda`. ADMIN_EMPRESA siempre; un USUARIO_EMPRESA si
 * tiene el permiso del submódulo.
 */
@Controller('tienda/gift-cards')
@UseGuards(JwtAuthGuard, PermissionsGuard, FuncionTiendaGuard)
@RequiresPermission('tienda', 'tienda:gift-cards')
@RequiereFuncionTienda('giftCards')
export class GiftCardsTiendaController {
  constructor(private readonly giftCards: GiftCardsTiendaService) {}

  @Get()
  listar(@Req() req: any, @Query() q: ListarGiftCardsQueryDto) {
    return this.giftCards.listar(req.user.empresaId, q);
  }

  @Post()
  crear(@Req() req: any, @Body() dto: CrearGiftCardDto) {
    return this.giftCards.crear(req.user.empresaId, dto, req.user.id);
  }

  @Get(':id')
  detalle(@Req() req: any, @Param('id', ParseIntPipe) id: number) {
    return this.giftCards.detalle(req.user.empresaId, id);
  }

  @Patch(':id')
  actualizar(@Req() req: any, @Param('id', ParseIntPipe) id: number, @Body() dto: ActualizarGiftCardDto) {
    return this.giftCards.actualizar(req.user.empresaId, id, dto);
  }

  @Post(':id/ajuste')
  ajustar(@Req() req: any, @Param('id', ParseIntPipe) id: number, @Body() dto: AjustarSaldoGiftCardDto) {
    return this.giftCards.ajustarSaldo(req.user.empresaId, id, dto, req.user.id);
  }
}
