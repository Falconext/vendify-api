import { emailLiberado, rucLiberado, yaLiberado } from './liberar-unicos';
import { ResellerService } from './reseller.service';

describe('liberar RUC y correo al eliminar un cliente demo', () => {
  it('agrega el sufijo y no lo repite', () => {
    expect(rucLiberado('10455925768', 62)).toBe('10455925768-ELIM-62');
    expect(rucLiberado('10455925768-ELIM-62', 62)).toBe('10455925768-ELIM-62');
    expect(emailLiberado('a@b.com', 62, 9)).toBe('a@b.com-ELIM-62-9');
    expect(yaLiberado('a@b.com')).toBe(false);
  });

  const armar = (empresa: any) => {
    const tx = {
      usuario: {
        findMany: jest.fn().mockResolvedValue([{ id: 9, email: 'a@b.com' }]),
        update: jest.fn().mockResolvedValue({}),
      },
      empresa: { update: jest.fn().mockResolvedValue({ id: 62, estado: 'ELIMINADO' }) },
    };
    const prisma: any = {
      empresa: { findFirst: jest.fn().mockResolvedValue(empresa) },
      $transaction: jest.fn(async (fn: any) => fn(tx)),
    };
    const service: ResellerService = Object.create(ResellerService.prototype);
    (service as any).prisma = prisma;
    return { service, tx };
  };

  it('al eliminar, el RUC y el correo quedan libres para volver a usarse', async () => {
    const { service, tx } = armar({ id: 62, ruc: '10455925768', usaDemo: true, estado: 'ACTIVO' });
    await service.deleteDemoClient(2, 62);
    expect(tx.empresa.update.mock.calls[0][0].data).toMatchObject({
      estado: 'ELIMINADO',
      ruc: '10455925768-ELIM-62',
    });
    expect(tx.usuario.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: { estado: 'INACTIVO', email: 'a@b.com-ELIM-62-9' },
    });
  });

  it('un cliente en producción sigue sin poder eliminarse', async () => {
    const { service, tx } = armar({ id: 62, ruc: '10455925768', usaDemo: false, estado: 'ACTIVO' });
    await expect(service.deleteDemoClient(2, 62)).rejects.toThrow('modo demo');
    expect(tx.empresa.update).not.toHaveBeenCalled();
  });
});
