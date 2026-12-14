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
import { Type } from 'class-transformer';
import { IsNumber, Min } from 'class-validator';
import type { Response } from 'express';
import { EnvioDespachoService } from './envio-despacho.service';
import { EvidenciaEntregaService } from './evidencia-entrega.service';
import { DatosEnvioClienteService } from './datos-cliente-envio.service';
import { AgenciasPropiasService } from './agencias-propias.service';
import { AgenciaPropiaDto } from './dto/agencia-propia.dto';
import { evidenciaUploadOptions } from '../common/utils/multer.config';
import {
  RegistrarEvidenciaDto,
  EntregasSinEvidenciaQueryDto,
  CompartirEvidenciasDto,
  ListarEvidenciasQueryDto,
} from './dto/evidencia-entrega.dto';

// Con sus validadores: el ValidationPipe global (whitelist) descarta los campos
// que no los tienen, y `saldo` llegaba vacío al servicio.
class ActualizarSaldoDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  saldo: number;
}
import {
  CreateEnvioDespachoDto,
  UpdateEnvioDespachoDto,
  ExportarRepartoQueryDto,
  OperacionesLogisticasDto,
  PaqueteSugeridoDto,
} from './dto/envio-despacho.dto';
import { DespachoConfigDto } from './dto/despacho-config.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { User } from '../common/decorators/user.decorator';
import { asegurarPuedeCambiarEstadoSiempre } from './estado-despacho-bloqueado';
import { OcultarClaveRetiroInterceptor } from './ocultar-clave-retiro.interceptor';
import { ComprobantePropioGuard } from '../common/guards/comprobante-propio.guard';
import { tieneVentasAcotadas } from '../common/utils/restricciones-vendedor';
import { GastosEnvioPlanGuard } from '../common/guards/gastos-envio-plan.guard';
import { GuardarPagoFleteDto } from './pago-flete';
import { Auditar } from '../auditoria/auditar.decorator';
import { AUD } from '../auditoria/reglas';

@UseGuards(JwtAuthGuard, ComprobantePropioGuard)
// "Datos de Shalom protegidos": ese usuario nunca recibe la clave de retiro.
@UseInterceptors(OcultarClaveRetiroInterceptor)
@Controller('envio-despacho')
export class EnvioDespachoController {
  constructor(
    private readonly service: EnvioDespachoService,
    private readonly evidencias: EvidenciaEntregaService,
    private readonly datosCliente: DatosEnvioClienteService,
    private readonly agenciasPropias: AgenciasPropiasService,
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
    @Query() q: ListarEvidenciasQueryDto,
  ) {
    return this.evidencias.listar(comprobanteId, user.empresaId, q?.etapa);
  }

  /**
   * "Así sale tu pedido": manda al cliente las fotos antes del despacho por el
   * número del negocio. Con `enviado: false` el panel abre wa.me.
   */
  @Post('comprobante/:comprobanteId/evidencias/compartir')
  compartirEvidencias(
    @User() user: any,
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() dto: CompartirEvidenciasDto,
  ) {
    return this.evidencias.compartirConCliente(comprobanteId, user.empresaId, dto ?? {}, {
      id: user.sub ?? user.id,
      nombre: user.nombre,
      rol: user.rol,
    });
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
      soloDeUsuarioId: tieneVentasAcotadas(user) ? Number(user.id) : undefined,
    });
  }

  // "Otra agencia" (Cavassa, Emtrafesa…): las que ya usó, para sugerirlas.
  @Get('agencias-transporte')
  agenciasTransporte(@User() user: any) {
    return this.service.agenciasTransporteUsadas(user.empresaId);
  }

  // Agencias propias (PF fase 5): las registra el administrador; el asesor
  // solo las lista. `?todas=1` trae también las desactivadas (solo admin).
  @Get('agencias-propias')
  listarAgenciasPropias(@User() user: any, @Query('todas') todas?: string) {
    return this.agenciasPropias.listar(user, todas === '1' || todas === 'true');
  }

  @Post('agencias-propias')
  crearAgenciaPropia(@User() user: any, @Body() dto: AgenciaPropiaDto) {
    return this.agenciasPropias.crear(user, dto);
  }

  @Patch('agencias-propias/:id')
  actualizarAgenciaPropia(
    @User() user: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AgenciaPropiaDto,
  ) {
    return this.agenciasPropias.actualizar(user, id, dto);
  }

  @Delete('agencias-propias/:id')
  desactivarAgenciaPropia(@User() user: any, @Param('id', ParseIntPipe) id: number) {
    return this.agenciasPropias.desactivar(user, id);
  }

  /**
   * Dirección para precargar una entrega a domicilio: la del último envío a
   * domicilio del cliente o, si no tuvo, la de su ficha (`origen` dice cuál).
   */
  @Get('cliente/:clienteId/ultima-direccion')
  ultimaDireccion(
    @Param('clienteId', ParseIntPipe) clienteId: number,
    @User() user: any,
  ) {
    return this.service.ultimaDireccionCliente(clienteId, user.empresaId);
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
      soloDeUsuarioId: tieneVentasAcotadas(user) ? Number(user.id) : undefined,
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
      user,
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

  /**
   * Paquete calculado del carrito del POS (peso, medidas y tamaño de Shalom),
   * antes de que exista la venta. Va antes de las rutas con :comprobanteId.
   */
  @Post('paquete-sugerido')
  paqueteSugeridoDeItems(@User() user: any, @Body() dto: PaqueteSugeridoDto) {
    return this.service.paqueteSugeridoDeItems(user.empresaId, dto.items);
  }

  /** Paquete calculado de los productos de una venta ya guardada. */
  @Get('comprobante/:comprobanteId/paquete-sugerido')
  paqueteSugeridoDeComprobante(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @User() user: any,
  ) {
    return this.service.paqueteSugeridoDeComprobante(comprobanteId, user.empresaId);
  }

  /** Resumen del reparto propio (mismos filtros que el export) para el panel. */
  @Get('reparto/resumen')
  resumenReparto(@User() user: any, @Query() query: ExportarRepartoQueryDto) {
    return this.service.resumenReparto(user.empresaId, query);
  }

  /**
   * "Pago del flete" (plan con Gastos de envío): lo que se le pagó al
   * motorizado o a la agencia por el envío de esta venta. Lo usan Registrar
   * pago (Por cobrar / Panel de ventas). Va antes de `comprobante/:id`.
   */
  @Get('comprobante/:comprobanteId/pago-flete')
  @UseGuards(GastosEnvioPlanGuard)
  leerPagoFlete(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @User() user: any,
  ) {
    return this.service.leerPagoFlete(comprobanteId, user.empresaId);
  }

  @Patch('comprobante/:comprobanteId/pago-flete')
  @UseGuards(GastosEnvioPlanGuard)
  @Auditar(AUD.despachoPagoFlete)
  guardarPagoFlete(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() dto: GuardarPagoFleteDto,
    @User() user: any,
  ) {
    return this.service.guardarPagoFlete(comprobanteId, user.empresaId, dto.costoCourier);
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
    await this.service.asegurarEstadoPermitido(user, comprobanteId, dto?.estado, (dto as any)?.transportista);
    return this.service.create(
      comprobanteId,
      user.empresaId,
      await this.service.sinDatosCourierProtegidos(user, comprobanteId, dto),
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
    await this.service.asegurarEstadoPermitido(user, comprobanteId, dto?.estado, (dto as any)?.transportista);
    return this.service.upsert(
      comprobanteId,
      user.empresaId,
      await this.service.sinDatosCourierProtegidos(user, comprobanteId, dto),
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
    return this.service.mensajeParaEstado(comprobanteId, user.empresaId, estado, user);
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
    await this.service.asegurarEstadoPermitido(user, comprobanteId, dto?.estado, (dto as any)?.transportista);
    return this.service.update(
      comprobanteId,
      user.empresaId,
      await this.service.sinDatosCourierProtegidos(user, comprobanteId, dto),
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
      user.id ?? undefined,
    );
  }

  @Delete('comprobante/:comprobanteId')
  remove(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @User() user: any,
  ) {
    return this.service.remove(comprobanteId, user.empresaId, user);
  }
}
