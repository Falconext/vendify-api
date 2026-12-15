import {
  Body,
  Controller,
  Get,
  Patch,
  Put,
  Query,
  Param,
  ParseIntPipe,
  UseGuards,
  Req,
  ForbiddenException,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { ExportarTablaService } from '../common/export/exportar-tabla.service';
import { enviarArchivo, formatoDeExport } from '../common/export/exportar-tabla';
import {
  sufijoPeriodo,
  tablaComisionesVendedor,
  tablasComisionesEquipo,
} from './exporte-comisiones';
import { ComisionesService } from './comisiones.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';

@Controller('comisiones')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ComisionesController {
  constructor(
    private readonly comisionesService: ComisionesService,
    private readonly exportes: ExportarTablaService,
  ) {}

  /** Query numérica opcional: vacía o inválida = sin valor (cae en el mes actual). */
  private num(v?: string): number | undefined {
    const n = Number(v);
    return v !== undefined && v !== '' && Number.isFinite(n) ? n : undefined;
  }

  /**
   * GET /comisiones/resumen?mes=6&anio=2026
   * Solo dueño/admin puede ver el resumen de todos los vendedores.
   */
  @Get('resumen')
  @Roles('ADMIN_EMPRESA', 'SUPERADMIN')
  async getResumenMensual(
    @Req() req: any,
    @Query('mes') mes?: string,
    @Query('anio') anio?: string,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
  ) {
    const empresaId = req.user.empresaId;
    return this.comisionesService.listarResumenMensual(
      empresaId,
      mes ? Number(mes) : undefined,
      anio ? Number(anio) : undefined,
      fechaInicio,
      fechaFin,
    );
  }

  /**
   * GET /comisiones/mis-comisiones?mes=6&anio=2026
   * GET /comisiones/mis-comisiones?fechaInicio=2026-06-01&fechaFin=2026-06-15
   * Vendedor ve sus propias comisiones (por mes, o por rango de fechas).
   */
  @Get('mis-comisiones')
  async getMisComisiones(
    @Req() req: any,
    @Query('mes') mes?: string,
    @Query('anio') anio?: string,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
  ) {
    const { empresaId, id: vendedorId } = req.user;
    return this.comisionesService.listarComisionesVendedor(
      empresaId,
      vendedorId,
      this.num(mes),
      this.num(anio),
      fechaInicio,
      fechaFin,
    );
  }

  /**
   * GET /comisiones/mis-comisiones/exportar?formato=xlsx|pdf&mes=&anio=&fechaInicio=&fechaFin=
   * Excel / PDF de las comisiones PROPIAS: el vendedor sale del token, no de la URL.
   */
  @Get('mis-comisiones/exportar')
  async exportarMisComisiones(
    @Req() req: any,
    @Res() res: Response,
    @Query('formato') formato?: string,
    @Query('mes') mes?: string,
    @Query('anio') anio?: string,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
  ) {
    const { empresaId, id: vendedorId } = req.user;
    const datos = await this.comisionesService.listarComisionesVendedor(
      empresaId,
      vendedorId,
      this.num(mes),
      this.num(anio),
      fechaInicio,
      fechaFin,
    );
    const archivo = await this.exportes.exportar(empresaId, {
      ...tablaComisionesVendedor(datos, req.user?.nombre),
      formato: formatoDeExport(formato),
    });
    enviarArchivo(res, archivo, `mis_comisiones_${sufijoPeriodo(datos)}`);
  }

  /**
   * GET /comisiones/vendedor/:vendedorId?mes=6&anio=2026
   * GET /comisiones/vendedor/:vendedorId?fechaInicio=…&fechaFin=…
   * Admin puede ver comisiones de un vendedor específico.
   */
  @Get('vendedor/:vendedorId')
  @Roles('ADMIN_EMPRESA', 'SUPERADMIN')
  async getComisionesVendedor(
    @Req() req: any,
    @Param('vendedorId', ParseIntPipe) vendedorId: number,
    @Query('mes') mes?: string,
    @Query('anio') anio?: string,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
  ) {
    const empresaId = req.user.empresaId;
    return this.comisionesService.listarComisionesVendedor(
      empresaId,
      vendedorId,
      this.num(mes),
      this.num(anio),
      fechaInicio,
      fechaFin,
    );
  }

  /**
   * PATCH /comisiones/pagar/:vendedorId?mes=6&anio=2026
   * El dueño liquida todas las comisiones pendientes de un vendedor en el mes.
   */
  @Patch('pagar/:vendedorId')
  @Roles('ADMIN_EMPRESA', 'SUPERADMIN')
  async marcarPagadas(
    @Req() req: any,
    @Param('vendedorId', ParseIntPipe) vendedorId: number,
    @Query('mes') mes?: string,
    @Query('anio') anio?: string,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
  ) {
    const empresaId = req.user.empresaId;
    return this.comisionesService.marcarComisionesPagadas(
      empresaId,
      vendedorId,
      mes ? Number(mes) : undefined,
      anio ? Number(anio) : undefined,
      fechaInicio,
      fechaFin,
    );
  }

  /**
   * PATCH /comisiones/revertir/:vendedorId?mes=6&anio=2026
   * Deshace la liquidación del vendedor en el período (PAGADO → PENDIENTE).
   */
  @Patch('revertir/:vendedorId')
  @Roles('ADMIN_EMPRESA', 'SUPERADMIN')
  async revertirPagadas(
    @Req() req: any,
    @Param('vendedorId', ParseIntPipe) vendedorId: number,
    @Query('mes') mes?: string,
    @Query('anio') anio?: string,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
  ) {
    const empresaId = req.user.empresaId;
    return this.comisionesService.revertirComisionesPagadas(
      empresaId,
      vendedorId,
      mes ? Number(mes) : undefined,
      anio ? Number(anio) : undefined,
      fechaInicio,
      fechaFin,
    );
  }

  /**
   * GET /comisiones/exportar?mes=6&anio=2026
   * Exportar lista plana para generar Excel en el frontend.
   */
  @Get('exportar')
  @Roles('ADMIN_EMPRESA', 'SUPERADMIN')
  async exportar(
    @Req() req: any,
    @Query('mes') mes?: string,
    @Query('anio') anio?: string,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
  ) {
    const empresaId = req.user.empresaId;
    return this.comisionesService.exportarComisionesMes(
      empresaId,
      mes ? Number(mes) : undefined,
      anio ? Number(anio) : undefined,
      fechaInicio,
      fechaFin,
    );
  }

  /**
   * GET /comisiones/exportar-archivo?formato=xlsx|pdf&mes=&anio=&fechaInicio=&fechaFin=&vendedorId=
   * Excel / PDF de "Comisiones del equipo": resumen por vendedor y detalle. Sale
   * del mismo resumen que la pantalla, con su filtro de vendedor.
   */
  @Get('exportar-archivo')
  @Roles('ADMIN_EMPRESA', 'SUPERADMIN')
  async exportarArchivo(
    @Req() req: any,
    @Res() res: Response,
    @Query('formato') formato?: string,
    @Query('mes') mes?: string,
    @Query('anio') anio?: string,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
    @Query('vendedorId') vendedorId?: string,
  ) {
    const empresaId = req.user.empresaId;
    const resumen = await this.comisionesService.listarResumenMensual(
      empresaId,
      this.num(mes),
      this.num(anio),
      fechaInicio,
      fechaFin,
    );
    const tablas = tablasComisionesEquipo(resumen, this.num(vendedorId));
    const archivo = await this.exportes.exportar(empresaId, {
      ...tablas.resumen,
      secciones: [tablas.detalle],
      formato: formatoDeExport(formato),
    });
    enviarArchivo(res, archivo, `comisiones_${sufijoPeriodo(resumen)}`);
  }

  /**
   * GET /comisiones/producto/:id/fin-de-semana
   * Cuánto paga ese producto los sábados y domingos, o null si no tiene
   * comisión especial y vale la de siempre.
   */
  @Get('producto/:id/fin-de-semana')
  @Roles('ADMIN_EMPRESA')
  async verComisionFinDeSemana(
    @Req() req: any,
    @Param('id', ParseIntPipe) productoId: number,
  ) {
    return {
      monto: await this.comisionesService.comisionFinDeSemana(
        req.user.empresaId,
        productoId,
      ),
    };
  }

  /**
   * PUT /comisiones/producto/:id/fin-de-semana  { monto: 9 | null }
   * Vacío o cero quita la comisión especial y el producto vuelve a pagar
   * igual todos los días.
   */
  @Put('producto/:id/fin-de-semana')
  @Roles('ADMIN_EMPRESA')
  async fijarComisionFinDeSemana(
    @Req() req: any,
    @Param('id', ParseIntPipe) productoId: number,
    @Body() body: { monto?: number | null },
  ) {
    const monto =
      body?.monto == null || body.monto === ('' as any)
        ? null
        : Number(body.monto);
    await this.comisionesService.fijarComisionFinDeSemana(
      req.user.empresaId,
      productoId,
      Number.isFinite(monto as number) ? (monto as number) : null,
    );
    return { ok: true };
  }

  /**
   * GET /comisiones/desde-pedido → { desdePedido: 11 | null }
   * Desde qué pedido del día de cada vendedor paga comisión.
   */
  @Get('desde-pedido')
  @Roles('ADMIN_EMPRESA')
  async verComisionDesdePedido(@Req() req: any) {
    return this.comisionesService.obtenerComisionDesdePedido(
      req.user.empresaId,
    );
  }

  /** PUT /comisiones/desde-pedido { desdePedido: 11 | null } */
  @Put('desde-pedido')
  @Roles('ADMIN_EMPRESA')
  async fijarComisionDesdePedido(
    @Req() req: any,
    @Body() body: { desdePedido?: number | null },
  ) {
    return this.comisionesService.fijarComisionDesdePedido(
      req.user.empresaId,
      body?.desdePedido,
    );
  }

  /** GET /comisiones/liquidacion?mes=11&anio=2026 → sueldo + comisiones por vendedor. */
  @Get('liquidacion')
  @Roles('ADMIN_EMPRESA')
  async liquidacion(
    @Req() req: any,
    @Query('mes') mes?: string,
    @Query('anio') anio?: string,
  ) {
    return this.comisionesService.liquidacionDelMes(
      req.user.empresaId,
      mes ? Number(mes) : undefined,
      anio ? Number(anio) : undefined,
    );
  }

  /** PUT /comisiones/sueldo/:usuarioId { sueldoFijo: 1500 | null } */
  @Put('sueldo/:usuarioId')
  @Roles('ADMIN_EMPRESA')
  async fijarSueldo(
    @Req() req: any,
    @Param('usuarioId', ParseIntPipe) usuarioId: number,
    @Body() body: { sueldoFijo?: number | null },
  ) {
    return this.comisionesService.fijarSueldo(req.user.empresaId, usuarioId, body?.sueldoFijo);
  }
}
