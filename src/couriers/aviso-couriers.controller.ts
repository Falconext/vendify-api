import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { User } from '../common/decorators/user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { ShalomService } from '../shalom/shalom.service';
import { OlvaService } from '../olva/olva.service';
import { couriersParaAvisar, DIAS_USO_COURIER } from './aviso-couriers';

/** Aviso del panel cuando Shalom u Olva no responden (AvisoCouriers.tsx). */
@UseGuards(JwtAuthGuard)
@Controller('couriers')
export class AvisoCouriersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly shalom: ShalomService,
    private readonly olva: OlvaService,
  ) {}

  @Get('aviso')
  async aviso(@User() user: any) {
    const empresaId = Number(user?.empresaId);
    if (!empresaId) return { caidos: [] };
    const [shalom, olva] = await Promise.all([
      this.shalom.revisarDisponibilidad(),
      this.olva.revisarDisponibilidad(),
    ]);
    if (!shalom.caido && !olva.caido) return { caidos: [] };

    const desde = new Date(Date.now() - DIAS_USO_COURIER * 86_400_000);
    const reciente = { comprobante: { empresaId }, creadoEn: { gte: desde } };
    const [empresa, despShalom, despOlva] = await Promise.all([
      this.prisma.empresa.findUnique({
        where: { id: empresaId },
        select: { shalomInstanceId: true, olvaAgenciaOrigenCodigo: true },
      }),
      shalom.caido
        ? this.prisma.envioDespacho.count({ where: { ...reciente, shalomAgenciaDestinoId: { not: null } }, take: 1 })
        : 0,
      olva.caido
        ? this.prisma.envioDespacho.count({ where: { ...reciente, olvaAgenciaDestinoCodigo: { not: null } }, take: 1 })
        : 0,
    ]);
    return {
      caidos: couriersParaAvisar(
        { SHALOM: shalom, OLVA: olva },
        {
          SHALOM: !!empresa?.shalomInstanceId || despShalom > 0,
          OLVA: !!empresa?.olvaAgenciaOrigenCodigo || despOlva > 0,
        },
      ),
    };
  }
}
