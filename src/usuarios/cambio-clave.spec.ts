import * as bcrypt from 'bcrypt';
import { UsersService } from './usuarios.service';
import { UsersController } from './usuarios.controller';

/**
 * Cambio de la propia contraseña: mínimo 8 en la NUEVA (la actual puede ser
 * más corta), sube la versión de sesión y la sesión que hizo el cambio sigue.
 */
describe('PATCH usuario/password', () => {
  const armar = async (claveActual = '123456') => {
    const usuario: any = { id: 9, password: await bcrypt.hash(claveActual, 4), sesionVersion: 0 };
    const prisma: any = {
      usuario: {
        findUnique: jest.fn().mockResolvedValue(usuario),
        update: jest.fn().mockResolvedValue(usuario),
      },
    };
    const service = new (UsersService as any)(prisma) as UsersService;
    return { prisma, service };
  };

  it('rechaza una clave nueva de menos de 8 y no guarda nada', async () => {
    const { prisma, service } = await armar();
    await expect(service.changePassword(9, '123456', '1234567')).rejects.toThrow('al menos 8 caracteres');
    expect(prisma.usuario.update).not.toHaveBeenCalled();
  });

  it('la clave actual corta (anterior a la regla) sigue sirviendo para entrar al cambio', async () => {
    const { prisma, service } = await armar('123456');
    await service.changePassword(9, '123456', 'nueva-clave-8');
    const data = prisma.usuario.update.mock.calls[0][0].data;
    expect(await bcrypt.compare('nueva-clave-8', data.password)).toBe(true);
    expect(data.sesionVersion).toEqual({ increment: 1 });
  });

  it('clave actual equivocada: no cambia nada', async () => {
    const { prisma, service } = await armar();
    await expect(service.changePassword(9, 'otra', 'nueva-clave-8')).rejects.toThrow('Contraseña actual incorrecta');
    expect(prisma.usuario.update).not.toHaveBeenCalled();
  });

  it('el controlador devuelve los tokens nuevos junto al resultado de siempre', async () => {
    const usersService: any = { changePassword: jest.fn().mockResolvedValue({ message: 'Contraseña actualizada correctamente' }) };
    const authService: any = {
      renovarSesionTrasCambioDeClave: jest.fn().mockResolvedValue({ accessToken: 'a', refreshToken: 'r' }),
    };
    const ctrl = new UsersController(usersService, {} as any, authService);
    const res: any = { locals: {} };
    const r = await ctrl.cambiarPassword({ id: 9, sid: 'esta', sedeId: 5 }, { actual: 'x', nueva: 'nueva-clave-8' }, res, 'mobile');
    expect(r).toEqual({ result: { message: 'Contraseña actualizada correctamente' }, accessToken: 'a', refreshToken: 'r' });
    expect(authService.renovarSesionTrasCambioDeClave).toHaveBeenCalledWith(9, { sid: 'esta', sedeId: 5 });
  });

  it('si el cambio falla no se tocan las sesiones', async () => {
    const usersService: any = { changePassword: jest.fn().mockRejectedValue(new Error('no')) };
    const authService: any = { renovarSesionTrasCambioDeClave: jest.fn() };
    const ctrl = new UsersController(usersService, {} as any, authService);
    await expect(ctrl.cambiarPassword({ id: 9 }, { actual: 'x', nueva: 'y' }, { locals: {} } as any)).rejects.toThrow('no');
    expect(authService.renovarSesionTrasCambioDeClave).not.toHaveBeenCalled();
  });
});
