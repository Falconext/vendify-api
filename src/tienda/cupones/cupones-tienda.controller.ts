import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequiresPermission } from '../../common/decorators/permission.decorator';
import { CuponesTiendaService } from './cupones-tienda.service';
import { CambiarEstadoCuponDto, GuardarCuponTiendaDto } from './dto/cupon-tienda.dto';

/**
 * Cupones de la tienda (panel → Tienda Virtual → Cupones). ADMIN_EMPRESA
 * siempre; un USUARIO_EMPRESA si tiene el permiso del módulo tienda.
 */
@Controller('tienda/cupones')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequiresPermission('tienda', 'tienda:cupones')
export class CuponesTiendaController {
  constructor(private readonly cupones: CuponesTiendaService) {}

  @Get()
  listar(@Req() req: any) {
    return this.cupones.listar(req.user.empresaId);
  }

  @Get(':id')
  obtener(@Req() req: any, @Param('id', ParseIntPipe) id: number) {
    return this.cupones.obtener(req.user.empresaId, id);
  }

  @Post()
  crear(@Req() req: any, @Body() dto: GuardarCuponTiendaDto) {
    return this.cupones.crear(req.user.empresaId, dto);
  }

  @Put(':id')
  actualizar(
    @Req() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: GuardarCuponTiendaDto,
  ) {
    return this.cupones.actualizar(req.user.empresaId, id, dto);
  }

  @Patch(':id/estado')
  cambiarEstado(
    @Req() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CambiarEstadoCuponDto,
  ) {
    return this.cupones.cambiarEstado(req.user.empresaId, id, dto.activo);
  }

  @Delete(':id')
  eliminar(@Req() req: any, @Param('id', ParseIntPipe) id: number) {
    return this.cupones.eliminar(req.user.empresaId, id);
  }
}
