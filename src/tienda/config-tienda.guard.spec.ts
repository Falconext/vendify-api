import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import {
  ConfigTiendaGuard,
  SUBMODULO_CONFIGURACION,
  cambiaCobrosTienda,
} from './config-tienda.guard';
import { TiendaController } from './tienda.controller';
import { TiendaService } from './tienda.service';

type Usuario = { id?: number; rol?: string; permisos?: string[] };

const contexto = (user: Usuario | undefined, handler: () => void) =>
  ({
    getHandler: () => handler,
    getClass: () => TiendaController,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as never;

const guardCon = (asignado: boolean) => {
  const findFirst = jest.fn().mockResolvedValue(asignado ? { id: 1 } : null);
  const guard = new ConfigTiendaGuard(new Reflector(), {
    usuarioSubModulo: { findFirst },
  } as never);
  return { guard, findFirst };
};

const handler = (nombre: keyof TiendaController) =>
  TiendaController.prototype[nombre] as unknown as () => void;

describe('ConfigTiendaGuard: quién cambia la configuración de la tienda', () => {
  const patchConfig = handler('configurarTienda');

  it.each(['ADMIN_EMPRESA', 'ADMIN_SISTEMA'])('%s pasa', async (rol) => {
    const { guard, findFirst } = guardCon(false);
    await expect(
      guard.canActivate(contexto({ id: 1, rol }, patchConfig)),
    ).resolves.toBe(true);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('la vendedora con solo el módulo Tienda (atiende pedidos) recibe 403', async () => {
    const { guard } = guardCon(false);
    await expect(
      guard.canActivate(
        contexto(
          { id: 5, rol: 'USUARIO_EMPRESA', permisos: ['tienda', 'ventas'] },
          patchConfig,
        ),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('el empleado con el submódulo Configuración asignado pasa', async () => {
    const { guard, findFirst } = guardCon(true);
    await expect(
      guard.canActivate(
        contexto(
          { id: 5, rol: 'USUARIO_EMPRESA', permisos: ['tienda'] },
          patchConfig,
        ),
      ),
    ).resolves.toBe(true);
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        usuarioId: 5,
        subModulo: { codigo: { in: [SUBMODULO_CONFIGURACION] }, activo: true },
      },
      select: { id: true },
    });
  });

  it('el submódulo sin el módulo Tienda no basta', async () => {
    const { guard, findFirst } = guardCon(true);
    await expect(
      guard.canActivate(
        contexto(
          { id: 5, rol: 'USUARIO_EMPRESA', permisos: ['ventas'] },
          patchConfig,
        ),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('el empleado con todos los permisos (*) pasa', async () => {
    const { guard } = guardCon(false);
    await expect(
      guard.canActivate(
        contexto(
          { id: 5, rol: 'USUARIO_EMPRESA', permisos: ['*'] },
          patchConfig,
        ),
      ),
    ).resolves.toBe(true);
  });

  it.each([undefined, { rol: 'RESELLER', id: 3 }])(
    'sin usuario de empresa (%p) se rechaza',
    async (user) => {
      const { guard } = guardCon(true);
      await expect(
        guard.canActivate(contexto(user, patchConfig)),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );

  it.each([
    'obtenerConfiguracion',
    'listarPedidos',
    'obtenerConfigEnvio',
  ] as const)(
    'la lectura %s sigue abierta para la vendedora',
    async (nombre) => {
      const { guard } = guardCon(false);
      await expect(
        guard.canActivate(
          contexto(
            { id: 5, rol: 'USUARIO_EMPRESA', permisos: ['tienda'] },
            handler(nombre),
          ),
        ),
      ).resolves.toBe(true);
    },
  );

  it.each([
    'configurarTienda',
    'actualizarDiseno',
    'actualizarConfigEnvio',
    'subirLogo',
    'subirImagenTemplate',
    'subirMediaTemplate',
  ] as const)('%s exige permiso de configuración', async (nombre) => {
    const { guard } = guardCon(false);
    await expect(
      guard.canActivate(
        contexto(
          { id: 5, rol: 'USUARIO_EMPRESA', permisos: ['tienda'] },
          handler(nombre),
        ),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('el QR de Yape/Plin es solo del administrador', () => {
    expect(
      new Reflector().get(ROLES_KEY, TiendaController.prototype.subirQr),
    ).toEqual(['ADMIN_EMPRESA']);
  });
});

describe('cambiaCobrosTienda', () => {
  const actual = {
    yapeNumero: '999111222',
    plinNumero: null,
    yapeQrUrl: 'u',
    plinQrUrl: null,
  };

  it('reenviar lo mismo no es un cambio', () => {
    expect(
      cambiaCobrosTienda({ yapeNumero: ' 999111222 ', plinNumero: '' }, actual),
    ).toBe(false);
    expect(cambiaCobrosTienda({ slugTienda: 'x' }, actual)).toBe(false);
  });

  it.each([
    { yapeNumero: '900000000' },
    { plinNumero: '911' },
    { yapeQrUrl: null },
    { plinQrUrl: 'https://otro' },
  ])('%p sí es un cambio', (dto) => {
    expect(cambiaCobrosTienda(dto, actual)).toBe(true);
  });
});

describe('PATCH /tienda/config: Yape/Plin solo el administrador', () => {
  const servicio = () => {
    const update = jest.fn().mockResolvedValue({});
    const prisma = {
      empresa: {
        findUnique: jest.fn().mockResolvedValue({
          id: 9,
          slugTienda: 'mi-tienda',
          yapeNumero: '999111222',
          plinNumero: null,
          yapeQrUrl: null,
          plinQrUrl: null,
          plan: { tieneTienda: true },
        }),
        update,
      },
    };
    const service = Object.create(TiendaService.prototype) as TiendaService;
    Object.assign(service, { prisma });
    return { service, update };
  };

  it('el empleado con permiso de tienda no cambia el Yape', async () => {
    const { service, update } = servicio();
    await expect(
      service.configurarTienda(
        9,
        { yapeNumero: '900000000' },
        'USUARIO_EMPRESA',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
  });
});
