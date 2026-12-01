import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  UseGuards,
  Request,
  Put,
  Param,
  Delete,
} from '@nestjs/common';
import { ClienteService } from './cliente.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PersonaType } from '@prisma/client';

@Controller('proveedores')
@UseGuards(JwtAuthGuard)
export class ProveedoresController {
  constructor(private readonly clienteService: ClienteService) {}

  @Get()
  async listar(
    @Request() req,
    @Query('search') search: string,
    @Query('page') page: number,
    @Query('limit') limit: number,
  ) {
    return this.clienteService.listar({
      empresaId: req.user.empresaId,
      search,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 10,
      persona: PersonaType.PROVEEDOR,
    });
  }

  @Post()
  async crear(@Request() req, @Body() body: any) {
    return this.clienteService.crear({
      ...body,
      empresaId: req.user.empresaId,
      persona: PersonaType.PROVEEDOR,
    });
  }

  @Put(':id')
  async actualizar(@Request() req, @Param('id') id: string, @Body() body: any) {
    return this.clienteService.actualizar({
      // El cuerpo va PRIMERO y la identidad de la sesión después, para que la
      // sobreescriba. Al revés, un `empresaId` mandado en el body pisaba el del
      // token, y como el servicio busca el registro por ese valor, se podía
      // editar un cliente o proveedor de OTRA empresa indicando su id.
      ...body,
      id: Number(id),
      empresaId: req.user.empresaId,
      persona: PersonaType.PROVEEDOR,
    });
  }
}
