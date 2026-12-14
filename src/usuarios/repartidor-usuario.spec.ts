import { BadRequestException } from '@nestjs/common';
import { UsersService } from './usuarios.service';

/**
 * Reparto propio: ligar un usuario a un repartidor lo vuelve motorizado.
 * El repartidor tiene que ser de la empresa y no puede tener dos cuentas.
 */
describe('usuarios — vincular con repartidor', () => {
  const prisma = { repartidor: { findFirst: jest.fn() } };
  const servicio = new UsersService(prisma as never);
  const resolver = (empresaId: number, repartidorId: number | null | undefined, usuarioId?: number) =>
    (servicio as any).repartidorParaUsuario(empresaId, repartidorId, usuarioId);

  beforeEach(() => jest.clearAllMocks());

  it('sin el campo no se toca nada, y null desvincula', async () => {
    await expect(resolver(3, undefined)).resolves.toBeUndefined();
    await expect(resolver(3, null)).resolves.toBeNull();
    expect(prisma.repartidor.findFirst).not.toHaveBeenCalled();
  });

  it('busca el repartidor dentro de la empresa del que edita', async () => {
    prisma.repartidor.findFirst.mockResolvedValue({ id: 7, nombre: 'Luis', usuario: null });
    await expect(resolver(3, 7)).resolves.toBe(7);
    expect(prisma.repartidor.findFirst.mock.calls[0][0].where).toEqual({ id: 7, empresaId: 3 });
  });

  it('un repartidor de otra empresa se rechaza', async () => {
    prisma.repartidor.findFirst.mockResolvedValue(null);
    await expect(resolver(3, 70)).rejects.toThrow(BadRequestException);
    await expect(resolver(3, 70)).rejects.toThrow(/no existe en tu empresa/);
  });

  it('un repartidor ya vinculado a otro usuario se rechaza, diciendo a quién', async () => {
    prisma.repartidor.findFirst.mockResolvedValue({
      id: 7,
      nombre: 'Luis',
      usuario: { id: 20, nombre: 'Luis Motorizado' },
    });
    await expect(resolver(3, 7, 9)).rejects.toThrow(/ya está vinculado al usuario Luis Motorizado/);
    // Al crear un usuario nuevo tampoco.
    await expect(resolver(3, 7)).rejects.toThrow(BadRequestException);
  });

  it('volver a guardar al mismo usuario con su repartidor no falla', async () => {
    prisma.repartidor.findFirst.mockResolvedValue({
      id: 7,
      nombre: 'Luis',
      usuario: { id: 9, nombre: 'Luis Motorizado' },
    });
    await expect(resolver(3, 7, 9)).resolves.toBe(7);
  });
});
