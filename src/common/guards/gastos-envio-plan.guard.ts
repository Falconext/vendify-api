import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { planTieneFeature, SELECT_PLAN_FEATURES } from '../utils/plan-features';

export const FEATURE_GASTOS_ENVIO = 'tieneGastosEnvio';

export const MENSAJE_PLAN_SIN_GASTOS_ENVIO =
  'Tu plan no incluye Gastos de envío. Está disponible desde el plan Corporativo.';

/**
 * `true` si el plan de la empresa tiene "Gastos de envío" (Sistema → Planes).
 * Se relee en cada petición: si el plan cambia, aplica sin volver a entrar.
 */
export async function empresaTieneGastosEnvio(
  prisma: Pick<PrismaService, 'empresa'>,
  empresaId: unknown,
): Promise<boolean> {
  const id = Number(empresaId);
  if (!Number.isInteger(id) || id <= 0) return false;
  const empresa = await prisma.empresa.findUnique({
    where: { id },
    select: { plan: { select: SELECT_PLAN_FEATURES } },
  });
  return planTieneFeature(empresa?.plan, FEATURE_GASTOS_ENVIO);
}

export async function exigirGastosEnvio(
  prisma: Pick<PrismaService, 'empresa'>,
  empresaId: unknown,
): Promise<void> {
  if (!(await empresaTieneGastosEnvio(prisma, empresaId))) {
    throw new ForbiddenException(MENSAJE_PLAN_SIN_GASTOS_ENVIO);
  }
}

/**
 * Gastos de envío es una característica del plan (`tieneGastosEnvio`), como
 * Guías recibidas: "Pago del flete" y los gastos de envío de Finanzas.
 */
@Injectable()
export class GastosEnvioPlanGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { user } = context
      .switchToHttp()
      .getRequest<{ user?: { empresaId?: unknown } }>();
    await exigirGastosEnvio(this.prisma, user?.empresaId);
    return true;
  }
}
