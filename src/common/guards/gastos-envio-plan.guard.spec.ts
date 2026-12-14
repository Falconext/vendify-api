import { ForbiddenException } from '@nestjs/common';
import {
  GastosEnvioPlanGuard,
  empresaTieneGastosEnvio,
} from './gastos-envio-plan.guard';

const contexto = (user: unknown) =>
  ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as never;

function armar(plan: unknown) {
  const prisma = {
    empresa: {
      findUnique: jest
        .fn()
        .mockResolvedValue(plan === undefined ? null : { plan }),
    },
  };
  return { prisma, guard: new GastosEnvioPlanGuard(prisma as never) };
}

describe('GastosEnvioPlanGuard', () => {
  it('deja pasar si el plan tiene Gastos de envío', async () => {
    const { guard, prisma } = armar({
      features: [{ featureKey: 'tieneGastosEnvio', enabled: true }],
    });
    await expect(guard.canActivate(contexto({ empresaId: 121 }))).resolves.toBe(
      true,
    );
    expect(prisma.empresa.findUnique.mock.calls[0][0].where).toEqual({
      id: 121,
    });
  });

  it('frena si el plan la tiene apagada, con el mensaje del plan', async () => {
    const { guard } = armar({
      features: [{ featureKey: 'tieneGastosEnvio', enabled: false }],
    });
    await expect(
      guard.canActivate(contexto({ empresaId: 121 })),
    ).rejects.toThrow(/desde el plan Corporativo/);
  });

  it('frena si el plan no tiene la fila (planes nuevos nacen sin ella)', async () => {
    const { guard } = armar({
      features: [{ featureKey: 'tieneGuiasRecibidas', enabled: true }],
    });
    await expect(
      guard.canActivate(contexto({ empresaId: 121 })),
    ).rejects.toThrow(ForbiddenException);
  });

  it('frena sin empresa en el token, sin ir a la base', async () => {
    const { guard, prisma } = armar({ features: [] });
    await expect(guard.canActivate(contexto({}))).rejects.toThrow(
      ForbiddenException,
    );
    expect(prisma.empresa.findUnique).not.toHaveBeenCalled();
  });

  it('empresa inexistente = sin la característica', async () => {
    const { prisma } = armar(undefined);
    await expect(empresaTieneGastosEnvio(prisma as never, 999)).resolves.toBe(
      false,
    );
  });
});
