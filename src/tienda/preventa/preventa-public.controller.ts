import { Body, Controller, HttpCode, NotFoundException, Param, ParseIntPipe, Post } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PreventaTiendaService } from './preventa-tienda.service';
import { AvisameDto } from './dto/preventa-tienda.dto';

/** "Avísame cuando llegue" desde la ficha de un producto agotado. Limitado por IP. */
@Controller('public/store/:slug')
export class PreventaPublicController {
  constructor(
    private readonly preventa: PreventaTiendaService,
    private readonly prisma: PrismaService,
  ) {}

  @Post('products/:id/avisame')
  @HttpCode(200)
  async avisame(@Param('slug') slug: string, @Param('id', ParseIntPipe) id: number, @Body() dto: AvisameDto) {
    const empresa = await this.prisma.empresa.findFirst({ where: { slugTienda: slug }, select: { id: true } });
    if (!empresa) throw new NotFoundException('Tienda no encontrada');
    return this.preventa.avisame(empresa.id, id, dto.celular, dto.nombre);
  }
}
