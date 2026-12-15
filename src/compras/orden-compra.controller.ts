import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { ModuleAccessGuard } from '../common/guards/module-access.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { RequiresModule } from '../common/decorators/module.decorator';
import { RequiresPermission } from '../common/decorators/permission.decorator';
import { OrdenCompraService } from './orden-compra.service';
import {
  ActualizarOrdenCompraDto,
  CrearOrdenCompraDto,
  DesdeVentasDto,
  RecibirEntregaDto,
  RecibirOrdenCompraDto,
} from './dto/orden-compra.dto';

// Igual que ComprasController: las escrituras piden el módulo `compras` en el
// plan y el permiso del usuario; recibir una orden crea la compra real.
@Controller('compras/ordenes')
@UseGuards(JwtAuthGuard, RolesGuard, ModuleAccessGuard, PermissionsGuard)
export class OrdenCompraController {
  constructor(private readonly service: OrdenCompraService) {}

  @Post()
  @RequiresModule('compras')
  @RequiresPermission('compras')
  async crear(@Request() req, @Body() body: CrearOrdenCompraDto) {
    return this.service.crear(
      req.user.empresaId,
      req.user.id,
      body,
      req.user.sedeId,
    );
  }

  // Antes de ':id' para que Nest no lo tome como un id.
  @Post('desde-ventas')
  @RequiresModule('compras')
  @RequiresPermission('compras')
  async desdeVentas(@Request() req, @Body() body: DesdeVentasDto) {
    return this.service.desdeVentas(req.user.empresaId, body.comprobanteIds, req.user.sedeId);
  }

  // Antes de ':id'. ?marcaId=&dias=30 → productos de la marca con sugerido.
  @Get('sugerido-por-marca')
  async sugeridoPorMarca(@Request() req, @Query('marcaId') marcaId: string, @Query('dias') dias?: string) {
    return this.service.sugeridoPorMarca(
      req.user.empresaId,
      Number(marcaId),
      dias ? Number(dias) : 30,
      req.user.sedeId,
    );
  }

  @Get()
  async listar(@Request() req, @Query() query) {
    return this.service.listar(req.user.empresaId, query);
  }

  @Get(':id')
  async obtener(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.service.obtener(req.user.empresaId, id);
  }

  @Get(':id/pdf')
  async pdf(
    @Request() req,
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ) {
    const file = await this.service.pdf(req.user.empresaId, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.end(file.buffer);
  }

  @Put(':id')
  @RequiresModule('compras')
  @RequiresPermission('compras')
  async actualizar(
    @Request() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ActualizarOrdenCompraDto,
  ) {
    return this.service.actualizar(req.user.empresaId, id, body);
  }

  @Patch(':id/anular')
  @RequiresModule('compras')
  @RequiresPermission('compras')
  async anular(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.service.anular(req.user.empresaId, id);
  }

  @Post(':id/recibir')
  @RequiresModule('compras')
  @RequiresPermission('compras')
  async recibir(
    @Request() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: RecibirOrdenCompraDto,
  ) {
    return this.service.recibir(
      req.user.empresaId,
      req.user.id,
      id,
      body,
      req.user.sedeId,
    );
  }

  // Una entrega más de una orden que llega por partes.
  @Post(':id/entregas')
  @RequiresModule('compras')
  @RequiresPermission('compras')
  async recibirEntrega(
    @Request() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: RecibirEntregaDto,
  ) {
    return this.service.recibirEntrega(req.user.empresaId, req.user.id, id, body);
  }

  // El proveedor no mandará el resto.
  @Patch(':id/cerrar')
  @RequiresModule('compras')
  @RequiresPermission('compras')
  async cerrar(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.service.cerrarConLoRecibido(req.user.empresaId, id);
  }
}
