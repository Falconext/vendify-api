import { ForbiddenException } from '@nestjs/common';
import { GuiasRecibidasPlanGuard } from './guias-recibidas-plan.guard';

const contexto = (user: unknown) =>
  ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as never;

function armar(plan: unknown) {
  const prisma = { empresa: { findUnique: jest.fn().mockResolvedValue(plan === undefined ? null : { plan }) } };
  return { prisma, guard: new GuiasRecibidasPlanGuard(prisma as never) };
}

describe('GuiasRecibidasPlanGuard', () => {
  it('deja pasar si el plan tiene la característica', async () => {
    const { guard, prisma } = armar({ features: [{ featureKey: 'tieneGuiasRecibidas', enabled: true }] });
    await expect(guard.canActivate(contexto({ empresaId: 64 }))).resolves.toBe(true);
    expect(prisma.empresa.findUnique.mock.calls[0][0].where).toEqual({ id: 64 });
  });

  it('frena si el plan la tiene apagada', async () => {
    const { guard } = armar({ features: [{ featureKey: 'tieneGuiasRecibidas', enabled: false }] });
    await expect(guard.canActivate(contexto({ empresaId: 64 }))).rejects.toThrow(/no incluye Guías recibidas/);
  });

  it('frena si el plan no tiene la fila', async () => {
    const { guard } = armar({ features: [{ featureKey: 'tieneAgenda', enabled: true }] });
    await expect(guard.canActivate(contexto({ empresaId: 64 }))).rejects.toThrow(ForbiddenException);
  });

  it('frena sin empresa en el token', async () => {
    const { guard, prisma } = armar({ features: [] });
    await expect(guard.canActivate(contexto({}))).rejects.toThrow(ForbiddenException);
    expect(prisma.empresa.findUnique).not.toHaveBeenCalled();
  });
});
