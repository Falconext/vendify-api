/**
 * Guías recibidas: archivo de las guías físicas que el cliente entrega con el
 * equipo que deja para reparar o darle servicio. Lo usa cualquier usuario de
 * la empresa (quien atiende el mostrador es quien recibe la guía); anular es
 * solo de administración. Solo con la característica `tieneGuiasRecibidas`
 * del plan (desde Corporativo).
 */
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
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
import { GuiasRecibidasPlanGuard } from './guias-recibidas-plan.guard';
import { User } from '../common/decorators/user.decorator';
import { evidenciaUploadOptions } from '../common/utils/multer.config';
import {
  GuiasRecibidasService,
  MAX_FOTOS_POR_GUIA,
} from './guias-recibidas.service';
import {
  ActualizarGuiaRecibidaDto,
  AnularGuiaRecibidaDto,
  CrearGuiaRecibidaDto,
  FiltrosGuiasRecibidasDto,
} from './dto/guia-recibida.dto';

/**
 * La empresa sale del token de sesión. Sin ella (un usuario de sistema sin
 * empresa) no se sigue: en Prisma un `empresaId: undefined` no filtra nada.
 */
function empresaDe(user: any): number {
  const id = Number(user?.empresaId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new BadRequestException('Tu usuario no pertenece a una empresa.');
  }
  return id;
}

const quienEs = (user: any) => ({
  id: user?.id,
  rol: user?.rol,
  sedeId: user?.sedeId ?? null,
});

@Controller('guias-recibidas')
@UseGuards(JwtAuthGuard, GuiasRecibidasPlanGuard)
export class GuiasRecibidasController {
  constructor(private readonly guias: GuiasRecibidasService) {}

  @Get()
  listar(@User() user: any, @Query() filtros: FiltrosGuiasRecibidasDto) {
    return this.guias.listar(empresaDe(user), filtros);
  }

  @Get(':id')
  obtener(@User() user: any, @Param('id', ParseIntPipe) id: number) {
    return this.guias.obtener(id, empresaDe(user));
  }

  /** Multipart: los datos de la guía y sus fotos en el campo `fotos`. */
  @Post()
  @UseInterceptors(
    FilesInterceptor('fotos', MAX_FOTOS_POR_GUIA, evidenciaUploadOptions),
  )
  crear(
    @User() user: any,
    @Body() dto: CrearGuiaRecibidaDto,
    @UploadedFiles() fotos: Express.Multer.File[],
  ) {
    return this.guias.crear(empresaDe(user), quienEs(user), dto, fotos);
  }

  @Patch(':id')
  actualizar(
    @User() user: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarGuiaRecibidaDto,
  ) {
    return this.guias.actualizar(id, empresaDe(user), dto);
  }

  @Post(':id/fotos')
  @UseInterceptors(
    FilesInterceptor('fotos', MAX_FOTOS_POR_GUIA, evidenciaUploadOptions),
  )
  agregarFotos(
    @User() user: any,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFiles() fotos: Express.Multer.File[],
  ) {
    return this.guias.agregarFotos(id, empresaDe(user), fotos);
  }

  @Delete(':id/fotos/:fotoId')
  quitarFoto(
    @User() user: any,
    @Param('id', ParseIntPipe) id: number,
    @Param('fotoId', ParseIntPipe) fotoId: number,
  ) {
    return this.guias.quitarFoto(id, fotoId, empresaDe(user), quienEs(user));
  }

  @Post(':id/anular')
  anular(
    @User() user: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AnularGuiaRecibidaDto,
  ) {
    return this.guias.anular(id, empresaDe(user), quienEs(user), dto.motivo);
  }
}
