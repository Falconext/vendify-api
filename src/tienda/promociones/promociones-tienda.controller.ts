import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ReporteDescuentosQueryDto } from '../cupones/dto/cupon-tienda.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequiresPermission } from '../../common/decorators/permission.decorator';
import { PromocionesTiendaService } from './promociones-tienda.service';
import { CambiarEstadoPromocionDto, GuardarPromocionTiendaDto } from './dto/promocion-tienda.dto';
import { FuncionTiendaGuard, RequiereFuncionTienda } from '../funciones-tienda';

/**
 * Promociones de la tienda (panel → Tienda Virtual → Promociones). Mismos
 * permisos que cupones: ADMIN_EMPRESA siempre; un USUARIO_EMPRESA con el
 * módulo tienda, sus cupones o sus promociones. Todo exige la función del
 * plan `tienePromocionesTienda` (403 claro sin ella).
 */
@Controller('tienda/promociones')
@UseGuards(JwtAuthGuard, PermissionsGuard, FuncionTiendaGuard)
@RequiereFuncionTienda('promociones')
@RequiresPermission('tienda', 'tienda:cupones', 'tienda:promociones')
export class PromocionesTiendaController {
  constructor(private readonly promociones: PromocionesTiendaService) {}

  @Get()
  listar(@Req() req: any) {
    return this.promociones.listar(req.user.empresaId);
  }

  /** Ventas por promoción: ?desde&hasta (YYYY-MM-DD, Lima) y ?canal=ENVIO|RECOJO. Antes de ':id'. */
  @Get('reporte')
  reporte(@Req() req: any, @Query() q: ReporteDescuentosQueryDto) {
    return this.promociones.reporte(req.user.empresaId, q);
  }

  @Get('reporte/csv')
  async reporteCsv(@Req() req: any, @Query() q: ReporteDescuentosQueryDto, @Res() res: Response) {
    const { nombre, csv } = await this.promociones.reporteCsv(req.user.empresaId, q);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.status(200).send(csv);
  }

  @Get(':id')
  obtener(@Req() req: any, @Param('id', ParseIntPipe) id: number) {
    return this.promociones.obtener(req.user.empresaId, id);
  }

  @Post()
  crear(@Req() req: any, @Body() dto: GuardarPromocionTiendaDto) {
    return this.promociones.crear(req.user.empresaId, dto);
  }

  @Put(':id')
  actualizar(@Req() req: any, @Param('id', ParseIntPipe) id: number, @Body() dto: GuardarPromocionTiendaDto) {
    return this.promociones.actualizar(req.user.empresaId, id, dto);
  }

  @Patch(':id/estado')
  cambiarEstado(@Req() req: any, @Param('id', ParseIntPipe) id: number, @Body() dto: CambiarEstadoPromocionDto) {
    return this.promociones.cambiarEstado(req.user.empresaId, id, dto.activo);
  }

  @Delete(':id')
  eliminar(@Req() req: any, @Param('id', ParseIntPipe) id: number) {
    return this.promociones.eliminar(req.user.empresaId, id);
  }
}
