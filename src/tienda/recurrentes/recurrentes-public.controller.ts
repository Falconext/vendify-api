import { Body, Controller, Get, Headers, HttpCode, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { CuentaClienteService } from '../retencion/cuenta-cliente.service';
import { CABECERA_SESION } from '../retencion/retencion-public.controller';
import { tiendaDeSlug } from '../retencion/tienda-de-slug';
import { PrismaService } from '../../prisma/prisma.service';
import { RecurrentesTiendaService } from './recurrentes-tienda.service';
import { AccionSuscripcionDto, ActualizarSuscripcionDto, SuscribirseDto } from './dto/recurrentes-tienda.dto';

/**
 * Compras recurrentes en la tienda pública. La oferta de la ficha no pide
 * sesión; suscribirse y "Mis compras recurrentes" sí (la cuenta del comprador
 * de tienda/retencion). Sin la función del plan responde 404.
 */
@Controller('public/store/:slug')
export class RecurrentesPublicController {
  constructor(
    private readonly recurrentes: RecurrentesTiendaService,
    private readonly cuentas: CuentaClienteService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('recurrentes/productos/:id')
  async oferta(@Param('slug') slug: string, @Param('id', ParseIntPipe) id: number) {
    return this.recurrentes.oferta(await tiendaDeSlug(this.prisma, slug), id);
  }

  @Get('cuenta/recurrentes')
  async mias(@Param('slug') slug: string, @Headers(CABECERA_SESION) sesion?: string) {
    const { tienda, cliente } = await this.cuentas.requerir(slug, sesion);
    return this.recurrentes.misSuscripciones(tienda, cliente);
  }

  @Post('cuenta/recurrentes')
  async suscribirse(@Param('slug') slug: string, @Body() dto: SuscribirseDto, @Headers(CABECERA_SESION) sesion?: string) {
    const { tienda, cliente } = await this.cuentas.requerir(slug, sesion);
    return this.recurrentes.suscribirse(tienda, cliente, dto);
  }

  @Patch('cuenta/recurrentes/:id')
  async actualizar(
    @Param('slug') slug: string,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarSuscripcionDto,
    @Headers(CABECERA_SESION) sesion?: string,
  ) {
    const { tienda, cliente } = await this.cuentas.requerir(slug, sesion);
    return this.recurrentes.actualizarMia(tienda, cliente, id, dto);
  }

  /** Pausar, reanudar, saltar la próxima o cancelar. */
  @Post('cuenta/recurrentes/:id/accion')
  @HttpCode(200)
  async accion(
    @Param('slug') slug: string,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AccionSuscripcionDto,
    @Headers(CABECERA_SESION) sesion?: string,
  ) {
    const { tienda, cliente } = await this.cuentas.requerir(slug, sesion);
    return this.recurrentes.accionMia(tienda, cliente, id, dto.accion);
  }
}
