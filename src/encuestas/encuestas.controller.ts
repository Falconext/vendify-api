/**
 * Encuestas de satisfacción: lo que ve y configura administración.
 *
 * Todo el controlador es solo para administradores, también el enlace manual:
 * quien tiene el enlace puede responder la encuesta, y un asesor que se lo
 * genera a sí mismo podría calificarse solo.
 */
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { User } from '../common/decorators/user.decorator';
import { enviarArchivo, formatoDeExport } from '../common/export/exportar-tabla';
import { EncuestasService, type FiltrosEncuestas } from './encuestas.service';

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

@Controller('encuestas')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN_EMPRESA', 'ADMIN_SISTEMA')
export class EncuestasController {
  constructor(private readonly encuestas: EncuestasService) {}

  @Get('config')
  config(@User() user: any) {
    return this.encuestas.config(empresaDe(user));
  }

  @Put('config')
  guardarConfig(
    @User() user: any,
    // Sin DTO de clase (el whitelist global lo vaciaría): se valida a mano.
    @Body() body: { activa?: unknown; mensaje?: unknown },
  ) {
    return this.encuestas.guardarConfig(empresaDe(user), body);
  }

  @Get('resumen')
  resumen(@User() user: any, @Query() q: FiltrosEncuestas) {
    return this.encuestas.resumen(empresaDe(user), q);
  }

  @Get('exportar')
  async exportar(
    @User() user: any,
    @Query() q: FiltrosEncuestas & { formato?: string },
    @Res() res: Response,
  ) {
    const archivo = await this.encuestas.exportar(empresaDe(user), q, formatoDeExport(q.formato));
    const rango = [q.desde, q.hasta].filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(String(x))).join('_a_');
    enviarArchivo(res, archivo, `encuestas${rango ? `_${rango}` : ''}`);
  }

  /** Envío manual: crea (o reutiliza) la encuesta y devuelve el mensaje para `wa.me`. */
  @Post('comprobante/:id/enlace')
  enlace(@User() user: any, @Param('id', ParseIntPipe) id: number) {
    return this.encuestas.enlace(id, empresaDe(user));
  }

  @Get()
  listar(@User() user: any, @Query() q: FiltrosEncuestas) {
    return this.encuestas.listar(empresaDe(user), q);
  }
}
