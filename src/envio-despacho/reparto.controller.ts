/**
 * Reparto propio (PUNTO FERRETERO, fase 3).
 *
 * Dos paneles sobre los mismos despachos `PROPIOS`:
 *
 *  - `reparto/jefe/*`: el administrador o el usuario marcado como jefe de
 *    reparto. Ve el día, asigna, reprograma, devuelve y confirma cobros.
 *  - `reparto/mis-entregas*`: el motorizado (usuario ligado a un repartidor).
 *    Ve SOLO lo suyo, sin totales ni precios.
 *
 * Quién puede cada cosa lo decide `RepartoService` (`exigirJefe` /
 * `exigirMotorizado`), no el módulo de Ventas: ni el jefe ni el motorizado
 * necesitan permisos de ventas para usar su panel.
 *
 * No lleva `ComprobantePropioGuard` a propósito: ese guard acota al asesor a
 * las ventas que él emitió, y aquí el dueño del pedido no es quien lo vendió
 * sino quien lo reparte (la regla es el `repartidorId`).
 */
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { User } from '../common/decorators/user.decorator';
import { evidenciaUploadOptions } from '../common/utils/multer.config';
import { EvidenciaEntregaService } from './evidencia-entrega.service';
import { RepartoService } from './reparto.service';
import { horaRealDeAccion } from './reparto-propio';
import {
  AsignarRepartoDto,
  ConfirmarCobroDto,
  DeclararCobroDto,
  DevolverRepartoDto,
  JefePedidosQueryDto,
  MarcarEstadoRepartoDto,
  MisEntregasQueryDto,
  NoEntregadoDto,
  NotaEvidenciaRepartoDto,
  ReprogramarRepartoDto,
} from './dto/reparto.dto';

@UseGuards(JwtAuthGuard)
@Controller('reparto')
export class RepartoController {
  constructor(
    private readonly reparto: RepartoService,
    private readonly evidencias: EvidenciaEntregaService,
  ) {}

  // ───────────────────────────── Jefe ─────────────────────────────

  @Get('jefe/pedidos')
  pedidos(@User() user: any, @Query() q: JefePedidosQueryDto) {
    return this.reparto.pedidosDelJefe(user, q);
  }

  @Get('jefe/motorizados')
  motorizados(@User() user: any) {
    return this.reparto.motorizados(user);
  }

  @Post('jefe/asignar')
  asignar(@User() user: any, @Body() dto: AsignarRepartoDto) {
    return this.reparto.asignar(user, dto);
  }

  @Post('jefe/pedidos/:comprobanteId/reprogramar')
  reprogramar(
    @User() user: any,
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() dto: ReprogramarRepartoDto,
  ) {
    return this.reparto.reprogramar(user, comprobanteId, dto);
  }

  @Post('jefe/pedidos/:comprobanteId/devolver')
  devolver(
    @User() user: any,
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() dto: DevolverRepartoDto,
  ) {
    return this.reparto.devolver(user, comprobanteId, dto?.nota);
  }

  @Post('jefe/pedidos/:comprobanteId/confirmar-cobro')
  confirmarCobro(
    @User() user: any,
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() dto: ConfirmarCobroDto,
  ) {
    return this.reparto.confirmarCobro(user, comprobanteId, dto ?? {});
  }

  // ───────────────────────────── Motorizado ─────────────────────────────

  @Get('mis-entregas')
  misEntregas(@User() user: any, @Query() q: MisEntregasQueryDto) {
    return this.reparto.misEntregas(user, q);
  }

  @Patch('mis-entregas/:comprobanteId/estado')
  marcar(
    @User() user: any,
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() dto: MarcarEstadoRepartoDto,
  ) {
    return this.reparto.marcarEstado(user, comprobanteId, dto?.estado, dto);
  }

  @Post('mis-entregas/:comprobanteId/no-entregado')
  noEntregado(
    @User() user: any,
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() dto: NoEntregadoDto,
  ) {
    return this.reparto.noEntregado(user, comprobanteId, dto);
  }

  @Post('mis-entregas/:comprobanteId/cobro')
  cobro(
    @User() user: any,
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @Body() dto: DeclararCobroDto,
  ) {
    return this.reparto.declararCobro(user, comprobanteId, dto);
  }

  /**
   * La foto de la entrega, igual que desde el enlace público: siempre etapa
   * ENTREGA y sin marcar entregado (eso lo hace el motorizado con su botón).
   *
   * Queda firmada con el nombre de su repartidor y su `repartidorId`, no con
   * lo que venga en el formulario.
   */
  @Post('mis-entregas/:comprobanteId/evidencias')
  @UseInterceptors(FilesInterceptor('fotos', 6, evidenciaUploadOptions))
  async subirFotos(
    @User() user: any,
    @Param('comprobanteId', ParseIntPipe) comprobanteId: number,
    @UploadedFiles() fotos: Express.Multer.File[],
    @Body() dto: NotaEvidenciaRepartoDto,
  ) {
    const { empresaId, repartidor, usuarioId } = await this.reparto.entregaPropia(
      user,
      comprobanteId,
    );
    if (!fotos?.length) {
      throw new BadRequestException('No se adjuntó ninguna foto.');
    }
    return this.evidencias.registrar(
      comprobanteId,
      empresaId,
      fotos,
      {
        nota: dto?.nota,
        etapa: 'ENTREGA',
        repartidorId: repartidor.id,
        // Sin señal la foto sale después desde la cola: vale la hora en que se tomó.
        ...(dto?.hechoEn && {
          tomadaEn: horaRealDeAccion(dto.hechoEn, dto.enviadoEn).toISOString(),
        }),
      } as never,
      { id: usuarioId, nombre: repartidor.nombre, rol: 'REPARTIDOR' },
    );
  }
}
