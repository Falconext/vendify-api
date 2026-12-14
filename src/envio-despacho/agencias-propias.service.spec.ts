import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AgenciasPropiasService } from './agencias-propias.service';

describe('AgenciasPropiasService', () => {
  const admin = { rol: 'ADMIN_EMPRESA', empresaId: 5 };
  const asesora = { rol: 'USUARIO_EMPRESA', empresaId: 5 };
  const armar = (existente: any = null) => {
    const prisma = {
      agenciaTransportePropia: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(existente),
        create: jest.fn(({ data }) => Promise.resolve({ id: 1, ...data })),
        update: jest.fn(({ data }) => Promise.resolve({ id: 1, ...data })),
      },
    };
    return { s: new AgenciasPropiasService(prisma as any), a: prisma.agenciaTransportePropia };
  };

  it('el asesor ve solo las activas, aunque pida todas', async () => {
    const { s, a } = armar();
    await s.listar(asesora, true);
    expect(a.findMany.mock.calls[0][0].where).toEqual({ empresaId: 5, activo: true });
    await s.listar(admin, true);
    expect(a.findMany.mock.calls[1][0].where).toEqual({ empresaId: 5 });
  });

  it('crea con el nombre limpio y solo con lo enviado', async () => {
    const { s, a } = armar();
    await s.crear(admin, { nombre: '  Cavassa ', distrito: ' ', costoFlete: 15 });
    expect(a.create.mock.calls[0][0].data).toEqual({ empresaId: 5, nombre: 'Cavassa', distrito: null, costoFlete: 15 });
  });

  it('no repite nombres (sin importar mayúsculas)', async () => {
    const { s, a } = armar({ id: 9 });
    await expect(s.crear(admin, { nombre: 'cavassa' })).rejects.toThrow(new BadRequestException('Ya existe una agencia con ese nombre.'));
    expect(a.findFirst.mock.calls[0][0].where.nombre).toEqual({ equals: 'cavassa', mode: 'insensitive' });
  });

  it('nombre vacío no se acepta', async () => {
    const { s } = armar();
    await expect(s.crear(admin, { nombre: '  ' })).rejects.toThrow(BadRequestException);
  });

  it('el asesor no crea, edita ni desactiva', async () => {
    const { s } = armar({ id: 1 });
    await expect(s.crear(asesora, { nombre: 'X' })).rejects.toThrow(ForbiddenException);
    await expect(s.actualizar(asesora, 1, { nombre: 'X' })).rejects.toThrow(ForbiddenException);
    await expect(s.desactivar(asesora, 1)).rejects.toThrow(ForbiddenException);
  });

  it('desactivar no borra: pone activo en false', async () => {
    const { s, a } = armar({ id: 1 });
    await s.desactivar(admin, 1);
    expect(a.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { activo: false } });
  });

  it('otra empresa: no encontrada', async () => {
    const { s } = armar(null);
    await expect(s.actualizar(admin, 1, { costoFlete: 3 })).rejects.toThrow(NotFoundException);
  });
});
