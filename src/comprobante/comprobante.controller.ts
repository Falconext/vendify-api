import {
  BadRequestException,
  ForbiddenException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  FileInterceptor,
  FilesInterceptor,
} from '@nestjs/platform-express';
import { ComprobanteService } from './comprobante.service';
import { normalizarFormatoPdf } from './pdf-generator.service';
import {
  EnviarSunatService,
  SunatPayloadException,
} from './enviar-sunat.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { User } from '../common/decorators/user.decorator';
import type { Response } from 'express';
import { ListComprobanteDto } from './dto/list-comprobante.dto';
import { idsDeExport } from './filtros-listado';
import { enviarArchivo, formatoDeExport } from '../common/export/exportar-tabla';
import { fechaLima } from './utils/vencimiento-cobro';
import { CrearComprobanteDto } from './dto/crear-comprobante.dto';
import { ImportarComprobanteDto } from './dto/importar-comprobante.dto';
import { ImportarNotaVentaDto } from './dto/importar-nota-venta.dto';
import { ImportarNotaVentaService } from './importar-nota-venta.service';
import { EmpresaService } from '../empresa/empresa.service';
import {
  spreadsheetUploadOptions,
  xmlUploadOptions,
} from '../common/utils/multer.config';
import { numeroALetras } from './utils/numero-a-letras';
import { verificarPuedeAnularComprobante } from './puede-anular-comprobante.util';
import { BajaSunatService } from './baja-sunat.service';
import { verificarPuedeVenderEnSede } from '../usuarios/puede-vender-en-sede.util';
import { verificarSinDescuentos } from '../usuarios/sin-descuentos.util';
import { exigirRestriccionesDeEmision } from '../common/utils/restricciones-asesor';
import { IdempotenciaPanelInterceptor } from '../integraciones/idempotencia/idempotencia-panel.interceptor';
import { Auditar } from '../auditoria/auditar.decorator';
import { AUD } from '../auditoria/reglas';
import { aplicarPermisoDescontarStock } from './descontar-stock-np';
import {
  exigirPedidoPropio,
  exigirPuedeEditarNota,
  exigirPuedeVerComprobante,
  exigirTipoDocPermitido,
} from '../common/utils/restricciones-vendedor';
import {
  sedeIdParaListado,
  usuarioIdParaListado,
} from '../common/utils/alcance-lectura';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('comprobante')
export class ComprobanteController {
  constructor(
    private readonly service: ComprobanteService,
    private readonly enviarSunat: EnviarSunatService,
    private readonly empresaService: EmpresaService,
    private readonly importarNotaVenta: ImportarNotaVentaService,
    private readonly bajaSunat: BajaSunatService,
  ) {}

  /**
   * `bloquearDescuentos`, pero el cupón que el comprador canjeó en la tienda
   * no lo puso el cajero: al documentar ese pedido se permite ese descuento
   * (y nada más). Solo consulta la base si el cajero tiene el candado.
   */
  /** Descuento que el cajero con candado sí puede dar: el del cupón del pedido de tienda. */
  private async descuentoAutorizado(user: any, dto: any): Promise<number> {
    const conCandado = user?.rol === 'USUARIO_EMPRESA' && user?.bloquearDescuentos;
    return conCandado && dto?.pedidoTiendaId
      ? await this.service.descuentoCuponDelPedido(user.empresaId, dto.pedidoTiendaId)
      : 0;
  }

  private async verificarDescuentos(user: any, dto: any) {
    verificarSinDescuentos(user, dto, await this.descuentoAutorizado(user, dto));
  }

  /** La empresa de la URL tiene que ser la del token: sin esto, cambiar el número daba acceso a otra empresa. */
  private empresaDeLaRuta(user: any, empresaIdParam: string): number {
    const empresaId = Number(empresaIdParam);
    if (!empresaId || Number.isNaN(empresaId))
      throw new BadRequestException('empresaId inválido');
    if (Number(user?.empresaId) !== empresaId)
      throw new ForbiddenException('No autorizado para esta empresa');
    return empresaId;
  }

  @Get('tipo-operacion')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async listarTipoOperacion() {
    return this.service.listarTipoOperacion();
  }

  @Get('tipos-detraccion')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async listarTiposDetraccion() {
    return this.service.listarTiposDetraccion();
  }

  @Get('medios-pago-detraccion')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async listarMediosPagoDetraccion() {
    return this.service.listarMediosPagoDetraccion();
  }

  /**
   * ¿Hay comprobantes esperando a que SUNAT responda? Lo consulta la lista de
   * comprobantes para avisar al empresario en el mismo sitio donde ve el
   * "Fallido Envío" en rojo, y así evitar que reemita o anule.
   */
  @Get('incidencia-sunat')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async incidenciaSunat(@User() user: any) {
    return this.service.incidenciaSunat(user.empresaId);
  }

  /**
   * Obtiene las estadísticas de uso de comprobantes SUNAT del mes actual
   */
  @Get('usage')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async getUsageStats(@User() user: any) {
    return this.service.getUsageStats(user.empresaId, user.sedeId);
  }

  /**
   * Obtiene las estadísticas de uso de una empresa específica (solo ADMIN_SISTEMA)
   */
  @Get('usage/:empresaId')
  @Roles('ADMIN_SISTEMA')
  async getUsageStatsForEmpresa(
    @Param('empresaId', ParseIntPipe) empresaId: number,
  ) {
    return this.service.getUsageStats(empresaId);
  }

  @Get('listar')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async listar(
    @User() user: any,
    @Query() query: ListComprobanteDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (
      !query.tipoComprobante ||
      !['FORMAL', 'INFORMAL', 'COTIZACION', 'TODOS'].includes(
        query.tipoComprobante,
      )
    ) {
      throw new BadRequestException(
        'El parámetro tipoComprobante debe ser FORMAL, INFORMAL, COTIZACION o TODOS',
      );
    }
    const isAdmin =
      user.rol === 'ADMIN_EMPRESA' || user.rol === 'ADMIN_SISTEMA';
    const sedeId = isAdmin ? (query.sedeId ?? null) : user.sedeId;
    // Las COTIZACIONES son visibles para todos los vendedores de la empresa (no
    // se restringen a las propias). El resto (FORMAL/INFORMAL) sí se limita al
    // usuario cuando no es admin.
    const usuarioId = isAdmin
      ? query.usuarioId
      : query.tipoComprobante === 'COTIZACION'
        ? undefined
        : user.id;

    const resultado = await this.service.listar({
      empresaId: user.empresaId,
      sedeId,
      usuarioId,
      tipoComprobante: query.tipoComprobante,
      search: query.search,
      page: query.page,
      limit: query.limit,
      sort: query.sort,
      order: query.order,
      fechaInicio: query.fechaInicio,
      fechaFin: query.fechaFin,
      estado: query.estado as any,
      tipoDoc: query.tipoDoc,
      estadoPago: query.estadoPago,
      estadoOT: query.estadoOT,
      soloPendientesSunat: query.soloPendientesSunat,
      sinConvertir: query.sinConvertir,
      sinAdjuntos: query.sinAdjuntos,
      productoId: query.productoId,
      clienteId: query.clienteId,
    });
    res.locals.message = 'Comprobantes listados correctamente';
    return resultado;
  }

  // Cuentas por Cobrar: todos los comprobantes con saldo pendiente (sin
  // paginar), coincide con el indicador "Por Cobrar" del dashboard.
  @Get('cuentas-por-cobrar')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async cuentasPorCobrar(
    @User() user: any,
    @Query('search') search?: string,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
    @Query('estadoPago') estadoPago?: string,
    @Query('sedeId') sedeId?: string,
  ) {
    const isAdmin =
      user.rol === 'ADMIN_EMPRESA' || user.rol === 'ADMIN_SISTEMA';
    return this.service.cuentasPorCobrar({
      empresaId: user.empresaId,
      sedeId: isAdmin ? (sedeId ? Number(sedeId) : null) : user.sedeId,
      usuarioId: isAdmin ? undefined : user.id,
      search,
      fechaInicio,
      fechaFin,
      estadoPago,
    });
  }

  /**
   * Excel / PDF de las cuentas por cobrar con los filtros de la pantalla. Mismo
   * alcance de sede y vendedor que el listado; `clienteId` y `vencimiento` son
   * los dos filtros que la pantalla aplica en el navegador.
   */
  @Get('cuentas-por-cobrar/exportar')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async exportarCuentasPorCobrar(
    @User() user: any,
    @Res() res: Response,
    @Query('formato') formato?: string,
    @Query('search') search?: string,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
    @Query('estadoPago') estadoPago?: string,
    @Query('sedeId') sedeId?: string,
    @Query('clienteId') clienteId?: string,
    @Query('vencimiento') vencimiento?: string,
  ) {
    const archivo = await this.service.exportarCuentasPorCobrar(
      {
        empresaId: user.empresaId,
        sedeId: sedeIdParaListado(user, sedeId) ?? null,
        usuarioId: usuarioIdParaListado(user, undefined),
        search,
        fechaInicio,
        fechaFin,
        estadoPago,
      },
      { clienteId: clienteId ? Number(clienteId) : undefined, vencimiento },
      formatoDeExport(formato),
    );
    enviarArchivo(res, archivo, `cuentas_por_cobrar_${fechaLima(new Date())}`);
  }

  // Alternativa con path params para evitar errores de parseo en query de fechas, etc.
  @Get('empresa/:empresaId/listar/:tipoComprobante')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async listarPath(
    @User() user: any,
    @Param('empresaId') empresaIdParam: string,
    @Param('tipoComprobante') tipoComprobante: 'FORMAL' | 'INFORMAL',
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('sort') sort?: string,
    @Query('order') order?: 'asc' | 'desc',
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
    @Query('estado') estado?: string,
    @Query('tipoDoc') tipoDoc?: string,
  ) {
    const empresaId = this.empresaDeLaRuta(user, empresaIdParam);
    if (!['FORMAL', 'INFORMAL'].includes(tipoComprobante))
      throw new BadRequestException('tipoComprobante inválido');
    return this.service.listar({
      empresaId,
      // Quien no es admin solo ve su sede, igual que en GET /comprobante/listar.
      sedeId:
        user.rol === 'ADMIN_EMPRESA' || user.rol === 'ADMIN_SISTEMA'
          ? undefined
          : user.sedeId,
      tipoComprobante,
      search,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 10,
      sort: sort || 'fechaEmision',
      order: order || 'desc',
      fechaInicio,
      fechaFin,
      estado: estado as any,
      tipoDoc,
    });
  }

  /**
   * Los correlativos que faltan en las series de la empresa.
   *
   * Lo pide el contador: un número faltante hay que justificarlo ante SUNAT, y
   * hasta ahora no había forma de verlos sin revisar la lista a mano.
   */
  @Get('huecos-correlativo')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async huecosCorrelativo(@User() user: any) {
    return this.service.huecosDeCorrelativo(user.empresaId);
  }

  // Alternativa con path params
  @Get('empresa/:empresaId/siguiente-correlativo/:tipoDoc')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async siguienteCorrelativoPath(
    @User() user: any,
    @Param('empresaId') empresaIdParam: string,
    @Param('tipoDoc') tipoDoc: string,
    @Query('tipDocAfectado') tipDocAfectado?: string,
  ) {
    const empresaId = this.empresaDeLaRuta(user, empresaIdParam);
    return this.service.siguienteCorrelativo(
      empresaId,
      tipoDoc,
      tipDocAfectado,
    );
  }

  @Get('detalle')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async detalle(
    @User() user: any,
    @Query('serie') serie: string,
    @Query('correlativo') correlativoRaw: string,
  ) {
    const correlativo = Number(correlativoRaw);
    if (!serie || Number.isNaN(correlativo))
      throw new BadRequestException('Serie y correlativo son requeridos');
    const isAdmin =
      user.rol === 'ADMIN_EMPRESA' || user.rol === 'ADMIN_SISTEMA';
    const sedeId = isAdmin ? undefined : user.sedeId;
    return this.service.detalle(user.empresaId, serie, correlativo, sedeId);
  }

  // Alternativa con path params
  @Get('empresa/:empresaId/detalle/:serie/:correlativo')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async detallePath(
    @User() user: any,
    @Param('empresaId') empresaIdParam: string,
    @Param('serie') serie: string,
    @Param('correlativo') correlativoParam: string,
  ) {
    const empresaId = this.empresaDeLaRuta(user, empresaIdParam);
    const correlativo = Number(correlativoParam);
    if (!serie || Number.isNaN(correlativo))
      throw new BadRequestException('Serie y correlativo son requeridos');
    const isAdmin =
      user.rol === 'ADMIN_EMPRESA' || user.rol === 'ADMIN_SISTEMA';
    const sedeId = isAdmin ? undefined : user.sedeId;
    return this.service.detalle(empresaId, serie, correlativo, sedeId);
  }

  @Get('exportar-pdf')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA', 'ADMIN_SISTEMA')
  async exportarPdf(
    @User() user: any,
    @Query() query: ListComprobanteDto,
    @Res() res: Response,
  ) {
    const tipoComprobante = query.tipoComprobante ?? 'FORMAL';
    if (
      !['FORMAL', 'INFORMAL', 'COTIZACION', 'TODOS'].includes(tipoComprobante)
    ) {
      throw new BadRequestException(
        'El parámetro tipoComprobante debe ser FORMAL, INFORMAL, COTIZACION o TODOS',
      );
    }
    const isAdmin =
      user.rol === 'ADMIN_EMPRESA' || user.rol === 'ADMIN_SISTEMA';
    const sedeId = isAdmin ? (query.sedeId ?? null) : user.sedeId;
    const usuarioId = isAdmin ? query.usuarioId : user.id;
    const formato =
      (query as any).formato === 'pdf' ? 'pdf' : ('zip' as 'zip' | 'pdf');

    const file = await this.service.exportarComprobantesPdf({
      empresaId: user.empresaId,
      sedeId,
      usuarioId,
      tipoComprobante,
      fechaInicio: query.fechaInicio,
      fechaFin: query.fechaFin,
      tipoDoc: query.tipoDoc,
      estado: query.estado,
      estadoPago: query.estadoPago,
      ids: query.ids,
      formato,
    });

    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.end(file.buffer);
  }

  /**
   * Exporta un resumen (listado) de comprobantes filtrados en Excel o PDF
   * imprimible — para cierres de mes de notas de venta / panel de ventas.
   */
  // Excel agregado POR PRODUCTO para el rango del Panel de Ventas: cuánto se
  // vendió de cada uno, no venta por venta.
  @Get('exportar-por-producto')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA', 'ADMIN_SISTEMA')
  async exportarPorProducto(
    @User() user: any,
    @Query() query: ListComprobanteDto,
    @Res() res: Response,
  ) {
    const tipoComprobante = (query.tipoComprobante ?? 'TODOS') as any;
    // Mismo alcance de lectura que el resto de listados: el supervisor ve todo.
    const isAdmin =
      user.rol === 'ADMIN_EMPRESA' || user.rol === 'ADMIN_SISTEMA';
    const sedeId = isAdmin ? (query.sedeId ?? null) : user.sedeId;
    const usuarioId = isAdmin ? query.usuarioId : user.id;
    const file = await this.service.exportarVentasPorProducto({
      empresaId: user.empresaId,
      sedeId,
      usuarioId,
      tipoComprobante,
      fechaInicio: query.fechaInicio,
      fechaFin: query.fechaFin,
    });
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.send(file.buffer);
  }

  @Get('exportar-resumen')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA', 'ADMIN_SISTEMA')
  async exportarResumen(
    @User() user: any,
    @Query() query: ListComprobanteDto,
    @Res() res: Response,
  ) {
    const tipoComprobante = query.tipoComprobante ?? 'INFORMAL';
    if (
      !['FORMAL', 'INFORMAL', 'COTIZACION', 'TODOS'].includes(tipoComprobante)
    ) {
      throw new BadRequestException(
        'El parámetro tipoComprobante debe ser FORMAL, INFORMAL, COTIZACION o TODOS',
      );
    }
    const isAdmin =
      user.rol === 'ADMIN_EMPRESA' || user.rol === 'ADMIN_SISTEMA';
    const sedeId = isAdmin ? (query.sedeId ?? null) : user.sedeId;
    const usuarioId = isAdmin ? query.usuarioId : user.id;
    const formato =
      (query as any).formato === 'pdf' ? ('pdf' as const) : ('excel' as const);

    const file = await this.service.exportarResumenComprobantes({
      empresaId: user.empresaId,
      sedeId,
      usuarioId,
      tipoComprobante,
      fechaInicio: query.fechaInicio,
      fechaFin: query.fechaFin,
      tipoDoc: query.tipoDoc,
      estado: query.estado,
      estadoPago: query.estadoPago,
      ids: query.ids,
      // Columnas visibles elegidas por el usuario en la tabla (CSV de keys). Si no
      // llega, se exportan las columnas por defecto.
      columnas: query.columnas,
      formato,
      // Los filtros de pantalla del listado: el archivo sale con lo que se ve.
      search: query.search,
      sinConvertir: query.sinConvertir,
      soloPendientesSunat: query.soloPendientesSunat,
      estadoOT: query.estadoOT,
      productoId: query.productoId,
      clienteId: query.clienteId,
      descripcionFiltros: query.descripcionFiltros,
      listado: query.listado === 'true',
    });

    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.end(file.buffer);
  }

  /**
   * Exportar "lo que se ve": el panel de ventas filtra en el navegador
   * (pestaña, búsqueda, courier, canal…), así que manda los ids de las filas
   * visibles. Va por POST porque un mes de ventas no cabe en una URL.
   *
   * Los ids no amplían nada: sede, vendedor y tipos se aplican igual que en el
   * GET, así que un id ajeno simplemente no sale.
   */
  @Post('exportar-resumen')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA', 'ADMIN_SISTEMA')
  async exportarResumenPorIds(
    @User() user: any,
    @Body() body: any,
    @Res() res: Response,
  ) {
    const ids = idsDeExport(body?.ids);
    if (!ids.length) {
      throw new BadRequestException('No hay ventas para exportar con los filtros elegidos');
    }
    const tipoComprobante = ['FORMAL', 'INFORMAL', 'TODOS'].includes(body?.tipoComprobante)
      ? body.tipoComprobante
      : 'TODOS';
    const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const file = await this.service.exportarResumenComprobantes({
      empresaId: user.empresaId,
      sedeId: sedeIdParaListado(user, body?.sedeId) ?? null,
      usuarioId: usuarioIdParaListado(user, body?.usuarioId),
      tipoComprobante,
      fechaInicio: texto(body?.fechaInicio),
      fechaFin: texto(body?.fechaFin),
      ids,
      columnas: texto(body?.columnas),
      formato: body?.formato === 'pdf' ? 'pdf' : 'excel',
      descripcionFiltros: texto(body?.descripcionFiltros),
    });

    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.end(file.buffer);
  }

  @Get(':id')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async obtenerPorId(@Param('id', ParseIntPipe) id: number, @User() user: any) {
    const isAdmin =
      user.rol === 'ADMIN_EMPRESA' || user.rol === 'ADMIN_SISTEMA';
    const sedeId = isAdmin ? undefined : user.sedeId;
    // El asesor de "Solo notas de pedido" abre lo suyo, no lo de otro asesor.
    const dueno = await this.service.duenoDelComprobante(id, user.empresaId);
    if (dueno) exigirPuedeVerComprobante(user, dueno);
    return this.service.obtenerPorId(user.empresaId, id, sedeId);
  }

  @Delete('cotizaciones/:id')
  @Roles('ADMIN_EMPRESA')
  async eliminarCotizacion(
    @Param('id', ParseIntPipe) id: number,
    @User() user: any,
  ) {
    return this.service.eliminarCotizacion(id, user.empresaId);
  }

  @Post('cotizaciones/limpiar-pruebas')
  @Roles('ADMIN_EMPRESA')
  async limpiarCotizacionesPrueba(@Body() input: any, @User() user: any) {
    return this.service.limpiarCotizacionesPrueba({
      empresaId: user.empresaId,
      sedeId: input?.sedeId,
      usuarioId: input?.usuarioId,
      fechaInicio: input?.fechaInicio,
      fechaFin: input?.fechaFin,
      search: input?.search,
      confirmar: input?.confirmar,
    });
  }

  @Get(':id/xml')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async descargarXml(
    @Param('id', ParseIntPipe) id: number,
    @User() user: any,
    @Res() res: Response,
  ) {
    const file = await this.service.obtenerXmlComprobante(user.empresaId, id);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.end(file.buffer);
  }

  @Get(':id/cdr')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async descargarCdr(
    @Param('id', ParseIntPipe) id: number,
    @User() user: any,
    @Res() res: Response,
  ) {
    const file = await this.service.obtenerCdrComprobante(user.empresaId, id);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.end(file.buffer);
  }

  // Estado y pagos
  @Patch(':id/descartar')
  @Auditar(AUD.comprobanteDescartar)
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async descartarComprobante(
    @Param('id', ParseIntPipe) id: number,
    @User() user: any,
  ) {
    verificarPuedeAnularComprobante(user);
    return this.service.descartarComprobante(id, user.empresaId);
  }

  // Marca una boleta atascada en PENDIENTE_CONCILIACION como EMITIDO/aceptada
  // (SUNAT ya la registró — error 1033 — pero el CDR no es recuperable vía QPSE).
  @Patch(':id/conciliar')
  @Roles('ADMIN_EMPRESA')
  async conciliarComprobante(
    @Param('id', ParseIntPipe) id: number,
    @User() user: any,
  ) {
    return this.service.conciliarComprobante(id, user.empresaId);
  }

  // Consulta a SUNAT (API "Consulta de Validez de CPE") si el comprobante fue
  // ACEPTADO. Si lo está y estaba pendiente, lo marca EMITIDO automáticamente.
  @Patch(':id/verificar-sunat')
  @Roles('ADMIN_EMPRESA')
  async verificarValidezSunat(
    @Param('id', ParseIntPipe) id: number,
    @User() user: any,
  ) {
    return this.service.verificarValidezSunat(id, user.empresaId);
  }

  // Reemite a SUNAT un comprobante RECHAZADO o con envío fallido, reenviando la
  // misma serie-correlativo con el XML reconstruido (ya con los cálculos
  // corregidos). No aplica a comprobantes aceptados (esos van con nota de crédito).
  @Patch(':id/reemitir')
  @Roles('ADMIN_EMPRESA')
  async reemitirComprobante(
    @Param('id', ParseIntPipe) id: number,
    @User() user: any,
  ) {
    // Valida propiedad y estado (RECHAZADO/FALLIDO_ENVIO). Lanza si no aplica.
    const comp = await this.service.prepararReemision(id, user.empresaId);
    try {
      const sunatResp = await this.enviarSunat.execute(comp.id);
      // execute() responde con textos de mostrador aunque el envío haya fallado
      // (RED/CONFIG quedan PENDIENTE "registrado correctamente"): acá manda el
      // estado real persistido, para no hacerle creer al admin que se aceptó.
      return this.service.resultadoReemision(comp.id, sunatResp);
    } catch (error: any) {
      // A diferencia de la creación, NUNCA eliminamos el comprobante al reemitir:
      // se deja como FALLIDO_ENVIO para poder reintentar de nuevo.
      try {
        await this.service.registrarErrorSunat(
          comp.id,
          error?.message || 'Error desconocido al reemitir a SUNAT',
        );
      } catch (_) {}
      if (error instanceof SunatPayloadException) {
        throw new BadRequestException(
          `No se pudo reemitir: SUNAT rechazó los datos: ${error.message}. ` +
            `Revise los datos del comprobante e intente nuevamente.`,
        );
      }
      throw new BadRequestException(
        `No se pudo reemitir a SUNAT: ${error?.message || 'error desconocido'}.`,
      );
    }
  }

  /** Si se puede dar de baja en SUNAT y cómo va la baja (consulta el ticket si está en trámite). */
  @Get(':comprobanteId/baja-sunat')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  estadoBajaSunat(@Param('comprobanteId', ParseIntPipe) comprobanteId: number, @User() user: any) {
    return this.bajaSunat.estado(user.empresaId, comprobanteId);
  }

  /** Baja en SUNAT sin nota de crédito: comprobante no entregado y dentro de los 7 días. */
  @Post(':comprobanteId/baja-sunat')
  @Auditar(AUD.comprobanteAnular)
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  darDeBajaSunat(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() input: { motivo?: string; noEntregado?: boolean },
    @User() user: any,
  ) {
    verificarPuedeAnularComprobante(user);
    return this.bajaSunat.solicitar(user.empresaId, { id: user.id, nombre: user.nombre }, comprobanteId, input);
  }

  @Patch(':comprobanteId/anular')
  @Auditar(AUD.comprobanteAnular)
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async anularComprobante(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() input: any,
    @User() user: any,
  ) {
    verificarPuedeAnularComprobante(user);
    return this.service.anularComprobante(
      comprobanteId,
      input?.motivo,
      user.empresaId,
    );
  }

  // Notas de venta → elegir varias del mismo cliente → Cobrar.
  @Post('cobrar-varias')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async cobrarVarias(@Body() input: any, @User() user: any) {
    return this.service.cobrarVarias(user.empresaId, user.id, input);
  }

  // Notas de venta → elegir varias (de clientes distintos) → una boleta por
  // cada nota. Primero se revisa qué sale; luego el panel emite una por una.
  @Post('boletas-por-nota/revisar')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async revisarBoletasPorNota(@Body() input: any, @User() user: any) {
    exigirTipoDocPermitido(user, '03');
    return this.service.revisarBoletasPorNota(user.empresaId, input?.ids);
  }

  /** Emite la boleta de UNA nota, igual que convertirla desde su menú. */
  @Post('boletas-por-nota/:id')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async emitirBoletaDeNota(@Param('id', ParseIntPipe) id: number, @User() user: any) {
    exigirTipoDocPermitido(user, '03');
    const { dto, documento, sedeId } = await this.service.boletaDeNotaParaEmitir(user.empresaId, id);
    // Las mismas reglas que al emitir la boleta desde el POS.
    verificarPuedeVenderEnSede(user, undefined, sedeId ?? undefined);
    verificarSinDescuentos(user, dto);
    exigirRestriccionesDeEmision(user, dto);
    const comp: any = await this.service.crearFormal(
      dto,
      user.empresaId,
      '03',
      user.id,
      user.sedeId ?? sedeId ?? undefined,
    );
    const boleta = `${comp.serie}-${comp.correlativo}`;
    if (await this.service.hayOtraConversion(id, comp.id)) {
      await this.service.eliminarComprobante(comp.id);
      throw new BadRequestException(`${documento}: ya se estaba emitiendo su boleta en otra ventana`);
    }
    try {
      await this.enviarSunat.execute(comp.id);
    } catch (error: any) {
      if (error instanceof SunatPayloadException) {
        // Error de datos: no se reintenta. Como en crearBoleta, se borra.
        try {
          await this.service.guardarLogErrorFatal({
            empresaId: comp.empresaId,
            usuarioId: user.id,
            serie: comp.serie,
            correlativo: comp.correlativo,
            tipoDoc: comp.tipoDoc,
            errorMsg: error.message,
          });
        } catch (_) {}
        try {
          await this.service.eliminarComprobante(comp.id);
        } catch (_) {
          await this.service.registrarErrorSunat(comp.id, error.message).catch(() => undefined);
        }
        throw new BadRequestException(`${documento}: SUNAT no acepta sus datos (${error.message})`);
      }
      // Red o SUNAT caído: la boleta queda y el reintento automático la envía.
      await this.service
        .registrarErrorSunat(comp.id, error?.message || 'Error desconocido al enviar a SUNAT')
        .catch(() => undefined);
      return { id, documento, boleta, comprobanteId: comp.id, estado: 'FALLIDO_ENVIO', mensaje: String(error?.message ?? '') };
    }
    const estado = await this.service.estadoSunatDe(comp.id);
    return { id, documento, boleta, comprobanteId: comp.id, estado, mensaje: null };
  }

  @Patch(':comprobanteId/completar-pago')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async completarPago(
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() input: any,
    @User() user: any,
  ) {
    // Soporta pagos parciales para: OT (Orden de Trabajo), NP (Nota de Pedido), NV (Nota de Venta), TICKET
    return this.service.completarPagoOT(
      comprobanteId,
      input,
      user.id,
      user.empresaId,
    );
  }

  @Patch(':comprobanteId/ot-estado')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async actualizarEstadoOT(
    @User() user: any,
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() input: { estadoOT: string; fechaRecojo?: string },
  ) {
    return this.service.actualizarEstadoOT(
      comprobanteId,
      input,
      user.empresaId,
    );
  }

  // Reasignar el vendedor de un comprobante ya emitido (retroactivo). No toca
  // el XML SUNAT: es solo atribución interna (panel, PDF y comisión).
  @Patch(':id/vendedor-campo')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async actualizarVendedorCampo(
    @Param('id', ParseIntPipe) id: number,
    @Body() input: { vendedorCampoId?: number | null; vendedorCampoNombre?: string | null },
    @User() user: any,
  ) {
    return this.service.actualizarVendedorCampo(
      user.empresaId,
      id,
      input.vendedorCampoId ?? null,
      user.rol,
    );
  }

  // Corregir el método de un cobro ya registrado, sin mover monto ni fecha.
  @Get(':id/medio-pago')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async obtenerCorreccionPago(
    @Param('id', ParseIntPipe) id: number,
    @User() user: any,
  ) {
    return this.service.obtenerCorreccionPago(id, user.empresaId);
  }

  @Patch(':id/medio-pago')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async corregirMedioPago(
    @Param('id', ParseIntPipe) id: number,
    @Body() input: any,
    @User() user: any,
  ) {
    return this.service.corregirMedioPago(id, user.empresaId, user.id, input);
  }

  /** Marca o corrige el canal por el que llegó la venta (vacío = sin canal). */
  @Patch(':id/canal-venta')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async cambiarCanalVenta(
    @Param('id', ParseIntPipe) id: number,
    @Body() input: { canalVenta?: string | null },
    @User() user: any,
  ) {
    return this.service.cambiarCanalVenta(id, user.empresaId, input?.canalVenta);
  }

  // Editar una Nota de Venta (NV) in-place: revierte y re-aplica stock, pagos y
  // comisiones. Editable esté COMPLETADO o PENDIENTE de pago.
  @Patch(':id/nota-venta')
  @Auditar(AUD.notaVentaEditar)
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async editarNotaVenta(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CrearComprobanteDto,
    @User() user: any,
  ) {
    // Un vendedor edita lo suyo; con "Solo notas de pedido", solo sus pedidos.
    const dueno = await this.service.duenoDelComprobante(id, user.empresaId);
    if (dueno) exigirPuedeEditarNota(user, dueno);
    verificarSinDescuentos(user, dto);
    aplicarPermisoDescontarStock(user, dto as any);
    const effectiveSedeId = user.sedeId ?? (dto as any)?.sedeId ?? undefined;
    return this.service.editarNotaVenta(
      id,
      dto,
      user.empresaId,
      user.id,
      effectiveSedeId,
    );
  }

  @Patch(':id')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async actualizarCotizacion(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CrearComprobanteDto,
    @User() user: any,
  ) {
    if (dto.tipoDoc !== 'COT') {
      throw new BadRequestException('Solo se pueden editar cotizaciones');
    }
    verificarSinDescuentos(user, dto);
    return this.service.actualizarCotizacion(id, dto, user.empresaId);
  }

  // Crear endpoints (stubs: la lógica completa de emitir + enviar SUNAT se implementa en una segunda fase)
  @Post('boleta')
  @UseInterceptors(IdempotenciaPanelInterceptor)
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async crearBoleta(@User() user: any, @Body() dto: CrearComprobanteDto) {
    exigirTipoDocPermitido(user, '03');
    verificarPuedeVenderEnSede(user, undefined, dto?.sedeId);
    await this.verificarDescuentos(user, dto);
    exigirRestriccionesDeEmision(user, dto);
    let comp;
    try {
      console.log(
        '[crearBoleta] Starting - empresaId:',
        user.empresaId,
        'dto:',
        JSON.stringify(dto),
      );
      const effectiveSedeId = user.sedeId ?? dto?.sedeId ?? undefined;
      await this.empresaService.obtenerMiEmpresa(user.empresaId);
      console.log('[crearBoleta] Creating comprobante...');
      comp = await this.service.crearFormal(
        dto,
        user.empresaId,
        '03',
        user.id,
        effectiveSedeId,
      );
      console.log(
        '[crearBoleta] Comprobante created:',
        comp.id,
        '- Sending to SUNAT...',
      );
      const sunatResp = await this.enviarSunat.execute(comp.id);
      console.log(
        '[crearBoleta] SUNAT response:',
        this.summarizeSunatResponse(sunatResp),
      );
      return { ...sunatResp, comprobanteId: comp.id };
    } catch (error: any) {
      console.error('[crearBoleta] ERROR:', error.message);
      if (comp?.id) {
        if (error instanceof SunatPayloadException) {
          // Error de datos fatal: guardar log y eliminar el comprobante
          try {
            await this.service.guardarLogErrorFatal({
              empresaId: comp.empresaId,
              usuarioId: user.id,
              serie: comp.serie,
              correlativo: comp.correlativo,
              tipoDoc: comp.tipoDoc,
              errorMsg: error.message,
            });
          } catch (_) {}
          let deleted = false;
          try {
            await this.service.eliminarComprobante(comp.id);
            deleted = true;
          } catch (_) {}
          // Si no se pudo eliminar: marcar FALLIDO_ENVIO para que el usuario pueda descartarlo
          if (!deleted) {
            try {
              await this.service.registrarErrorSunat(comp.id, error.message);
            } catch (_) {}
          }
          throw new BadRequestException(
            `El comprobante no pudo enviarse a SUNAT porque los datos son inválidos: ${error.message}. ` +
              `Por favor revise los datos ingresados y vuelva a intentarlo.`,
          );
        }
        // Error de red/SUNAT transitorio → guardar como FALLIDO_ENVIO para reintento automático
        try {
          await this.service.registrarErrorSunat(
            comp.id,
            error.message || 'Error desconocido al enviar a SUNAT',
          );
        } catch (innerError) {
          console.error('Error registrando fallo en BD:', innerError);
        }
      }
      throw error;
    }
  }
  @Post('factura')
  @UseInterceptors(IdempotenciaPanelInterceptor)
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async crearFactura(@User() user: any, @Body() dto: CrearComprobanteDto) {
    exigirTipoDocPermitido(user, '01');
    verificarPuedeVenderEnSede(user, undefined, dto?.sedeId);
    await this.verificarDescuentos(user, dto);
    exigirRestriccionesDeEmision(user, dto);
    let comp;
    try {
      console.log(
        '[crearFactura] Starting - empresaId:',
        user.empresaId,
        'dto:',
        JSON.stringify(dto),
      );
      const effectiveSedeId = user.sedeId ?? dto?.sedeId ?? undefined;
      await this.empresaService.obtenerMiEmpresa(user.empresaId);
      console.log('[crearFactura] Creating comprobante...');
      comp = await this.service.crearFormal(
        dto,
        user.empresaId,
        '01',
        user.id,
        effectiveSedeId,
      );
      console.log(
        '[crearFactura] Comprobante created:',
        comp.id,
        '- Sending to SUNAT...',
      );
      const sunatResp = await this.enviarSunat.execute(comp.id);
      console.log(
        '[crearFactura] SUNAT response:',
        this.summarizeSunatResponse(sunatResp),
      );
      return { ...sunatResp, comprobanteId: comp.id };
    } catch (error: any) {
      console.error('[crearFactura] ERROR:', error.message);
      if (comp?.id) {
        if (error instanceof SunatPayloadException) {
          try {
            await this.service.guardarLogErrorFatal({
              empresaId: comp.empresaId,
              usuarioId: user.id,
              serie: comp.serie,
              correlativo: comp.correlativo,
              tipoDoc: comp.tipoDoc,
              errorMsg: error.message,
            });
          } catch (_) {}
          let deleted = false;
          try {
            await this.service.eliminarComprobante(comp.id);
            deleted = true;
          } catch (_) {}
          if (!deleted) {
            try {
              await this.service.registrarErrorSunat(comp.id, error.message);
            } catch (_) {}
          }
          throw new BadRequestException(
            `El comprobante no pudo enviarse a SUNAT porque los datos son inválidos: ${error.message}. ` +
              `Por favor revise los datos ingresados y vuelva a intentarlo.`,
          );
        }
        try {
          await this.service.registrarErrorSunat(
            comp.id,
            error.message || 'Error desconocido al enviar a SUNAT',
          );
        } catch (innerError) {
          console.error('Error registrando fallo en BD:', innerError);
        }
      }
      throw error;
    }
  }
  @Post('nota-credito')
  @Auditar(AUD.notaCredito)
  @UseInterceptors(IdempotenciaPanelInterceptor)
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async crearNotaCredito(@User() user: any, @Body() dto: CrearComprobanteDto) {
    try {
      console.log('[crearNotaCredito] Starting - empresaId:', user.empresaId);
      const effectiveSedeId = user.sedeId ?? dto?.sedeId ?? undefined;
      await this.empresaService.obtenerMiEmpresa(user.empresaId);
      const comp = await this.service.crearFormal(
        dto,
        user.empresaId,
        '07',
        user.id,
        effectiveSedeId,
      );
      const sunatResp = await this.enviarSunat.execute(comp.id);
      return sunatResp;
    } catch (error: any) {
      console.error('[crearNotaCredito] ERROR:', error.message, error.stack);
      throw error;
    }
  }

  private summarizeSunatResponse(resp: any): Record<string, any> {
    return {
      status: resp?.status ?? null,
      message: resp?.message ?? null,
      documentId: resp?.documentId ?? resp?.data?.id ?? null,
      externalId: resp?.externalId ?? resp?.data?.external_id ?? null,
      numberFull: resp?.number_full ?? resp?.data?.number_full ?? null,
      hasLinks: Boolean(resp?.links),
      hasXml: Boolean(resp?.links?.xml),
      hasPdf: Boolean(resp?.links?.pdf),
      hasCdr: Boolean(resp?.links?.cdr),
    };
  }
  @Post('nota-debito')
  @UseInterceptors(IdempotenciaPanelInterceptor)
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async crearNotaDebito(@User() user: any, @Body() dto: CrearComprobanteDto) {
    try {
      console.log('[crearNotaDebito] Starting - empresaId:', user.empresaId);
      const effectiveSedeId = user.sedeId ?? dto?.sedeId ?? undefined;
      await this.empresaService.obtenerMiEmpresa(user.empresaId);
      const comp = await this.service.crearFormal(
        dto,
        user.empresaId,
        '08',
        user.id,
        effectiveSedeId,
      );
      const sunatResp = await this.enviarSunat.execute(comp.id);
      return sunatResp;
    } catch (error: any) {
      console.error('[crearNotaDebito] ERROR:', error.message, error.stack);
      throw error;
    }
  }
  @Post('informal')
  @UseInterceptors(IdempotenciaPanelInterceptor)
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async crearComprobanteInformal(
    @User() user: any,
    @Body() dto: CrearComprobanteDto,
  ) {
    verificarPuedeVenderEnSede(user, dto?.tipoDoc, dto?.sedeId);
    // El cupón del pedido de tienda es el único descuento que se le permite al
    // cajero con candado.
    await this.verificarDescuentos(user, dto);
    exigirRestriccionesDeEmision(user, dto);
    exigirTipoDocPermitido(user, dto?.tipoDoc);
    aplicarPermisoDescontarStock(user, dto);
    // Pedido → Nota de venta: un vendedor convierte solo sus propios pedidos.
    if (dto?.comprobanteOrigenId != null) {
      const origen = await this.service.duenoDelComprobante(
        Number(dto.comprobanteOrigenId),
        user.empresaId,
      );
      if (origen?.tipoDoc === 'NP') exigirPedidoPropio(user, origen);
    }
    const effectiveSedeId = user.sedeId ?? dto?.sedeId ?? undefined;
    const comp = await this.service.crearInformal(
      dto,
      user.empresaId,
      user.id,
      effectiveSedeId,
    );
    return comp;
  }

  // ======================================================================
  // IMPORTACIÓN de comprobantes YA emitidos (registro interno, sin SUNAT)
  // ======================================================================

  /**
   * Registra una Factura/Boleta ya emitida a SUNAT sin reenviarla. Guarda la
   * serie/correlativo del documento original y queda en estado EMITIDO.
   * IMPORTANTE: NO se llama a enviarSunat.execute.
   */
  @Post('importar')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async importarComprobante(
    @User() user: any,
    @Body() dto: ImportarComprobanteDto,
  ) {
    if (dto.tipoDoc !== '01' && dto.tipoDoc !== '03') {
      throw new BadRequestException(
        'Solo se pueden importar Facturas (01) o Boletas (03).',
      );
    }
    verificarPuedeVenderEnSede(user, undefined, dto?.sedeId);
    const effectiveSedeId = user.sedeId ?? dto?.sedeId ?? undefined;
    const comp = await this.service.crearFormal(
      dto,
      user.empresaId,
      dto.tipoDoc,
      user.id,
      effectiveSedeId,
      {
        importado: true,
        afectarStock: dto.afectarStock,
        afectarCaja: dto.afectarCaja,
      },
    );
    return { comprobanteId: comp.id, serie: comp.serie, correlativo: comp.correlativo };
  }

  /**
   * Sube el XML de una Factura/Boleta emitida y devuelve los datos parseados
   * para prellenar el formulario de importación (no persiste nada).
   */
  @Post('importar/parse-xml')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  @UseInterceptors(FileInterceptor('file', xmlUploadOptions))
  async importarParseXml(
    @User() user: any,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file?.buffer) {
      throw new BadRequestException('No se recibió ningún archivo XML');
    }
    return this.service.parseXmlVenta(user.empresaId, file.buffer);
  }

  /**
   * Carga masiva: recibe varios XML y registra cada uno como comprobante
   * importado. Cada documento se procesa de forma independiente; el resultado
   * detalla importados, duplicados y errores.
   */
  @Post('importar/lote')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  @UseInterceptors(FilesInterceptor('files', 200, xmlUploadOptions))
  async importarLote(
    @User() user: any,
    @UploadedFiles() files: Express.Multer.File[],
    @Body() body: any,
  ) {
    if (!files?.length) {
      throw new BadRequestException('No se recibieron archivos XML');
    }
    verificarPuedeVenderEnSede(user);
    const effectiveSedeId = user.sedeId ?? undefined;
    // Flags opcionales (llegan como string en multipart). Default: true.
    const afectarStock = body?.afectarStock !== 'false';
    const afectarCaja = body?.afectarCaja !== 'false';

    const importados: any[] = [];
    const errores: any[] = [];

    for (const file of files) {
      const nombreArchivo = file.originalname;
      try {
        const parsed = await this.service.parseXmlVenta(
          user.empresaId,
          file.buffer,
        );
        const total = parsed.totales?.mtoImpVenta ?? 0;
        const son = numeroALetras(total)
          .toUpperCase()
          .replace(/ Y (\d{2}\/100)$/, ' CON $1');
        const leyenda = `SON: ${son} ${
          parsed.tipoMoneda === 'USD' ? 'DÓLARES AMERICANOS' : 'SOLES'
        }`;

        // Resolver cliente: si no está registrado y el documento tiene RUC/DNI,
        // se reporta como error para que el usuario lo cree antes de reintentar.
        let clienteId = parsed.cliente?.clienteId ?? undefined;
        let clienteName = parsed.clienteName || 'CLIENTES VARIOS';
        if (!clienteId) {
          if (parsed.cliente?.numDoc) {
            errores.push({
              archivo: nombreArchivo,
              documento: `${parsed.serie}-${parsed.correlativo}`,
              motivo: `Cliente ${parsed.cliente.numDoc} (${
                parsed.cliente.nombre || 's/n'
              }) no está registrado. Créalo y reintenta.`,
            });
            continue;
          }
          clienteName = 'CLIENTES VARIOS';
        }

        const input: any = {
          serie: parsed.serie,
          correlativo: parsed.correlativo,
          tipoDoc: parsed.tipoDoc,
          fechaEmision: parsed.fechaEmision,
          tipoMoneda: parsed.tipoMoneda,
          formaPagoTipo: 'CONTADO',
          formaPagoMoneda: parsed.tipoMoneda,
          medioPago: 'Efectivo',
          clienteId,
          clienteName,
          leyenda,
          detalles: parsed.detalles.map((d: any) => ({
            productoId: d.productoId ?? null,
            descripcion: d.descripcion,
            cantidad: d.cantidad,
            nuevoValorUnitario: d.nuevoValorUnitario,
            unidadVenta: d.unidadVenta,
            tipoAfectacionIGV: d.tipoAfectacionIGV,
          })),
        };

        const comp = await this.service.crearFormal(
          input,
          user.empresaId,
          parsed.tipoDoc as '01' | '03',
          user.id,
          effectiveSedeId,
          { importado: true, afectarStock, afectarCaja },
        );
        importados.push({
          archivo: nombreArchivo,
          comprobanteId: comp.id,
          documento: `${comp.serie}-${comp.correlativo}`,
        });
      } catch (error: any) {
        errores.push({
          archivo: nombreArchivo,
          motivo: error?.message || 'Error al importar el documento',
        });
      }
    }

    return {
      total: files.length,
      importados: importados.length,
      conError: errores.length,
      detalleImportados: importados,
      detalleErrores: errores,
    };
  }

  // ======================================================================
  // IMPORTACIÓN de NOTAS DE VENTA históricas (tipoDoc 'NV') desde Excel/CSV
  // NO se envía nada a SUNAT. Preserva serie/correlativo original.
  // ======================================================================

  /** Descarga la plantilla .xlsx con encabezados y filas de ejemplo. */
  @Get('importar/nota-venta/plantilla')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async plantillaNotaVenta(@Res() res: Response) {
    const buffer = this.importarNotaVenta.plantilla();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename=plantilla_notas_de_venta.xlsx',
    );
    res.end(buffer);
  }

  /** Importa UNA Nota de venta (una NV con sus líneas) en formato JSON. */
  @Post('importar/nota-venta')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async importarNotaVentaUna(
    @User() user: any,
    @Body() dto: ImportarNotaVentaDto,
  ) {
    verificarPuedeVenderEnSede(user);
    const effectiveSedeId = user.sedeId ?? undefined;
    const comp = await this.importarNotaVenta.importarUno(
      user.empresaId,
      user.id,
      effectiveSedeId,
      dto,
    );
    return {
      comprobanteId: comp.id,
      serie: comp.serie,
      correlativo: comp.correlativo,
    };
  }

  /** Carga masiva de Notas de venta desde un Excel/CSV. */
  @Post('importar/nota-venta/lote')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  @UseInterceptors(FileInterceptor('file', spreadsheetUploadOptions))
  async importarNotaVentaLote(
    @User() user: any,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: any,
  ) {
    if (!file?.buffer) {
      throw new BadRequestException('No se recibió ningún archivo Excel/CSV.');
    }
    verificarPuedeVenderEnSede(user);
    // Flags llegan como string en multipart. Default: APAGADOS (histórico).
    const afectarStock = body?.afectarStock === 'true';
    const afectarCaja = body?.afectarCaja === 'true';
    const effectiveSedeId = user.sedeId ?? undefined;
    return this.importarNotaVenta.importarLote(
      user.empresaId,
      user.id,
      effectiveSedeId,
      file.buffer,
      { afectarStock, afectarCaja },
    );
  }

  @Post('ot')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async crearOT(@User() user: any, @Body() dto: any) {
    exigirTipoDocPermitido(user, 'OT');
    verificarSinDescuentos(user, dto);
    exigirRestriccionesDeEmision(user, dto);
    const effectiveSedeId = user.sedeId ?? dto?.sedeId ?? undefined;
    return this.service.crearOT(dto, user.empresaId, user.id, effectiveSedeId);
  }

  /**
   * Genera (o devuelve) el PDF del comprobante. `formato` acepta ticket | a4 | a5
   * y renderiza la MISMA plantilla del servidor en los tres tamaños, para que la
   * web y la app impriman exactamente el mismo documento. Por defecto a4, que es
   * el que queda cacheado en s3PdfUrl.
   */
  @Post(':id/generar-pdf')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA', 'ADMIN_SISTEMA')
  async generarPdf(
    @Param('id', ParseIntPipe) id: number,
    @User() user: any,
    @Query('force') force?: string,
    @Query('formato') formato?: string,
  ) {
    const pdfUrl = await this.service.generarYSubirPdf(
      id,
      {
        empresaId: user.empresaId,
        rol: user.rol,
      },
      force === 'true' || force === '1',
      normalizarFormatoPdf(formato),
    );
    return { pdfUrl };
  }

  @Post(':id/enviar-email')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA', 'ADMIN_SISTEMA')
  async enviarEmail(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { email: string },
    @User() user: any,
  ) {
    if (!body?.email)
      throw new BadRequestException('El campo email es requerido');
    await this.service.enviarEmailComprobante(id, body.email, {
      empresaId: user.empresaId,
      rol: user.rol,
    });
    return { message: 'Correo enviado correctamente' };
  }

  @Post(':id/enviar-whatsapp')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA', 'ADMIN_SISTEMA')
  async enviarWhatsApp(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { celular: string; mensaje?: string },
    @User() user: any,
  ) {
    if (!body?.celular)
      throw new BadRequestException('El campo celular es requerido');
    await this.service.enviarWhatsAppComprobante(
      id,
      body.celular,
      { usuarioId: user.id, empresaId: user.empresaId, rol: user.rol },
      typeof body.mensaje === 'string' ? body.mensaje.slice(0, 1000) : undefined,
    );
    return { message: 'Mensaje de WhatsApp enviado correctamente' };
  }

  @Post(':id/enviar-sunat')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async enviarASunat(
    @User() user: any,
    @Param('id', ParseIntPipe) id: number,
  ) {
    await this.service.asegurarDeLaEmpresa(id, user.empresaId);
    return this.enviarSunat.execute(id);
  }

  // Devuelve el comprobante completo de cualquier empresa: solo el equipo de la plataforma.
  @Post(':id/debug-xml')
  @Roles('ADMIN_SISTEMA')
  async debugXml(@Param('id', ParseIntPipe) id: number) {
    return this.enviarSunat.debugPayload(id);
  }

  // ========================
  // DEBUG: Simulate SUNAT failure for testing retry logic
  // ========================

  @Post('debug/simulate-sunat-failure')
  @Roles('ADMIN_SISTEMA')
  async activarSimulacionFallo() {
    this.enviarSunat.simulateSunatFailure = true;
    return {
      message:
        '⚠️ Modo simulación ACTIVADO: Los siguientes envíos a SUNAT fallarán intencionalmente',
      simulateSunatFailure: true,
    };
  }

  @Post('debug/disable-simulation')
  @Roles('ADMIN_SISTEMA')
  async desactivarSimulacion() {
    this.enviarSunat.simulateSunatFailure = false;
    return {
      message:
        '✅ Modo simulación DESACTIVADO: Envíos a SUNAT funcionarán normalmente',
      simulateSunatFailure: false,
    };
  }

  @Get('debug/simulation-status')
  @Roles('ADMIN_SISTEMA')
  async estadoSimulacion() {
    return {
      simulateSunatFailure: this.enviarSunat.simulateSunatFailure,
      message: this.enviarSunat.simulateSunatFailure
        ? '⚠️ Modo simulación ACTIVO: Los envíos fallarán intencionalmente'
        : '✅ Modo normal: Envíos funcionando correctamente',
    };
  }

  @Get('debug/fallidos')
  @Roles('ADMIN_SISTEMA')
  async listarFallidos() {
    // Usado para testing: ver qué comprobantes están marcados para reintento
    // (Requiere inyectar PrismaService al controller, por simplicidad lo haremos vía service)
    return {
      message:
        'Usa la query SQL: SELECT * FROM "Comprobante" WHERE "estadoEnvioSunat" = \'FALLIDO_ENVIO\'',
    };
  }
}
