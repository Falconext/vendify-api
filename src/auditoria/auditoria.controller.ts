import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { User } from '../common/decorators/user.decorator';
import { AuditoriaService } from './auditoria.service';

// Solo el dueño de la cuenta la ve: la auditoría existe justamente para
// revisar lo que hicieron los demás usuarios.
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('auditoria')
export class AuditoriaController {
  constructor(private readonly auditoria: AuditoriaService) {}

  @Get()
  @Roles('ADMIN_EMPRESA')
  listar(
    @User() user: any,
    @Query('modulo') modulo?: string,
    @Query('accion') accion?: string,
    @Query('usuarioId') usuarioId?: string,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.auditoria.listar(user.empresaId, {
      modulo,
      accion,
      usuarioId: usuarioId ? Number(usuarioId) : undefined,
      fechaInicio,
      fechaFin,
      search,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('filtros')
  @Roles('ADMIN_EMPRESA')
  filtros(@User() user: any) {
    return this.auditoria.filtros(user.empresaId);
  }
}
