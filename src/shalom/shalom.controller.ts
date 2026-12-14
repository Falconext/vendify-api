import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  ParseIntPipe,
  Query,
  UseGuards,
  HttpCode,
  Res,
  UseInterceptors,
} from '@nestjs/common';
import { Response } from 'express';
import { ShalomService } from './shalom.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { User } from '../common/decorators/user.decorator';
import { tieneDatosCourierProtegidos } from '../envio-despacho/datos-courier-protegidos';
import { OcultarClaveRetiroInterceptor } from '../envio-despacho/ocultar-clave-retiro.interceptor';
import {
  ConectarInstanciaDto,
  ConfigInstanciaDto,
  CrearGuiaDto,
  DatosExcelShalomDto,
} from './dto/shalom.dto';
import { Auditar } from '../auditoria/auditar.decorator';
import { AUD } from '../auditoria/reglas';
import { ComprobantePropioGuard } from '../common/guards/comprobante-propio.guard';

@UseGuards(JwtAuthGuard, ComprobantePropioGuard)
// "Datos de Shalom protegidos": ese usuario nunca recibe la clave de retiro.
@UseInterceptors(OcultarClaveRetiroInterceptor)
@Controller('shalom')
export class ShalomController {
  constructor(private readonly service: ShalomService) {}

  /** ¿El intermediario está caído? Para el aviso del panel (disponibilidad-courier.ts). */
  @Get('estado')
  estado() {
    return this.service.estadoServicio();
  }

  @Get('agencias')
  getAgencias(@User() user: any) {
    return this.service.getAgencias(user?.empresaId);
  }

  @Post('track')
  @HttpCode(200)
  track(
    @Body() body: { orderNumber: string; orderCode: string; refresh?: boolean },
    @Query('refresh') refreshQuery: string | undefined,
    @User() user: any,
  ) {
    // Read-through cache: responde al instante desde el snapshot persistido y
    // solo golpea a Shalom si está viejo (>10 min) o se pide `refresh`.
    const refresh = body?.refresh === true || refreshQuery === '1';
    return this.service.trackConCache(
      body.orderNumber,
      body.orderCode,
      user?.empresaId,
      refresh,
    );
  }

  @Post('quote')
  @HttpCode(200)
  quote(
    @Body() body: { origin: number; destination: number },
    @User() user: any,
  ) {
    return this.service.quote(body.origin, body.destination, user?.empresaId);
  }

  // ─── Cuenta Shalom Pro (característica `tieneShalomGuias` del plan) ───────
  // El rastreo funciona para todos con la API key global; crear guías exige la
  // cuenta Shalom Pro del negocio conectada como instancia en el proveedor.

  @Get('instancia')
  async getInstancia(@User() user: any) {
    const instancia = await this.service.getInstancia(user.empresaId);
    // Las claves de retiro configuradas tampoco las ve.
    return tieneDatosCourierProtegidos(user) ? { ...instancia, clavesRetiro: '' } : instancia;
  }

  @Post('instancia')
  @Auditar(AUD.shalomConectar)
  @HttpCode(200)
  conectarInstancia(@Body() dto: ConectarInstanciaDto, @User() user: any) {
    if (tieneDatosCourierProtegidos(user)) delete dto.clavesRetiro;
    return this.service.conectarInstancia(user.empresaId, dto);
  }

  @Patch('instancia')
  @Auditar(AUD.shalomEditar)
  actualizarInstancia(@Body() dto: ConfigInstanciaDto, @User() user: any) {
    if (tieneDatosCourierProtegidos(user)) delete dto.clavesRetiro;
    return this.service.actualizarConfigInstancia(user.empresaId, dto);
  }

  /** Agencia de origen y tamaño por defecto para el Excel de Shalom Pro (sin conectar la cuenta). */
  @Patch('datos-excel')
  @Auditar(AUD.shalomEditar)
  actualizarDatosExcel(@Body() dto: DatosExcelShalomDto, @User() user: any) {
    return this.service.actualizarDatosExcel(user.empresaId, dto);
  }

  @Post('instancia/reconectar')
  @HttpCode(200)
  reconectarInstancia(@User() user: any) {
    return this.service.reconectarInstancia(user.empresaId);
  }

  @Delete('instancia')
  @Auditar(AUD.shalomDesconectar)
  desconectarInstancia(@User() user: any) {
    return this.service.desconectarInstancia(user.empresaId);
  }

  // Clave de retiro sugerida para la próxima guía (clave del día / configurada /
  // aleatoria) + las que Shalom rechazaría hoy por ser de ayer.
  @Get('clave-retiro')
  claveRetiro(@User() user: any) {
    // Con "Datos de Shalom protegidos" la clave la pone el sistema al generar
    // la guía: no se le sugiere ni se le muestran las del día.
    if (tieneDatosCourierProtegidos(user)) {
      return { usadasAyer: [], claveHoy: null, configuradas: [], clave: null, origen: null };
    }
    return this.service.claveSugerida(user.empresaId);
  }

  // Hasta qué tamaño/peso recibe la agencia de destino (y envía la de origen).
  @Get('limites-ruta')
  limitesRuta(@Query('destinoId') destinoId: string, @Query('origenId') origenId: string | undefined, @User() user: any) {
    return this.service.limitesDeRuta(user.empresaId, destinoId, origenId || undefined);
  }

  // Flete de "Otra medida" (peso y medidas) para la ruta. Cuesta una consulta en Mathyu.
  @Post('cotizar-otra-medida')
  cotizarOtraMedida(@Body() dto: any, @User() user: any) {
    return this.service.cotizarOtraMedida(user.empresaId, dto ?? {});
  }

  // Tarifa por tamaño para la ruta origen (empresa) → destino, cotizada en Shalom.
  @Get('tarifa')
  tarifa(
    @Query('destinoId') destinoId: string,
    @Query('origenId') origenId: string | undefined,
    @User() user: any,
  ) {
    return this.service.tarifaPorTamano(user.empresaId, destinoId, origenId || undefined);
  }

  // Tamaños de paquete para el selector del despacho (lista fija universal).
  @Get('productos')
  productos(@User() user: any) {
    return this.service.productos(user.empresaId);
  }

  @Get('pendientes')
  pendientes(@User() user: any) {
    return this.service.pendientes(user.empresaId);
  }

  // Genera la guía en Shalom Pro desde el despacho del comprobante y guarda el
  // N° de orden / clave devueltos (lo que el rastreo necesita después).
  @Post('guia/:comprobanteId')
  @HttpCode(200)
  crearGuia(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() dto: CrearGuiaDto,
    @User() user: any,
  ) {
    return this.service.crearGuiaDesdeDespacho(
      comprobanteId,
      user.empresaId,
      dto,
      { user },
    );
  }

  // Comprobante del envío. El proveedor selecciona el formato: el antiguo
  // (falconext-mype) devuelve PDF; el nuevo (resellers) devuelve PNG. Se reenvía
  // el Content-Type real que devuelve Shalom.
  @Get('ticket/:orderNumber/:orderCode')
  async ticketImage(
    @Param('orderNumber') orderNumber: string,
    @Param('orderCode') orderCode: string,
    @Query('oseId') oseId: string | undefined,
    @User() user: any,
    @Res() res: Response,
  ) {
    const { buffer, contentType } = await this.service.ticketImage(
      orderNumber,
      orderCode,
      user?.empresaId,
      oseId,
    );
    const ext = contentType.includes('png') ? 'png' : 'pdf';
    res.set({
      'Content-Type': contentType,
      'Content-Disposition': `inline; filename="shalom-voucher-${orderNumber}.${ext}"`,
    });
    res.send(buffer);
  }

  // Etiqueta / rótulo del envío.
  @Get('label/:orderNumber/:orderCode')
  async label(
    @Param('orderNumber') orderNumber: string,
    @Param('orderCode') orderCode: string,
    @Query('oseId') oseId: string | undefined,
    @User() user: any,
    @Res() res: Response,
  ) {
    const { buffer, contentType } = await this.service.label(
      orderNumber,
      orderCode,
      user?.empresaId,
      oseId,
    );
    const ext = contentType.includes('png') ? 'png' : 'pdf';
    res.set({
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="shalom-${orderNumber}.${ext}"`,
    });
    res.send(buffer);
  }

  // Datos del destinatario/destino para imprimir un rótulo propio (sin el
  // PDF con la marca de Shalom).
  @Get('rotulo/:comprobanteId')
  datosRotulo(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @User() user: any,
  ) {
    return this.service.datosRotulo(comprobanteId, user.empresaId);
  }
}
