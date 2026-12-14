import { Body, Controller, Get, Headers, Param, Post, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { devolucionUploadOptions } from '../../common/utils/multer.config';
import { CABECERA_SESION } from '../retencion/retencion-public.controller';
import { CuentaClienteService } from '../retencion/cuenta-cliente.service';
import { tiendaDeSlug } from '../retencion/tienda-de-slug';
import { PrismaService } from '../../prisma/prisma.service';
import { DevolucionesTiendaService } from './devoluciones-tienda.service';
import { SolicitarDevolucionDto } from './dto/devolucion-tienda.dto';

/**
 * Devoluciones desde el seguimiento del pedido. Consultar solo pide el código
 * (lo mismo que el seguimiento); pedir exige además la sesión de la cuenta del
 * comprador o el celular del pedido. Los intentos fallidos cuentan para el
 * límite por IP (rate-limit.middleware).
 */
@Controller('public/store/:slug/devoluciones')
export class DevolucionesPublicController {
  constructor(
    private readonly devoluciones: DevolucionesTiendaService,
    private readonly cuentas: CuentaClienteService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  opciones(@Param('slug') slug: string, @Query('codigo') codigo: string) {
    return this.devoluciones.opcionesPublicas(slug, codigo);
  }

  @Post()
  @UseInterceptors(FilesInterceptor('fotos', 4, devolucionUploadOptions))
  async solicitar(
    @Param('slug') slug: string,
    @Query('codigo') codigo: string,
    @Body() dto: SolicitarDevolucionDto,
    @UploadedFiles() fotos: Express.Multer.File[],
    @Headers(CABECERA_SESION) sesion?: string,
  ) {
    const cliente = sesion
      ? await tiendaDeSlug(this.prisma, slug)
          .then((t) => this.cuentas.autenticar(t.id, sesion))
          .catch(() => null)
      : null;
    return this.devoluciones.solicitar(slug, codigo, dto, fotos ?? [], cliente?.id ?? null);
  }
}
