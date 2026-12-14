import { Body, Controller, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequiresPermission } from '../../common/decorators/permission.decorator';
import { FuncionTiendaGuard, RequiereFuncionTienda } from '../funciones-tienda';
import { GiftCardsTiendaService } from './gift-cards-tienda.service';
import {
  ActualizarGiftCardDto,
  AjustarSaldoGiftCardDto,
  ComprarGiftCardDto,
  ConfigVentaGiftCardsDto,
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

  /** Venta en la tienda online (antes de `:id` para que no la tome como id). */
  @Get('venta')
  configVenta(@Req() req: any) {
    return this.giftCards.configVenta(req.user.empresaId);
  }

  @Put('venta')
  guardarConfigVenta(@Req() req: any, @Body() dto: ConfigVentaGiftCardsDto) {
    return this.giftCards.guardarConfigVenta(req.user.empresaId, dto);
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

  /** Pago confirmado de una comprada en la tienda: se activa y se envía. */
  @Post(':id/confirmar-pago')
  confirmarPago(@Req() req: any, @Param('id', ParseIntPipe) id: number) {
    return this.giftCards.confirmarPago(req.user.empresaId, id, req.user.id);
  }

  @Post(':id/ajuste')
  ajustar(@Req() req: any, @Param('id', ParseIntPipe) id: number, @Body() dto: AjustarSaldoGiftCardDto) {
    return this.giftCards.ajustarSaldo(req.user.empresaId, id, dto, req.user.id);
  }
}

/**
 * Comprar una gift card en la tienda online. Queda por pagar hasta que el
 * negocio confirme; el código no se muestra. Limitado por IP.
 */
@Controller('public/store/:slug/gift-cards')
export class GiftCardsPublicController {
  constructor(
    private readonly giftCards: GiftCardsTiendaService,
    private readonly prisma: PrismaService,
  ) {}

  private async empresaDe(slug: string) {
    const e = await this.prisma.empresa.findFirst({ where: { slugTienda: slug }, select: { id: true } });
    if (!e) throw new NotFoundException('Tienda no encontrada');
    return e.id;
  }

  @Get('venta')
  async venta(@Param('slug') slug: string) {
    return { venta: await this.giftCards.ventaPublica(await this.empresaDe(slug)) };
  }

  @Post('comprar')
  @HttpCode(200)
  async comprar(@Param('slug') slug: string, @Body() dto: ComprarGiftCardDto) {
    return this.giftCards.comprarPublica(await this.empresaDe(slug), dto);
  }
}
