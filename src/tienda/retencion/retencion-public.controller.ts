import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseIntPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { clientIp } from '../../common/security/rate-limit.middleware';
import { CuentaClienteService } from './cuenta-cliente.service';
import { CarritosAbandonadosService } from './carritos-abandonados.service';
import { SuscripcionService } from './suscripcion.service';
import {
  ActualizarPerfilDto,
  EnlaceDto,
  GuardarCarritoDto,
  GuardarDireccionDto,
  SolicitarCodigoDto,
  SuscribirDto,
  TokenCarritoDto,
  VerificarCodigoDto,
} from './dto/retencion.dto';

/**
 * Cabecera de la sesión del comprador. A propósito NO es `Authorization`: así
 * nunca se mezcla con el token del personal (ni lo lee su estrategia JWT).
 */
export const CABECERA_SESION = 'x-cliente-tienda';

/** Rutas públicas de la retención (cuenta, carrito guardado, baja, popup). */
@Controller('public/store/:slug')
export class RetencionPublicController {
  constructor(
    private readonly cuentas: CuentaClienteService,
    private readonly carritos: CarritosAbandonadosService,
    private readonly suscripcion: SuscripcionService,
  ) {}

  // ── Cuenta ────────────────────────────────────────────────────────────────

  @Get('cuenta/opciones')
  opciones(@Param('slug') slug: string) {
    return this.cuentas.opcionesPublicas(slug);
  }

  @Post('cuenta/codigo')
  @HttpCode(200)
  solicitarCodigo(@Param('slug') slug: string, @Body() dto: SolicitarCodigoDto, @Req() req: Request) {
    return this.cuentas.solicitarCodigo(slug, dto.destino, clientIp(req));
  }

  @Post('cuenta/verificar')
  @HttpCode(200)
  verificar(@Param('slug') slug: string, @Body() dto: VerificarCodigoDto, @Req() req: Request) {
    return this.cuentas.verificarCodigo(slug, dto.destino, dto.codigo, clientIp(req));
  }

  @Get('cuenta/me')
  perfil(@Param('slug') slug: string, @Headers(CABECERA_SESION) sesion?: string) {
    return this.cuentas.perfil(slug, sesion);
  }

  @Patch('cuenta/me')
  actualizar(@Param('slug') slug: string, @Body() dto: ActualizarPerfilDto, @Headers(CABECERA_SESION) sesion?: string) {
    return this.cuentas.actualizarPerfil(slug, sesion, dto);
  }

  @Delete('cuenta/me')
  eliminar(@Param('slug') slug: string, @Headers(CABECERA_SESION) sesion?: string) {
    return this.cuentas.eliminarCuenta(slug, sesion);
  }

  @Get('cuenta/puntos')
  misPuntos(@Param('slug') slug: string, @Headers(CABECERA_SESION) sesion?: string) {
    return this.cuentas.misPuntos(slug, sesion);
  }

  /** Programa de puntos (reglas) para el checkout, con o sin sesión. */
  @Get('puntos/programa')
  programaPuntos(@Param('slug') slug: string) {
    return this.cuentas.programaPuntos(slug);
  }

  @Get('cuenta/pedidos')
  pedidos(@Param('slug') slug: string, @Headers(CABECERA_SESION) sesion?: string) {
    return this.cuentas.misPedidos(slug, sesion);
  }

  @Post('cuenta/direcciones')
  crearDireccion(@Param('slug') slug: string, @Body() dto: GuardarDireccionDto, @Headers(CABECERA_SESION) sesion?: string) {
    return this.cuentas.guardarDireccion(slug, sesion, dto);
  }

  @Put('cuenta/direcciones/:id')
  editarDireccion(
    @Param('slug') slug: string,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: GuardarDireccionDto,
    @Headers(CABECERA_SESION) sesion?: string,
  ) {
    return this.cuentas.guardarDireccion(slug, sesion, dto, id);
  }

  @Delete('cuenta/direcciones/:id')
  borrarDireccion(@Param('slug') slug: string, @Param('id', ParseIntPipe) id: number, @Headers(CABECERA_SESION) sesion?: string) {
    return this.cuentas.borrarDireccion(slug, sesion, id);
  }

  @Post('cuenta/cerrar-sesiones')
  @HttpCode(200)
  cerrarSesiones(@Param('slug') slug: string, @Headers(CABECERA_SESION) sesion?: string) {
    return this.cuentas.cerrarSesiones(slug, sesion);
  }

  // ── Carrito abandonado ────────────────────────────────────────────────────

  @Post('carrito-guardado')
  @HttpCode(200)
  guardarCarrito(
    @Param('slug') slug: string,
    @Body() dto: GuardarCarritoDto,
    @Req() req: Request,
    @Headers(CABECERA_SESION) sesion?: string,
  ) {
    return this.carritos.guardar(slug, dto, clientIp(req), sesion);
  }

  @Post('carrito-guardado/quitar')
  @HttpCode(200)
  quitarCarrito(@Param('slug') slug: string, @Body() dto: TokenCarritoDto) {
    return this.carritos.quitar(slug, dto.token);
  }

  @Get('carrito-guardado/recuperar')
  recuperar(@Param('slug') slug: string, @Query('c') c: string) {
    return this.carritos.recuperar(slug, String(c ?? ''));
  }

  @Get('baja')
  infoBaja(@Param('slug') slug: string, @Query('c') c: string) {
    return this.carritos.infoBaja(slug, String(c ?? ''));
  }

  @Post('baja')
  @HttpCode(200)
  baja(@Param('slug') slug: string, @Body() dto: EnlaceDto) {
    return this.carritos.darseDeBaja(slug, dto.c);
  }

  // ── Popup de bienvenida ───────────────────────────────────────────────────

  @Post('suscribir')
  @HttpCode(200)
  suscribir(@Param('slug') slug: string, @Body() dto: SuscribirDto, @Req() req: Request) {
    return this.suscripcion.suscribir(slug, dto, clientIp(req));
  }
}
