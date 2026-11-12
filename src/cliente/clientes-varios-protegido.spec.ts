/**
 * CLIENTES VARIOS no se puede borrar, desactivar ni renombrar.
 *
 * Las boletas y notas de venta sin cliente elegido lo buscan por nombre. HENKO
 * (empresa 99) lo borró desde la lista de clientes —no tenía comprobantes, así
 * que el candado de historial lo dejó pasar— y dejó de poder vender sin cliente.
 */
import { ConflictException } from '@nestjs/common';
import { ClienteService } from './cliente.service';

function armar(existente: any) {
  const prisma: any = {
    cliente: {
      findFirst: jest.fn().mockResolvedValue(existente),
      update: jest.fn().mockResolvedValue(existente),
      delete: jest.fn().mockResolvedValue(existente),
    },
    compra: { count: jest.fn().mockResolvedValue(0) },
    comprobante: { count: jest.fn().mockResolvedValue(0) },
    detalleComprobante: { count: jest.fn().mockResolvedValue(0) },
    vehiculo: { count: jest.fn().mockResolvedValue(0) },
  };
  return { service: new ClienteService(prisma), prisma };
}

const VARIOS = { id: 5, empresaId: 1, nombre: 'CLIENTES VARIOS', nroDoc: '10000000', persona: 'CLIENTE' };
const JUAN = { id: 6, empresaId: 1, nombre: 'JUAN PEREZ', nroDoc: '12345678', persona: 'CLIENTE' };

describe('CLIENTES VARIOS protegido', () => {
  it('no se puede eliminar aunque no tenga comprobantes', async () => {
    const { service, prisma } = armar(VARIOS);
    await expect(service.eliminar(5, 1)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.cliente.delete).not.toHaveBeenCalled();
  });

  it('no se puede desactivar, pero sí reactivar', async () => {
    const { service, prisma } = armar(VARIOS);
    await expect(service.cambiarEstado(5, 1, 'INACTIVO')).rejects.toBeInstanceOf(ConflictException);
    await service.cambiarEstado(5, 1, 'ACTIVO');
    expect(prisma.cliente.update).toHaveBeenCalledTimes(1);
  });

  it('no se puede renombrar, pero sí editar otros datos', async () => {
    const { service, prisma } = armar(VARIOS);
    await expect(service.actualizar({ id: 5, empresaId: 1, nombre: 'PUBLICO' })).rejects.toBeInstanceOf(ConflictException);
    await service.actualizar({ id: 5, empresaId: 1, nombre: 'CLIENTES VARIOS', direccion: 'Lima' });
    expect(prisma.cliente.update).toHaveBeenCalledTimes(1);
  });

  it('un cliente normal se sigue borrando y desactivando', async () => {
    const { service, prisma } = armar(JUAN);
    await service.eliminar(6, 1);
    await service.cambiarEstado(6, 1, 'INACTIVO');
    expect(prisma.cliente.delete).toHaveBeenCalled();
    expect(prisma.cliente.update).toHaveBeenCalled();
  });
});
