import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Param,
  ParseIntPipe,
  Body,
  Query,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { PagoService } from './pago.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CrearPagoDto } from './dto/crear-pago.dto';
import { exigirNroOperacionEnCobros } from '../common/utils/restricciones-asesor';
import { User } from '../common/decorators/user.decorator';
import { imageUploadOptions } from '../common/utils/multer.config';
import { ComprobantePropioGuard } from '../common/guards/comprobante-propio.guard';
import { ExportarTablaService } from '../common/export/exportar-tabla.service';
import { enviarArchivo, formatoDeExport } from '../common/export/exportar-tabla';
import { tablaPagos } from './exporte-pagos';

@UseGuards(JwtAuthGuard, RolesGuard, ComprobantePropioGuard)
@Controller('pago')
export class PagoController {
  constructor(
    private readonly service: PagoService,
    private readonly exportes: ExportarTablaService,
  ) {}

  @Get('listar')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async listar(
    @User() user: any,
    @Query('clienteId') clienteId?: string,
    @Query('estadoPago') estadoPago?: string,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
    @Query('medioPago') medioPago?: string,
    @Query('search') search?: string,
  ) {
    return this.service.listarTodos({
      empresaId: user.empresaId,
      clienteId: clienteId ? Number(clienteId) : undefined,
      estadoPago,
      fechaInicio,
      fechaFin,
      medioPago,
      search,
    });
  }

  /**
   * Excel / PDF del historial de pagos con los filtros de la pantalla. Llama al
   * MISMO listado con los mismos parámetros: no ve ni más ni menos que `listar`.
   */
  @Get('exportar')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async exportar(
    @User() user: any,
    @Res() res: Response,
    @Query('formato') formato?: string,
    @Query('clienteId') clienteId?: string,
    @Query('estadoPago') estadoPago?: string,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
    @Query('medioPago') medioPago?: string,
    @Query('search') search?: string,
  ) {
    const pagos = await this.service.listarTodos({
      empresaId: user.empresaId,
      clienteId: clienteId ? Number(clienteId) : undefined,
      estadoPago,
      fechaInicio,
      fechaFin,
      medioPago,
      search,
    });
    const archivo = await this.exportes.exportar(user.empresaId, {
      ...tablaPagos(pagos, { fechaInicio, fechaFin, medioPago, search }),
      formato: formatoDeExport(formato),
    });
    enviarArchivo(res, archivo, `pagos_${fechaInicio || 'inicio'}_a_${fechaFin || 'fin'}`);
  }

  @Get('reporte')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async reporte(
    @User() user: any,
    @Query('fechaInicio') fechaInicio: string,
    @Query('fechaFin') fechaFin: string,
  ) {
    return this.service.reportePorPeriodo(
      user.empresaId,
      fechaInicio,
      fechaFin,
    );
  }

  @Post('comprobante/:comprobanteId/registrar')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async registrarPago(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() dto: CrearPagoDto,
    @User() user: any,
  ) {
    await this.service.asegurarNoConvertida(comprobanteId);
    exigirNroOperacionEnCobros(user, [{ medio: dto.medioPago, monto: dto.monto, referencia: dto.referencia }]);
    return this.service.registrarPago(
      comprobanteId,
      dto,
      user.id,
      user.empresaId,
    );
  }

  @Post(':pagoId/comprobante')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  @UseInterceptors(FileInterceptor('file', imageUploadOptions))
  async subirComprobante(
    @Param('pagoId', ParseIntPipe) pagoId: number,
    @User() user: any,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.service.subirComprobante(pagoId, file, user.empresaId);
  }

  @Get('comprobante/:comprobanteId/historial')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async obtenerPagos(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @User() user: any,
  ) {
    return this.service.obtenerPagos(comprobanteId, user.empresaId);
  }

  // Editar el N° de operación (referencia) / método / observación de un pago de
  // venta ya registrado. No toca el XML SUNAT: es solo un dato interno del pago.
  @Patch(':pagoId/referencia')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async editarReferenciaPago(
    @Param('pagoId', ParseIntPipe) pagoId: number,
    @Body()
    body: { referencia?: string | null; medioPago?: string; observacion?: string | null },
    @User() user: any,
  ) {
    return this.service.editarDatosPago(pagoId, user.empresaId, body);
  }

  @Delete(':pagoId/reversar')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async reversarPago(
    @Param('pagoId', ParseIntPipe) pagoId: number,
    @User() user: any,
  ) {
    return this.service.reversarPago(pagoId, user.empresaId);
  }

  @Post('comprobante/:comprobanteId/recalcular')
  @Roles('ADMIN_EMPRESA')
  async recalcularSaldo(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @User() user: any,
  ) {
    return this.service.recalcularSaldoComprobante(
      comprobanteId,
      user.empresaId,
    );
  }

  @Post('recalcular-todos')
  @Roles('ADMIN_EMPRESA')
  async recalcularTodos(@User() user: any) {
    return this.service.recalcularTodosSaldos(user.empresaId);
  }
}
