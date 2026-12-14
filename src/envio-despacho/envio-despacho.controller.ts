import {
  BadRequestException,
  Controller,
  Get,
  Post,
  HttpCode,
  Put,
  Patch,
  Delete,
  Param,
  Body,
  ParseIntPipe,
  UseGuards,
  UseInterceptors,
  UploadedFiles,
  Query,
  Res,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { EnvioDespachoService } from './envio-despacho.service';
import { EvidenciaEntregaService } from './evidencia-entrega.service';
import { DatosEnvioClienteService } from './datos-cliente-envio.service';
import { evidenciaUploadOptions } from '../common/utils/multer.config';
import {
  RegistrarEvidenciaDto,
  EntregasSinEvidenciaQueryDto,
} from './dto/evidencia-entrega.dto';

class ActualizarSaldoDto {
  saldo: number;
}
import {
  CreateEnvioDespachoDto,
  UpdateEnvioDespachoDto,
  ExportarRepartoQueryDto,
  OperacionesLogisticasDto,
} from './dto/envio-despacho.dto';
import { DespachoConfigDto } from './dto/despacho-config.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { User } from '../common/decorators/user.decorator';
import { asegurarPuedeCambiarEstadoSiempre } from './estado-despacho-bloqueado';

@UseGuards(JwtAuthGuard)
@Controller('envio-despacho')
export class EnvioDespachoController {
  constructor(
    private readonly service: EnvioDespachoService,
    private readonly evidencias: EvidenciaEntregaService,
    private readonly datosCliente: DatosEnvioClienteService,
  ) {}

  /**
   * D3 — evidencia de entrega.
   *
   * Entregas marcadas como ENTREGADO sin ninguna foto: son los pedidos donde,
   * si el cliente reclama, el negocio no tiene nada que mostrar. Va antes de
   * las rutas con :comprobanteId para que Nest no lea "evidencias" como id.
   */
  @Get('evidencias/faltantes')
  entregasSinEvidencia(
    @User() user: any,
    @Query() q: EntregasSinEvidenciaQueryDto,
  ) {
    return this.evidencias.entregasSinEvidencia(user.empresaId, q);
  }

  @Get('comprobante/:comprobanteId/evidencias')
  listarEvidencias(
    @User() user: any,
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
  ) {
    return this.evidencias.listar(comprobanteId, user.empresaId);
  }

  /**
   * Las fotos llegan ya convertidas a JPEG y reducidas por el navegador: el
   * repartidor sube desde la calle con datos móviles.
   */
  @Post('comprobante/:comprobanteId/evidencias')
  @UseInterceptors(FilesInterceptor('fotos', 6, evidenciaUploadOptions))
  registrarEvidencias(
    @User() user: any,
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @UploadedFiles() fotos: Express.Multer.File[],
    @Body() dto: RegistrarEvidenciaDto,
  ) {
    if (!fotos?.length) {
      throw new BadRequestException('No se adjuntó ninguna foto.');
    }
    // La foto la puede subir; darlo por entregado, no (estado-despacho-bloqueado.ts).
    if (String((dto as any)?.marcarEntregado) === 'true') asegurarPuedeCambiarEstadoSiempre(user);
    return this.evidencias.registrar(
      comprobanteId,
      user.empresaId,
      fotos,
      dto,
      { id: user.sub ?? user.id, nombre: user.nombre, rol: user.rol },
    );
  }

  @Delete('evidencias/:id')
  anularEvidencia(
    @User() user: any,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.evidencias.anular(id, user.empresaId, {
      id: user.sub ?? user.id,
      nombre: user.nombre,
      rol: user.rol,
    });
  }

  @Get()
  listAll(
    @User() user: any,
    @Query('estado') estado?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.listByEmpresa(user.empresaId, {
      estado,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 50,
    });
  }

  // "Otra agencia" (Cavassa, Emtrafesa…): las que ya usó, para sugerirlas.
  @Get('agencias-transporte')
  agenciasTransporte(@User() user: any) {
    return this.service.agenciasTransporteUsadas(user.empresaId);
  }

  @Get('config')
  getConfig(@User() user: any) {
    return this.service.getConfig(user.empresaId);
  }

  @Put('config')
  upsertConfig(@User() user: any, @Body() dto: DespachoConfigDto) {
    return this.service.upsertConfig(user.empresaId, dto);
  }

  // Activa/desactiva el rastreo automático Shalom (cron 30 min) para la empresa.
  @Patch('auto-tracking')
  setAutoTracking(@User() user: any, @Body() body: { activo: boolean }) {
    return this.service.setAutoTracking(user.empresaId, Boolean(body?.activo));
  }

  /** Paquetes en la agencia que el cliente no recoge, con sus días ahí. */
  @Get('sin-recoger')
  sinRecoger(@User() user: any) {
    return this.service.sinRecoger(user.empresaId);
  }

  /** El courier devolvió el paquete: queda DEVUELTO, sin aviso al cliente. */
  @Patch('comprobante/:comprobanteId/devuelto')
  marcarDevuelto(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() body: { nota?: string },
    @User() user: any,
  ) {
    asegurarPuedeCambiarEstadoSiempre(user);
    return this.service.marcarDevuelto(comprobanteId, user.empresaId, user.id ?? undefined, body?.nota);
  }

  @Get('panel')
  panel(
    @User() user: any,
    @Query('fecha') fecha?: string,
    @Query('fechaEnvio') fechaEnvio?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.panelUnificado(user.empresaId, {
      fecha,
      fechaEnvio,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 100,
    });
  }

  /**
   * Reparto propio / motorizado: Excel con la plantilla de carga masiva del
   * courier de última milla (hoja PEDIDOS) + detalle interno + resumen para
   * estadísticas. Se filtra por fecha de entrega programada (o rango), sede
   * de origen del comprobante y repartidor.
   */
  @Get('reparto/exportar')
  async exportarReparto(
    @User() user: any,
    @Query() query: ExportarRepartoQueryDto,
    @Res() res: Response,
  ) {
    const { buffer, nombreArchivo } = await this.service.exportarReparto(
      user.empresaId,
      query,
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename=${nombreArchivo}`,
    );
    res.status(200).send(buffer);
  }

  /** Picking y packing: los envíos elegidos con sus productos y destino. */
  @Post('operaciones/detalle')
  operacionesDetalle(@User() user: any, @Body() dto: OperacionesLogisticasDto) {
    return this.service.operacionesDetalle(user.empresaId, dto.comprobanteIds);
  }

  /** Rótulos impresos: los que seguían en Preparando pasan a Confirmado. */
  @Post('rotulos-impresos')
  rotulosImpresos(@User() user: any, @Body() dto: OperacionesLogisticasDto) {
    return this.service.marcarRotulosImpresos(
      user.empresaId,
      dto.comprobanteIds,
      user.sub ?? user.id,
    );
  }

  /** Qué filas del Excel de Shalom Pro saldrían sin ORIGEN, MERCADERIA o DESTINO. */
  @Post('operaciones/revisar-shalom')
  @HttpCode(200)
  revisarExcelShalom(@User() user: any, @Body() dto: OperacionesLogisticasDto) {
    return this.service.revisarExcelShalom(user.empresaId, dto.comprobanteIds);
  }

  /** Plantilla de carga masiva del courier (Shalom, Dinsides, Eva) o Excel general. */
  @Post('operaciones/exportar')
  async exportarOperaciones(
    @User() user: any,
    @Body() dto: OperacionesLogisticasDto,
    @Res() res: Response,
  ) {
    const { buffer, nombreArchivo } = await this.service.exportarOperaciones(
      user.empresaId,
      dto.comprobanteIds,
      dto.formato ?? 'GENERAL',
    );
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=${nombreArchivo}`);
    res.status(200).send(buffer);
  }

  /** Resumen del reparto propio (mismos filtros que el export) para el panel. */
  @Get('reparto/resumen')
  resumenReparto(@User() user: any, @Query() query: ExportarRepartoQueryDto) {
    return this.service.resumenReparto(user.empresaId, query);
  }

  @Get('comprobante/:comprobanteId')
  getByComprobante(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @User() user: any,
  ) {
    return this.service.getByComprobante(comprobanteId, user.empresaId);
  }

  @Post('comprobante/:comprobanteId')
  async create(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() dto: CreateEnvioDespachoDto,
    @User() user: any,
  ) {
    await this.service.asegurarEstadoPermitido(user, comprobanteId, dto?.estado);
    return this.service.create(
      comprobanteId,
      user.empresaId,
      dto,
      user.id ?? undefined,
    );
  }

  // Un solo envío para varias notas: enlaza otras notas al envío de esta.
  @Post('comprobante/:comprobanteId/notas')
  agregarNotas(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() body: { comprobanteIds: number[] },
    @User() user: any,
  ) {
    return this.service.agregarNotas(comprobanteId, user.empresaId, body?.comprobanteIds ?? []);
  }

    @Patch('comprobante/:comprobanteId/upsert')
  async upsert(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() dto: CreateEnvioDespachoDto,
    @User() user: any,
  ) {
    await this.service.asegurarEstadoPermitido(user, comprobanteId, dto?.estado);
    return this.service.upsert(
      comprobanteId,
      user.empresaId,
      dto,
      user.id ?? undefined,
    );
  }

  /** El aviso que saldría al pasar a `estado`, para revisarlo antes de mandarlo. */
  @Get('comprobante/:comprobanteId/mensaje-estado')
  mensajeParaEstado(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Query('estado') estado: string,
    @User() user: any,
  ) {
    return this.service.mensajeParaEstado(comprobanteId, user.empresaId, estado);
  }

  /** Manda al cliente el aviso que el negocio revisó o editó. */
  @Post('comprobante/:comprobanteId/mensaje')
  enviarMensajeCliente(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() body: { telefono: string; texto: string },
    @User() user: any,
  ) {
    return this.service.enviarMensajeCliente(
      comprobanteId,
      user.empresaId,
      body.telefono,
      body.texto,
    );
  }

  /**
   * El enlace para que el CLIENTE llene sus datos de envío (provincia).
   * Crea el despacho si la venta todavía no tenía. Se manda desde el WhatsApp
   * de quien vende.
   */
  @Post('comprobante/:comprobanteId/enlace-datos-cliente')
  enlaceDatosCliente(
    @User() user: any,
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
  ) {
    return this.datosCliente.enlace(
      comprobanteId,
      user.empresaId,
      user.sub ?? user.id,
    );
  }

  @Put('comprobante/:comprobanteId')
  async update(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() dto: UpdateEnvioDespachoDto,
    @User() user: any,
  ) {
    await this.service.asegurarEstadoPermitido(user, comprobanteId, dto?.estado);
    return this.service.update(
      comprobanteId,
      user.empresaId,
      dto,
      user.id ?? undefined,
    );
  }

  @Patch('comprobante/:comprobanteId/confirmar-pago')
  confirmarPago(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @User() user: any,
  ) {
    return this.service.confirmarPago(comprobanteId, user.empresaId);
  }

  @Patch('comprobante/:comprobanteId/actualizar-saldo')
  actualizarSaldo(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() body: ActualizarSaldoDto,
    @User() user: any,
  ) {
    return this.service.actualizarSaldo(
      comprobanteId,
      user.empresaId,
      body.saldo,
    );
  }

  @Delete('comprobante/:comprobanteId')
  remove(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @User() user: any,
  ) {
    return this.service.remove(comprobanteId, user.empresaId);
  }
}
