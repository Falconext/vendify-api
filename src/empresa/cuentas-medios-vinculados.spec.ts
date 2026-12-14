import { BadRequestException } from '@nestjs/common';
import { EmpresaService } from './empresa.service';

// El BCP recibe Yape, Niubiz POS y Mercado Pago; el Interbank, Plin e Izipay.
function servicio(cuenta: any, otras: any[] = []) {
  const prisma: any = {
    cuentaBancaria: {
      findUnique: jest.fn().mockResolvedValue(cuenta),
      findMany: jest.fn().mockResolvedValue(otras),
      update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ ...cuenta, ...data })),
    },
  };
  return { svc: Object.assign(Object.create(EmpresaService.prototype), { prisma }) as EmpresaService, prisma };
}

const BCP = { id: 1, empresaId: 9, activo: true, banco: 'BCP', numeroCuenta: '191', alias: null, medioPagoVinculado: 'YAPE', mediosPagoVinculados: ['YAPE', 'NIUBIZ POS'] };

describe('Cuenta con varios medios vinculados', () => {
  it('guarda la lista y deja Yape en el campo viejo', async () => {
    const { svc, prisma } = servicio(BCP);
    await svc.actualizarCuentaBancaria(9, 1, { mediosPagoVinculados: ['YAPE', 'NIUBIZ POS', 'MERCADO PAGO'] } as any);
    expect(prisma.cuentaBancaria.update.mock.calls[0][0].data).toMatchObject({
      mediosPagoVinculados: ['YAPE', 'NIUBIZ POS', 'MERCADO PAGO'],
      medioPagoVinculado: 'YAPE',
    });
  });

  it('la app vieja que cambia Yape por Plin no borra Niubiz', async () => {
    const { svc, prisma } = servicio(BCP);
    await svc.actualizarCuentaBancaria(9, 1, { medioPagoVinculado: 'PLIN' } as any);
    expect(prisma.cuentaBancaria.update.mock.calls[0][0].data.mediosPagoVinculados).toEqual(['PLIN', 'NIUBIZ POS']);
  });

  it('un medio no puede abonar en dos cuentas', async () => {
    const interbank = { banco: 'INTERBANK', numeroCuenta: '200', alias: 'Interbank', medioPagoVinculado: null, mediosPagoVinculados: ['IZIPAY LINK'] };
    const { svc } = servicio(BCP, [interbank]);
    await expect(svc.actualizarCuentaBancaria(9, 1, { mediosPagoVinculados: ['YAPE', 'IZIPAY LINK'] } as any))
      .rejects.toThrow(new BadRequestException('IZIPAY LINK ya está vinculado a la cuenta "Interbank". Desvincúlalo primero si quieres cambiarlo.'));
  });
});
