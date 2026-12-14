import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequiresPermission } from '../../common/decorators/permission.decorator';
import { FuncionTiendaGuard, RequiereFuncionTienda } from '../funciones-tienda';
import { AnaliticaTiendaService } from './analitica-tienda.service';
import { ResumenAnaliticaDto } from './dto/analitica-tienda.dto';

/** Panel → Tienda Virtual → Analítica. Función del plan `tieneAnaliticaTienda`. */
@Controller('tienda/analitica')
@UseGuards(JwtAuthGuard, PermissionsGuard, FuncionTiendaGuard)
@RequiresPermission('tienda', 'tienda:analitica')
@RequiereFuncionTienda('analitica')
export class AnaliticaTiendaController {
  constructor(private readonly analitica: AnaliticaTiendaService) {}

  @Get()
  resumen(@Req() req: any, @Query() q: ResumenAnaliticaDto) {
    return this.analitica.resumen(req.user.empresaId, q);
  }
}

/**
 * Eventos anónimos del embudo que manda la tienda (hasta 25 por envío). Sin
 * datos personales. Limitado por IP (rate-limit.middleware).
 */
@Controller('public/store/:slug')
export class AnaliticaPublicController {
  constructor(private readonly analitica: AnaliticaTiendaService) {}

  @Post('eventos')
  @HttpCode(200)
  registrar(@Param('slug') slug: string, @Body() body: { eventos?: unknown }) {
    return this.analitica.registrar(slug, body?.eventos);
  }
}
