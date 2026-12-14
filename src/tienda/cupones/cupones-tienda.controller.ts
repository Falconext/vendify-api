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
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequiresPermission } from '../../common/decorators/permission.decorator';
import { CuponesTiendaService } from './cupones-tienda.service';
import {
  CambiarEstadoCuponDto,
  CodigosLoteQueryDto,
  CrearLoteCuponDto,
  GuardarCuponTiendaDto,
  ReporteDescuentosQueryDto,
} from './dto/cupon-tienda.dto';
import { FuncionTiendaGuard, RequiereFuncionTienda } from '../funciones-tienda';

/** Nombre de archivo seguro para Content-Disposition. */
const archivo = (nombre: string) =>
  nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'cupones';

/**
 * Cupones de la tienda (panel → Tienda Virtual → Cupones). ADMIN_EMPRESA
 * siempre; un USUARIO_EMPRESA si tiene el permiso del módulo tienda.
 *
 * El cupón simple (crear, editar, activar, borrar) va con la tienda; lotes y
 * reportes exigen la función del plan `tieneCuponesAvanzados`.
 */
@Controller('tienda/cupones')
@UseGuards(JwtAuthGuard, PermissionsGuard, FuncionTiendaGuard)
@RequiresPermission('tienda', 'tienda:cupones')
export class CuponesTiendaController {
  constructor(private readonly cupones: CuponesTiendaService) {}

  @Get()
  listar(@Req() req: any) {
    return this.cupones.listar(req.user.empresaId);
  }

  // Rutas fijas antes de ':id' (ParseIntPipe rechazaría "reporte").

  /** Ventas por cupón: ?desde&hasta (YYYY-MM-DD, Lima) y ?canal=ENVIO|RECOJO. */
  @Get('reporte')
  @RequiereFuncionTienda('cuponesAvanzados')
  reporte(@Req() req: any, @Query() q: ReporteDescuentosQueryDto) {
    return this.cupones.reporte(req.user.empresaId, q);
  }

  @Get('reporte/csv')
  @RequiereFuncionTienda('cuponesAvanzados')
  async reporteCsv(@Req() req: any, @Query() q: ReporteDescuentosQueryDto, @Res() res: Response) {
    const { nombre, csv } = await this.cupones.reporteCsv(req.user.empresaId, q);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${archivo(nombre)}"`);
    res.status(200).send(csv);
  }

  /** Lote de códigos únicos con las mismas reglas. */
  @Post('lotes')
  @RequiereFuncionTienda('cuponesAvanzados')
  crearLote(@Req() req: any, @Body() dto: CrearLoteCuponDto) {
    return this.cupones.crearLote(req.user.empresaId, dto);
  }

  @Get(':id/codigos')
  @RequiereFuncionTienda('cuponesAvanzados')
  codigos(@Req() req: any, @Param('id', ParseIntPipe) id: number, @Query() q: CodigosLoteQueryDto) {
    return this.cupones.codigosDeLote(req.user.empresaId, id, q);
  }

  /** CSV del lote en streaming (10 000 códigos sin cargarlos a memoria). */
  @Get(':id/codigos/csv')
  @RequiereFuncionTienda('cuponesAvanzados')
  async codigosCsv(
    @Req() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Query() q: CodigosLoteQueryDto,
    @Res() res: Response,
  ) {
    let empezado = false;
    const escribir = (trozo: string) => {
      if (!empezado) {
        empezado = true;
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="lote-${id}.csv"`);
        res.status(200);
      }
      // Respeta la contrapresión: si el buffer está lleno, espera a que drene.
      return res.write(trozo) ? undefined : new Promise<void>((ok) => res.once('drain', () => ok()));
    };
    try {
      await this.cupones.exportarLoteCsv(req.user.empresaId, id, escribir, q.estado ?? 'TODOS');
      res.end();
    } catch (e) {
      if (empezado) {
        res.destroy(e as Error);
        return;
      }
      throw e;
    }
  }

  @Patch(':id/codigos/:codigoId/estado')
  @RequiereFuncionTienda('cuponesAvanzados')
  cambiarEstadoCodigo(
    @Req() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Param('codigoId', ParseIntPipe) codigoId: number,
    @Body() dto: CambiarEstadoCuponDto,
  ) {
    return this.cupones.cambiarEstadoCodigo(req.user.empresaId, id, codigoId, dto.activo);
  }

  @Get(':id')
  obtener(@Req() req: any, @Param('id', ParseIntPipe) id: number) {
    return this.cupones.obtener(req.user.empresaId, id);
  }

  @Post()
  crear(@Req() req: any, @Body() dto: GuardarCuponTiendaDto) {
    return this.cupones.crear(req.user.empresaId, dto);
  }

  @Put(':id')
  actualizar(
    @Req() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: GuardarCuponTiendaDto,
  ) {
    return this.cupones.actualizar(req.user.empresaId, id, dto);
  }

  @Patch(':id/estado')
  cambiarEstado(
    @Req() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CambiarEstadoCuponDto,
  ) {
    return this.cupones.cambiarEstado(req.user.empresaId, id, dto.activo);
  }

  @Delete(':id')
  eliminar(@Req() req: any, @Param('id', ParseIntPipe) id: number) {
    return this.cupones.eliminar(req.user.empresaId, id);
  }
}
