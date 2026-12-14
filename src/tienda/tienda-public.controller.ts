import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  HttpCode,
  Res,
  Headers,
  Logger,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { imageUploadOptions } from '../common/utils/multer.config';
import type { Response } from 'express';
import { TiendaService } from './tienda.service';
import { CrearPedidoDto } from './dto/crear-pedido.dto';
import { DisponibilidadCarritoDto } from './dto/disponibilidad-carrito.dto';
import { ValidarCuponTiendaDto } from './cupones/dto/cupon-tienda.dto';
import { ConsultarGiftCardDto } from './gift-cards/dto/gift-card-tienda.dto';
import { CotizarCarritoTiendaDto } from './promociones/dto/promocion-tienda.dto';
import { ModificadoresService } from '../modificadores/modificadores.service';
import { CuentaClienteService } from './retencion/cuenta-cliente.service';
import { CarritosAbandonadosService } from './retencion/carritos-abandonados.service';
import { CABECERA_SESION } from './retencion/retencion-public.controller';

/**
 * `?sede=<id>`: sede elegida por el comprador. Solo cuenta si la tienda está en
 * modo CLIENTE; en SEDE y TODAS se ignora (ver stock-tienda.ts). Una sede que
 * no está habilitada cae a la de por defecto en las lecturas.
 */
@Controller('public/store')
export class TiendaPublicController {
  private readonly logger = new Logger(TiendaPublicController.name);

  constructor(
    private readonly tiendaService: TiendaService,
    private readonly modificadoresService: ModificadoresService,
    private readonly cuentas: CuentaClienteService,
    private readonly carritos: CarritosAbandonadosService,
  ) {}

  @Get(':slug')
  async obtenerTienda(@Param('slug') slug: string) {
    return this.tiendaService.obtenerTiendaPorSlug(slug);
  }

  @Get(':slug/products')
  async obtenerProductos(
    @Param('slug') slug: string,
    @Query('page') page = '1',
    @Query('limit') limit = '30',
    @Query('search') search = '',
    @Query('category') category = '',
    @Query('minPrice') minPrice = '',
    @Query('maxPrice') maxPrice = '',
    @Query('brand') brand = '',
    @Query('wholesale') wholesale = '',
    @Query('atributos') atributos = '',
    @Query('sede') sede?: string,
    @Query('organo') organo = '',
    @Query('sistema') sistema = '',
    // Orden y "solo con stock": se validan en orden-catalogo.ts (un valor
    // desconocido es `relevancia`, nunca un error).
    @Query('sort') sort?: unknown,
    @Query('enStock') enStock?: unknown,
    // `attr[Talla]=M,L`, `enOferta`, `marca`: se validan en filtros-catalogo.ts
    // (lo que no se entiende se ignora).
    @Query() query: Record<string, unknown> = {},
  ) {
    const texto = (v: unknown) => (typeof v === 'string' ? v : '');
    const precio = (v: unknown) => {
      const n = typeof v === 'string' && v.trim() ? Number(v) : NaN;
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };
    const isWholesale = wholesale === 'true';

    return this.tiendaService.obtenerProductosTienda(
      slug,
      Number(page) || 1,
      Number(limit) || 30,
      texto(search),
      texto(category) || (Array.isArray(category) ? (category as unknown[]).filter((c) => typeof c === 'string').join(',') : ''),
      precio(minPrice),
      precio(maxPrice),
      texto(brand),
      isWholesale,
      texto(atributos),
      sede,
      texto(organo),
      texto(sistema),
      { sort, enStock, query },
    );
  }

  /**
   * Facetas del catálogo (conteos por categoría, marca, atributo, rango de
   * precio, en stock y en oferta) con los mismos filtros que /products.
   */
  @Get(':slug/facetas')
  async obtenerFacetas(
    @Param('slug') slug: string,
    @Query() query: Record<string, unknown> = {},
  ) {
    return this.tiendaService.obtenerFacetasTienda(slug, query);
  }

  @Get(':slug/categories')
  async obtenerCategorias(
    @Param('slug') slug: string,
    @Query('sede') sede?: string,
  ) {
    return this.tiendaService.obtenerCategoriasTienda(slug, sede);
  }

  @Get(':slug/brands')
  async obtenerMarcas(@Param('slug') slug: string, @Query('sede') sede?: string) {
    return this.tiendaService.obtenerMarcasTienda(slug, sede);
  }

  /** Chips del filtro "Órganos" y "Sistemas" (solo los que tiene el catálogo). */
  @Get(':slug/organos-sistemas')
  async obtenerOrganosSistemas(@Param('slug') slug: string, @Query('sede') sede?: string) {
    return this.tiendaService.obtenerOrganosSistemasTienda(slug, sede);
  }

  @Get(':slug/price-range')
  async obtenerRangoPrecios(
    @Param('slug') slug: string,
    @Query('sede') sede?: string,
  ) {
    return this.tiendaService.obtenerRangoPreciosTienda(slug, sede);
  }

  @Get(':slug/products/:id')
  async obtenerProductoDetalle(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Query('sede') sede?: string,
  ) {
    return this.tiendaService.obtenerProductoDetalle(slug, +id, sede);
  }

  @Get(':slug/products/:id/reviews')
  async listarReviewsProducto(
    @Param('slug') slug: string,
    @Param('id') id: string,
  ) {
    return this.tiendaService.listarReviewsPublicas(slug, +id);
  }

  @Post(':slug/products/:id/reviews')
  async crearReviewProducto(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    return this.tiendaService.crearReviewPublica(slug, +id, dto);
  }

  @Get(':slug/products/:id/related')
  async obtenerProductosRelacionados(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Query('sede') sede?: string,
  ) {
    return this.tiendaService.obtenerProductosRelacionados(slug, +id, 10, sede);
  }

  @Get(':slug/payment-config')
  async obtenerConfiguracionPago(@Param('slug') slug: string) {
    return this.tiendaService.obtenerConfiguracionPago(slug);
  }

  @Get(':slug/shipping-config')
  async obtenerConfiguracionEnvio(@Param('slug') slug: string) {
    return this.tiendaService.obtenerConfiguracionEnvioPublica(slug);
  }

  /** Distritos para el delivery con la tarifa de su zona: `?q=miraf`. */
  @Get(':slug/envio/distritos')
  async distritosEnvio(@Param('slug') slug: string, @Query('q') q: string) {
    return this.tiendaService.buscarDistritosEnvio(slug, q);
  }

  /** Agencias de Shalom u Olva para elegir dónde recoger (solo las que la tienda ofrece). */
  @Get(':slug/agencias/:courier')
  async agencias(@Param('slug') slug: string, @Param('courier') courier: string) {
    return this.tiendaService.agenciasParaTienda(slug, courier);
  }

  @Get('track/:codigo')
  async rastrearPedido(@Param('codigo') codigo: string) {
    return this.tiendaService.obtenerPedidoPorCodigo(codigo);
  }

  // ==================== COMBOS ====================

  @Get(':slug/combos')
  async obtenerCombos(@Param('slug') slug: string, @Query('sede') sede?: string) {
    return this.tiendaService.obtenerCombosTienda(slug, sede);
  }

  @Get(':slug/combos/:id')
  async obtenerComboDetalle(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Query('sede') sede?: string,
  ) {
    return this.tiendaService.obtenerComboDetalle(slug, +id, sede);
  }

  @Get(':slug/combos/:id/stock')
  async verificarStockCombo(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Query('sede') sede?: string,
  ) {
    return this.tiendaService.verificarStockCombo(slug, +id, sede);
  }

  /** Revalida el carrito con el stock de la sede (o del modo de la tienda). */
  @Post(':slug/carrito/disponibilidad')
  @HttpCode(200)
  async disponibilidadCarrito(
    @Param('slug') slug: string,
    @Body() dto: DisponibilidadCarritoDto,
  ) {
    return this.tiendaService.disponibilidadCarrito(slug, dto);
  }

  // ==================== MODIFICADORES ====================

  @Get(':slug/products/:id/modifiers')
  async obtenerModificadoresProducto(
    @Param('slug') slug: string,
    @Param('id') id: string,
  ) {
    // slug se usa para validar que el producto pertenece a esa tienda
    return this.modificadoresService.obtenerModificadoresProductoPublico(+id);
  }

  // ==================== PEDIDOS ====================

  /**
   * "Aplicar cupón" del checkout. Responde 200 aun si el código no sirve
   * (`valido: false` + motivo); el intento fallido lo cuenta el límite por IP
   * de rate-limit.middleware vía `res.locals.cuponRechazado`.
   */
  @Post(':slug/cupon/validar')
  @HttpCode(200)
  async validarCupon(
    @Param('slug') slug: string,
    @Body() dto: ValidarCuponTiendaDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.tiendaService.validarCuponPublico(slug, dto);
    if (!r.valido) res.locals.cuponRechazado = true;
    return r;
  }

  /**
   * "Usar gift card" del checkout: saldo y vencimiento. Como el cupón,
   * responde 200 aunque no sirva y el intento fallido cuenta para el límite
   * por IP (rate-limit.middleware).
   */
  @Post(':slug/gift-card/consultar')
  @HttpCode(200)
  async consultarGiftCard(
    @Param('slug') slug: string,
    @Body() dto: ConsultarGiftCardDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.tiendaService.consultarGiftCardPublico(slug, dto.codigo);
    if (!r.valido) res.locals.cuponRechazado = true;
    return r;
  }

  /** Promociones vigentes (nombre, insignia y a qué productos aplican). */
  @Get(':slug/promociones')
  async promociones(@Param('slug') slug: string) {
    return this.tiendaService.promocionesPublicas(slug);
  }

  /**
   * Desglose del carrito con promociones (y el cupón, si viene). Un código
   * que no sirve cuenta para el límite de intentos igual que en "validar".
   */
  @Post(':slug/carrito/cotizar')
  @HttpCode(200)
  async cotizarCarrito(
    @Param('slug') slug: string,
    @Body() dto: CotizarCarritoTiendaDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.tiendaService.cotizarCarritoPublico(slug, dto);
    if (r.cupon && !r.cupon.valido) res.locals.cuponRechazado = true;
    return r;
  }

  /**
   * Captura del pago (Yape/Plin/transferencia) antes de crear el pedido: así
   * el pedido nace con su voucher o no nace (pago-tienda.ts). Devuelve la
   * referencia que va en `voucherKey`. Límite por IP en rate-limit.middleware.
   */
  @Post(':slug/voucher')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('foto', imageUploadOptions))
  subirVoucher(@Param('slug') slug: string, @UploadedFile() foto: Express.Multer.File) {
    return this.tiendaService.subirVoucherPago(slug, foto);
  }

  /**
   * Con sesión del comprador (cabecera x-cliente-tienda de ESTA tienda) el
   * pedido queda en su cuenta; sin ella, o con una que no sirve, se compra
   * como invitado igual que siempre (nunca se rechaza la compra por eso).
   */
  @Post(':slug/orders')
  async crearPedido(
    @Param('slug') slug: string,
    @Body() dto: CrearPedidoDto,
    @Headers(CABECERA_SESION) sesion?: string,
  ) {
    const empresaId = sesion ? await this.tiendaService.obtenerEmpresaIdPorSlug(slug).catch(() => null) : null;
    const cliente = empresaId && sesion ? await this.cuentas.autenticar(empresaId, sesion) : null;
    const pedido = await this.tiendaService.crearPedido(slug, dto, { clienteTiendaId: cliente?.id ?? null });
    // Comprar detiene los recordatorios de carrito de ese comprador.
    void this.carritos
      .alCrearPedido(pedido.empresaId, pedido, dto.carritoToken)
      .catch((e) => this.logger.warn(`Carrito abandonado tras el pedido ${pedido.id}: ${e?.message ?? e}`));
    return pedido;
  }
}
