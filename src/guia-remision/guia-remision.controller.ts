import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  UseGuards,
  Request,
  ParseIntPipe,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { GuiaRemisionService } from './guia-remision.service';
import { CreateGuiaRemisionDto } from './dto/create-guia-remision.dto';
import { UpdateGuiaRemisionDto } from './dto/update-guia-remision.dto';
import { QueryGuiaRemisionDto } from './dto/query-guia-remision.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { ComprobantePropioGuard } from '../common/guards/comprobante-propio.guard';

@Controller('guia-remision')
@UseGuards(JwtAuthGuard, ComprobantePropioGuard)
export class GuiaRemisionController {
  constructor(private readonly guiaRemisionService: GuiaRemisionService) {}

  @Post()
  create(@Body() createGuiaRemisionDto: CreateGuiaRemisionDto, @Request() req) {
    const empresaId = req.user.empresaId;
    const usuarioId = req.user.id;
    const sedeId = req.user.sedeId;
    return this.guiaRemisionService.create(
      createGuiaRemisionDto,
      empresaId,
      usuarioId,
      sedeId,
    );
  }

  @Get()
  findAll(@Query() query: QueryGuiaRemisionDto, @Request() req) {
    const empresaId = req.user.empresaId;
    const isAdmin = ['ADMIN_EMPRESA', 'ADMIN_SISTEMA'].includes(req.user.rol);
    // Admin puede pasar ?sedeId=X para filtrar, o dejar vacío para ver todas las sedes
    const sedeId = isAdmin ? (query.sedeId ?? null) : req.user.sedeId;
    return this.guiaRemisionService.findAll(query, empresaId, sedeId);
  }

  /**
   * Serie y número con que saldrá la próxima guía. El formulario mostraba T001
   * fijo aunque la empresa tuviera otra serie configurada (WAWA, T004).
   */
  @Get('siguiente-numero/:serie')
  getSiguienteNumero(@Param('serie') serie: string, @Request() req) {
    return this.guiaRemisionService.getSiguienteNumero(serie, req.user.empresaId);
  }

  @Get('next-correlativo/:serie')
  getNextCorrelativo(@Param('serie') serie: string, @Request() req) {
    const empresaId = req.user.empresaId;
    return this.guiaRemisionService.getNextCorrelativo(serie, empresaId);
  }

  /**
   * Transportistas, puntos de partida, vehículos y conductores ya usados en guías anteriores, para
   * elegirlos en vez de volver a escribirlos (GONBAQUI 16-11).
   */
  @Get('sugerencias')
  getSugerencias(@Request() req) {
    return this.guiaRemisionService.getSugerencias(req.user.empresaId, req.user.sedeId);
  }

  /** Precarga la guía desde una factura, boleta, nota de venta o cotización. */
  @Get('desde-comprobante/:comprobanteId')
  prefillDesdeComprobante(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Request() req,
  ) {
    const empresaId = req.user.empresaId;
    const sedeId = req.user.sedeId;
    return this.guiaRemisionService.getPrefillDesdeComprobante(
      comprobanteId,
      empresaId,
      sedeId,
    );
  }

  /** Guía de remisión armada desde el despacho por Shalom u Olva de una venta (para revisar antes). */
  @Get('desde-despacho/:comprobanteId')
  borradorDesdeDespacho(@Param('comprobanteId', ParseIntPipe) comprobanteId: number, @Request() req) {
    return this.guiaRemisionService.borradorDesdeDespacho(comprobanteId, req.user.empresaId, req.user.sedeId);
  }

  /** Emite a SUNAT la guía del despacho, a un toque. */
  @Post('desde-despacho/:comprobanteId')
  emitirDesdeDespacho(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() body: { pesoTotal?: number; numeroBultos?: number },
    @Request() req,
  ) {
    return this.guiaRemisionService.emitirDesdeDespacho(
      comprobanteId,
      req.user.empresaId,
      req.user.id,
      req.user.sedeId,
      { pesoTotal: body?.pesoTotal, numeroBultos: body?.numeroBultos },
    );
  }

  /** Descarga la plantilla .xlsx para importar ítems de la guía. */
  @Get('plantilla-items')
  plantillaItems(@Res() res: Response) {
    const buffer = this.guiaRemisionService.plantillaItems();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename=plantilla_items_guia.xlsx',
    );
    res.end(buffer);
  }

  /** Importa ítems de la guía desde un Excel/CSV (base64) y los devuelve. */
  @Post('importar-items')
  importarItems(@Body() body: { archivo?: string }) {
    return this.guiaRemisionService.importarItems(body?.archivo || '');
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number, @Request() req) {
    const empresaId = req.user.empresaId;
    const sedeId = req.user.sedeId;
    return this.guiaRemisionService.findOneConCelular(id, empresaId, sedeId);
  }

  @Patch(':id/estado-sunat')
  syncEstadoSunat(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: any,
    @Request() req,
  ) {
    const empresaId = req.user.empresaId;
    const sedeId = req.user.sedeId;
    return this.guiaRemisionService.syncEstadoSunat(
      id,
      body,
      empresaId,
      sedeId,
    );
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() updateGuiaRemisionDto: UpdateGuiaRemisionDto,
    @Request() req,
  ) {
    const empresaId = req.user.empresaId;
    const sedeId = req.user.sedeId;
    return this.guiaRemisionService.update(
      id,
      updateGuiaRemisionDto,
      empresaId,
      sedeId,
      req.user.id,
    );
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number, @Request() req) {
    const empresaId = req.user.empresaId;
    const sedeId = req.user.sedeId;
    return this.guiaRemisionService.remove(id, empresaId, sedeId, req.user.id);
  }

  /** Dar de baja con motivo (retorno, error…): el stock que movió la guía vuelve. */
  @Post(':id/baja')
  darDeBaja(@Param('id', ParseIntPipe) id: number, @Body() body: { motivo?: string }, @Request() req) {
    return this.guiaRemisionService.darDeBaja(id, body?.motivo, req.user.empresaId, req.user.sedeId, req.user.id);
  }

  @Post(':id/enviar-sunat')
  enviarSunat(@Param('id', ParseIntPipe) id: number, @Request() req) {
    const empresaId = req.user.empresaId;
    const sedeId = req.user.sedeId;
    return this.guiaRemisionService.enviarSunat(id, empresaId, sedeId);
  }
  @Get(':id/pdf')
  async generarPdf(
    @Param('id', ParseIntPipe) id: number,
    @Request() req,
    @Res() res: Response,
  ) {
    const empresaId = req.user.empresaId;
    const sedeId = req.user.sedeId;
    const pdfBuffer = await this.guiaRemisionService.generarPdf(
      id,
      empresaId,
      sedeId,
    );

    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename=guia-remision-${id}.pdf`,
      'Content-Length': pdfBuffer.length,
    });

    res.end(pdfBuffer);
  }
}
