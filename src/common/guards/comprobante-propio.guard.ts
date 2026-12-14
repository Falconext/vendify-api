import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { exigirPuedeVerComprobante, tieneVentasAcotadas } from '../utils/restricciones-vendedor';

/**
 * "Cada asesor solo lo suyo", también fuera de la pantalla de comprobantes.
 *
 * El asesor de "Solo notas de pedido" ya no abría ni editaba el pedido de
 * otro, pero el envío, los pagos, la guía y el rótulo se piden por el id del
 * comprobante en otros controladores, y esos no miraban de quién era: con el
 * id podía cambiar el envío de una compañera, quitarlo o dejar su saldo en 0.
 *
 * Mira `:comprobanteId` (o `:pagoId`, que lleva a su comprobante) y aplica la
 * misma regla que el detalle del comprobante. Para el resto de usuarios no
 * consulta nada: quien despacha o cobra los pedidos de todos sigue igual.
 *
 * Va después de JwtAuthGuard: necesita el usuario ya resuelto.
 */
@Injectable()
export class ComprobantePropioGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const user = req?.user;
    if (!tieneVentasAcotadas(user)) return true;

    let comprobanteId = Number(req.params?.comprobanteId);
    const pagoId = Number(req.params?.pagoId);
    if (!(comprobanteId > 0) && pagoId > 0) {
      const pago = await this.prisma.pago.findFirst({
        where: { id: pagoId, comprobante: { empresaId: user.empresaId } },
        select: { comprobanteId: true },
      });
      comprobanteId = Number(pago?.comprobanteId);
    }
    // Sin id en la ruta, o un id que no existe: lo resuelve el propio endpoint.
    if (!(comprobanteId > 0)) return true;

    const dueno = await this.prisma.comprobante.findFirst({
      where: { id: comprobanteId, empresaId: user.empresaId },
      select: {
        tipoDoc: true,
        usuarioId: true,
        vendedorCampoId: true,
        comprobanteOrigen: { select: { usuarioId: true, vendedorCampoId: true } },
      },
    });
    if (dueno) exigirPuedeVerComprobante(user, dueno);
    return true;
  }
}
