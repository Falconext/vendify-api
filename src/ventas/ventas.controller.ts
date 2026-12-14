import { Controller, Get, Query, UseGuards, UseInterceptors } from '@nestjs/common';
import { VentasService } from './ventas.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { User } from '../common/decorators/user.decorator';
import { OcultarClaveRetiroInterceptor } from '../envio-despacho/ocultar-clave-retiro.interceptor';

@UseGuards(JwtAuthGuard, RolesGuard)
// "Datos de Shalom protegidos": el panel le llega sin la clave de retiro.
@UseInterceptors(OcultarClaveRetiroInterceptor)
@Controller('ventas')
export class VentasController {
  constructor(private readonly service: VentasService) {}

  @Get('panel')
  @Roles('ADMIN_EMPRESA', 'USUARIO_EMPRESA')
  async panel(
    @User() user: any,
    @Query('fecha') fecha: string,
    @Query('fechaFin') fechaFin?: string,
    @Query('fechaEnvio') fechaEnvio?: string,
    @Query('sedeId') sedeId?: string,
    @Query('usuarioId') usuarioId?: string,
    @Query('limite') limite?: string,
  ) {
    const fechaFinal =
      fecha ||
      new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
    const isAdmin =
      user.rol === 'ADMIN_EMPRESA' || user.rol === 'ADMIN_SISTEMA';
    return this.service.panelVentas({
      empresaId: user.empresaId,
      fecha: fechaFinal,
      // Rango opcional: si no llega fechaFin, el panel sigue siendo de un solo día
      fechaFin: fechaFin || undefined,
      // "Sale el": lista por día de entrega en vez de por fecha de emisión.
      fechaEnvio: fechaEnvio || undefined,
      // "Todas": trae solo las más recientes, para no cargar años de ventas de golpe.
      limite: Number(limite) > 0 ? Math.min(Number(limite), 5000) : undefined,
      sedeId: sedeId ? Number(sedeId) : undefined,
      usuarioId: isAdmin
        ? usuarioId
          ? Number(usuarioId)
          : undefined
        : user.id,
    });
  }
}
