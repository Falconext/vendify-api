import 'reflect-metadata';
import { JwtService } from '@nestjs/jwt';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './strategies/jwt.strategy';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { esTokenDeAcceso, versionDeToken } from './token-sesion';

/**
 * Sesiones: el refresh ya no sirve como Bearer, la versión de sesión invalida
 * los tokens al cambiar la clave, y NADA de lo emitido antes del cambio (sin
 * `typ`, sin `sv`, sin `sid`) deja de funcionar al desplegar.
 */
const SECRETO = 'secreto-de-prueba-de-al-menos-32-caracteres';
const jwt = new JwtService({ secret: SECRETO });
const config: any = { get: (k: string) => (k === 'JWT_SECRET' ? SECRETO : undefined) };

const usuarioBase = {
  id: 9,
  rol: 'ADMIN_EMPRESA',
  estado: 'ACTIVO',
  sesionVersion: 0,
  empresaId: 3,
  permisos: '["*"]',
  sistemaNegocio: null,
  sistemaProducto: null,
  sedesAsignadas: [],
  empresa: { estado: 'ACTIVO', fechaExpiracion: new Date(Date.now() + 30 * 86_400_000), usuarioPrincipalId: null },
};

describe('token-sesion', () => {
  it('con `typ` manda el tipo', () => {
    expect(esTokenDeAcceso({ sub: 1, rol: 'X', typ: 'access' })).toBe(true);
    expect(esTokenDeAcceso({ sub: 1, rol: 'X', typ: 'refresh' })).toBe(false);
  });
  it('sin `typ` (token ya emitido): el access llevaba rol, el refresh no', () => {
    expect(esTokenDeAcceso({ sub: 1, rol: 'ADMIN_EMPRESA', empresaId: 3 })).toBe(true);
    expect(esTokenDeAcceso({ sub: 1, sedeId: 2, movil: true })).toBe(false);
    // El `state` de Mercado Pago se firma con el mismo secreto.
    expect(esTokenDeAcceso({ empresaId: 3, purpose: 'mp_oauth' })).toBe(false);
  });
  it('sin `sv` es versión 0', () => {
    expect(versionDeToken({})).toBe(0);
    expect(versionDeToken({ sv: 4 })).toBe(4);
    expect(versionDeToken({ sv: 'x' })).toBe(0);
  });
});

describe('JwtStrategy.validate', () => {
  const armar = (usuario: any = usuarioBase) => {
    const prisma: any = { usuario: { findUnique: jest.fn().mockResolvedValue(usuario) } };
    return { prisma, strategy: new JwtStrategy(config, prisma) };
  };

  it('acepta un access ya emitido, sin typ ni sv (nadie se desloguea al desplegar)', async () => {
    const { strategy } = armar();
    const user = await strategy.validate({ sub: 9, rol: 'ADMIN_EMPRESA', empresaId: 3, sedeId: 5 } as any);
    expect(user.id).toBe(9);
    expect(user.sedeId).toBe(5);
    expect(user.sid).toBeNull();
  });

  it('acepta un access nuevo con la versión vigente y expone su sid', async () => {
    const { strategy } = armar({ ...usuarioBase, sesionVersion: 2 });
    const user = await strategy.validate({ sub: 9, rol: 'ADMIN_EMPRESA', empresaId: 3, typ: 'access', sv: 2, sid: 'abc' } as any);
    expect(user.sid).toBe('abc');
  });

  it('rechaza un refresh nuevo usado como Bearer, sin consultar la base', async () => {
    const { strategy, prisma } = armar();
    await expect(strategy.validate({ sub: 9, sedeId: 5, movil: false, typ: 'refresh', sv: 0 } as any)).rejects.toThrow('Sesion invalida');
    expect(prisma.usuario.findUnique).not.toHaveBeenCalled();
  });

  it('rechaza un refresh VIEJO (sin typ) usado como Bearer', async () => {
    const { strategy } = armar();
    await expect(strategy.validate({ sub: 9, sedeId: 5, movil: true } as any)).rejects.toThrow('Sesion invalida');
  });

  it('rechaza el token cuando la versión de sesión subió', async () => {
    const { strategy } = armar({ ...usuarioBase, sesionVersion: 1 });
    // Token viejo sin sv (= 0) y token nuevo con sv anterior.
    await expect(strategy.validate({ sub: 9, rol: 'ADMIN_EMPRESA', empresaId: 3 } as any)).rejects.toThrow('Sesion expirada');
    await expect(strategy.validate({ sub: 9, rol: 'ADMIN_EMPRESA', empresaId: 3, typ: 'access', sv: 0 } as any)).rejects.toThrow('Sesion expirada');
  });
});

describe('AuthService · tokens', () => {
  const armar = (usuario: any = { ...usuarioBase }) => {
    const guardados: any[] = [];
    const prisma: any = {
      usuario: {
        findUnique: jest.fn().mockImplementation(async () => usuario),
        findFirst: jest.fn().mockImplementation(async () => usuario),
        update: jest.fn().mockImplementation(async ({ data }: any) => {
          if (data.sesionVersion?.increment) usuario.sesionVersion += data.sesionVersion.increment;
          return usuario;
        }),
      },
      refreshToken: {
        findUnique: jest.fn().mockImplementation(async ({ where }: any) => {
          const fila = guardados.find((g) => g.token === where.token);
          return fila ? { ...fila, usuario } : null;
        }),
        findMany: jest.fn().mockImplementation(async () => [...guardados]),
        create: jest.fn().mockImplementation(async ({ data }: any) => {
          const fila = { id: guardados.length + 1, ...data };
          guardados.push(fila);
          return fila;
        }),
        delete: jest.fn().mockImplementation(async ({ where }: any) => {
          const i = guardados.findIndex((g) => g.id === where.id);
          if (i >= 0) guardados.splice(i, 1);
        }),
        deleteMany: jest.fn().mockImplementation(async ({ where }: any) => {
          const excepto = where.id?.not;
          for (let i = guardados.length - 1; i >= 0; i--) {
            if (guardados[i].id !== excepto) guardados.splice(i, 1);
          }
        }),
      },
      $transaction: jest.fn().mockImplementation(async (ops: any[]) => Promise.all(ops)),
    };
    const service = new AuthService(prisma, jwt, config, {} as any);
    return { prisma, service, guardados, usuario };
  };
  const enUnaSemana = () => new Date(Date.now() + 7 * 86_400_000);

  it('refresh acepta un refresh VIEJO (sin typ) y devuelve tokens ya marcados', async () => {
    const { service, guardados } = armar();
    const viejo = await jwt.signAsync({ sub: 9, sedeId: 5, movil: true }, { expiresIn: 3600 });
    guardados.push({ id: 1, token: viejo, usuarioId: 9, expiresAt: enUnaSemana() });

    const r = await service.refresh(viejo);
    const access: any = jwt.decode(r.accessToken);
    const refresh: any = jwt.decode(r.refreshToken);
    expect(access).toMatchObject({ sub: 9, rol: 'ADMIN_EMPRESA', sedeId: 5, typ: 'access', sv: 0 });
    expect(refresh).toMatchObject({ sub: 9, sedeId: 5, typ: 'refresh', sv: 0 });
    expect(access.sid).toBeTruthy();
    expect(refresh.sid).toBe(access.sid);
    // Rotación: queda solo el nuevo.
    expect(guardados.map((g) => g.token)).toEqual([r.refreshToken]);
  });

  it('refresh conserva el sid de la sesión y toma la versión del usuario', async () => {
    const { service, guardados } = armar({ ...usuarioBase, sesionVersion: 3 });
    const token = await jwt.signAsync({ sub: 9, sedeId: null, movil: false, typ: 'refresh', sv: 2, sid: 'sesion-1' }, { expiresIn: 3600 });
    guardados.push({ id: 1, token, usuarioId: 9, expiresAt: enUnaSemana() });
    const r = await service.refresh(token);
    expect(jwt.decode(r.accessToken)).toMatchObject({ sid: 'sesion-1', sv: 3 });
  });

  it('refresh rechaza un token que no está guardado o que está marcado como access', async () => {
    const { service, guardados } = armar();
    await expect(service.refresh('no.existe.aqui')).rejects.toThrow('Refresh token inválido');
    const access = await jwt.signAsync({ sub: 9, rol: 'ADMIN_EMPRESA', typ: 'access' }, { expiresIn: 3600 });
    guardados.push({ id: 1, token: access, usuarioId: 9, expiresAt: enUnaSemana() });
    await expect(service.refresh(access)).rejects.toThrow('Refresh token inválido');
  });

  it('selectSede emite access y refresh con typ, sv y el mismo sid', async () => {
    const { service, prisma } = armar({ ...usuarioBase, sesionVersion: 4 });
    prisma.sede = { findFirst: jest.fn().mockResolvedValue({ id: 5, activo: true }) };
    jest.spyOn(service, 'obtenerUsuarioActual').mockResolvedValue({ id: 9 } as any);
    const r = await service.selectSede(9, 5, true);
    const access: any = jwt.decode(r.accessToken);
    const refresh: any = jwt.decode(r.refreshToken);
    expect(access).toMatchObject({ typ: 'access', sv: 4, sedeId: 5 });
    expect(refresh).toMatchObject({ typ: 'refresh', sv: 4, sid: access.sid });
  });

  it('resetPassword exige 8 caracteres, sube la versión y borra los refresh', async () => {
    const { service, prisma, usuario } = armar();
    await expect(service.resetPassword('tok', '1234567')).rejects.toThrow('al menos 8 caracteres');
    expect(prisma.usuario.update).not.toHaveBeenCalled();

    await service.resetPassword('tok', '12345678');
    expect(usuario.sesionVersion).toBe(1);
    expect(prisma.usuario.update.mock.calls[0][0].data.sesionVersion).toEqual({ increment: 1 });
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { usuarioId: 9 } });
  });

  it('el DTO de reseteo rechaza menos de 8', async () => {
    const errores = async (password: string) =>
      validate(plainToInstance(ResetPasswordDto, { token: 't', password }));
    expect(await errores('1234567')).toHaveLength(1);
    expect(await errores('12345678')).toHaveLength(0);
  });

  it('cerrarTodasLasSesiones sube la versión y borra todos los refresh', async () => {
    const { service, guardados, usuario } = armar();
    guardados.push({ id: 1, token: 'a', usuarioId: 9, expiresAt: enUnaSemana() });
    await service.cerrarTodasLasSesiones(9);
    expect(usuario.sesionVersion).toBe(1);
    expect(guardados).toHaveLength(0);
  });

  it('POST auth/logout-all cierra las sesiones de quien lo pide', async () => {
    const authService: any = { cerrarTodasLasSesiones: jest.fn().mockResolvedValue(undefined) };
    const ctrl = new AuthController(authService);
    const res: any = { locals: {} };
    expect(await ctrl.logoutAll({ id: 9 }, res)).toEqual({ ok: true });
    expect(authService.cerrarTodasLasSesiones).toHaveBeenCalledWith(9);
  });

  describe('tras cambiar la propia contraseña', () => {
    it('conserva el refresh de la sesión actual, borra los demás y da un access vigente', async () => {
      const { service, guardados } = armar({ ...usuarioBase, sesionVersion: 1 }); // ya subió
      const propio = await jwt.signAsync({ sub: 9, sedeId: 5, typ: 'refresh', sv: 0, sid: 'esta' }, { expiresIn: 3600 });
      const otro = await jwt.signAsync({ sub: 9, sedeId: 5, typ: 'refresh', sv: 0, sid: 'otra' }, { expiresIn: 3600 });
      const viejo = await jwt.signAsync({ sub: 9, sedeId: 5 }, { expiresIn: 3600 });
      guardados.push(
        { id: 1, token: propio, usuarioId: 9, expiresAt: enUnaSemana() },
        { id: 2, token: otro, usuarioId: 9, expiresAt: enUnaSemana() },
        { id: 3, token: viejo, usuarioId: 9, expiresAt: enUnaSemana() },
      );

      const r = await service.renovarSesionTrasCambioDeClave(9, { sid: 'esta', sedeId: 5 });
      expect(guardados.map((g) => g.id)).toEqual([1]);
      expect(r.refreshToken).toBe(propio);
      expect(jwt.decode(r.accessToken)).toMatchObject({ typ: 'access', sv: 1, sid: 'esta', sedeId: 5 });

      // El cliente publicado no lee esos tokens: renueva con su refresh y sigue.
      const renovado = await service.refresh(propio);
      expect(jwt.decode(renovado.accessToken)).toMatchObject({ sv: 1, sid: 'esta' });
    });

    it('sesión anterior a `sid`: borra todo y emite un par nuevo', async () => {
      const { service, guardados } = armar({ ...usuarioBase, sesionVersion: 1 });
      const viejo = await jwt.signAsync({ sub: 9, sedeId: 5 }, { expiresIn: 3600 });
      guardados.push({ id: 1, token: viejo, usuarioId: 9, expiresAt: enUnaSemana() });

      const r = await service.renovarSesionTrasCambioDeClave(9, { sid: null, sedeId: 5 });
      expect(guardados.map((g) => g.token)).toEqual([r.refreshToken]);
      expect(jwt.decode(r.refreshToken)).toMatchObject({ typ: 'refresh', sv: 1 });
      expect(jwt.decode(r.accessToken)).toMatchObject({ typ: 'access', sv: 1 });
    });
  });
});

// bcrypt se usa de verdad en resetPassword: que el hash guardado sea de la clave nueva.
describe('resetPassword guarda el hash de la clave nueva', () => {
  it('compara con bcrypt', async () => {
    const usuario: any = { id: 9, sesionVersion: 0 };
    const prisma: any = {
      usuario: { findFirst: jest.fn().mockResolvedValue(usuario), update: jest.fn().mockResolvedValue(usuario) },
      refreshToken: { deleteMany: jest.fn() },
    };
    const service = new AuthService(prisma, jwt, config, {} as any);
    await service.resetPassword('tok', 'clave-nueva-1');
    const hash = prisma.usuario.update.mock.calls[0][0].data.password;
    expect(await bcrypt.compare('clave-nueva-1', hash)).toBe(true);
  });
});
