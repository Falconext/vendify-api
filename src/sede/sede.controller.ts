import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Request,
  UseGuards,
  ParseIntPipe,
} from '@nestjs/common';
import { SedeService } from './sede.service';
import { CreateSedeDto } from './dto/create-sede.dto';
import { UpdateSedeDto } from './dto/update-sede.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { Auditar } from '../auditoria/auditar.decorator';
import { AUD } from '../auditoria/reglas';

@UseGuards(JwtAuthGuard)
@Controller('sede')
export class SedeController {
  constructor(private readonly sedeService: SedeService) {}

  @Post()
  create(@Body() createSedeDto: CreateSedeDto, @Request() req) {
    return this.sedeService.create(createSedeDto, req.user.empresaId);
  }

  @Get()
  findAll(@Request() req) {
    return this.sedeService.findAll(req.user.empresaId);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @Request() req) {
    return this.sedeService.findOne(+id, req.user.empresaId);
  }

  @Patch(':id')
  @Auditar(AUD.sedeEditar)
  update(
    @Param('id') id: string,
    @Body() updateSedeDto: UpdateSedeDto,
    @Request() req,
  ) {
    return this.sedeService.update(+id, updateSedeDto, req.user.empresaId);
  }

  @Delete(':id')
  @Auditar(AUD.sedeEliminar)
  remove(@Param('id') id: string, @Request() req) {
    return this.sedeService.remove(+id, req.user.empresaId);
  }

  /**
   * Sincroniza el stock de una sede copiando desde la sede principal.
   * Solo actualiza productos con stock = 0 para no pisar datos reales.
   * Usar para corregir sedes que quedaron con stock 0.
   * POST /sede/:id/sincronizar-stock
   */
  @Post(':id/sincronizar-stock')
  sincronizarStock(@Param('id', ParseIntPipe) id: number, @Request() req) {
    return this.sedeService.sincronizarStockDesdePrincipal(
      id,
      req.user.empresaId,
    );
  }
}
