import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  GuiasRecibidasService,
  fechaDeGuia,
  normalizarNumero,
} from './guias-recibidas.service';

const foto = (n = 1) =>
  Array.from({ length: n }, (_, i) => ({
    buffer: Buffer.from(`foto-${i}`),
    mimetype: 'image/jpeg',
  })) as unknown as Express.Multer.File[];

function armar(opts: { s3?: boolean } = {}) {
  const prisma = {
    cliente: { findFirst: jest.fn() },
    usuario: { findUnique: jest.fn().mockResolvedValue({ nombre: 'Rosa' }) },
    guiaRecibida: {
      findFirst: jest.fn(),
      create: jest.fn().mockImplementation(({ data }) => ({ id: 1, ...data })),
      update: jest.fn().mockImplementation(({ data }) => ({ id: 1, ...data })),
      count: jest.fn(),
      findMany: jest.fn(),
    },
    guiaRecibidaFoto: {
      count: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      createMany: jest.fn(),
    },
    $transaction: jest.fn((ops: unknown[]) => Promise.all(ops)),
  };
  let n = 0;
  const s3 = {
    isEnabled: jest.fn().mockReturnValue(opts.s3 ?? true),
    generateGuiaRecibidaFotoKey: jest.fn(() => `k-${++n}`),
    uploadImage: jest.fn(async (_b, key) => `https://s3/${key}`),
  };
  const service = new GuiasRecibidasService(prisma as never, s3 as never);
  return { prisma, s3, service };
}

const admin = { id: 7, rol: 'ADMIN_EMPRESA', sedeId: 3 };
const vendedor = { id: 8, rol: 'USUARIO_EMPRESA', sedeId: 3 };

describe('normalizarNumero', () => {
  it('trata igual mayúsculas, espacios y guiones', () => {
    expect(normalizarNumero(' t001 - 000123 ')).toBe('T001-000123');
    expect(normalizarNumero('eg07   15')).toBe('EG07 15');
  });
  it('vacío es sin número', () => {
    expect(normalizarNumero('   ')).toBeNull();
    expect(normalizarNumero(null)).toBeNull();
  });
});

describe('fechaDeGuia', () => {
  it('guarda el día tal cual, a medianoche UTC', () => {
    expect(fechaDeGuia('2026-11-30').toISOString()).toBe(
      '2026-11-30T00:00:00.000Z',
    );
  });
  it('rechaza un día que no existe', () => {
    expect(() => fechaDeGuia('2026-02-31')).toThrow(BadRequestException);
  });
  it('rechaza fechas posteriores a hoy', () => {
    expect(() => fechaDeGuia('2099-01-01')).toThrow(/posterior a hoy/);
  });
  it('sin fecha toma hoy en Lima', () => {
    const hoy = new Date().toLocaleDateString('en-CA', {
      timeZone: 'America/Lima',
    });
    expect(fechaDeGuia().toISOString().slice(0, 10)).toBe(hoy);
  });
});

describe('GuiasRecibidasService.crear', () => {
  it('crea la guía con sus fotos y con el nombre del cliente registrado', async () => {
    const { prisma, s3, service } = armar();
    prisma.cliente.findFirst.mockResolvedValue({ id: 5, nombre: 'JUAN PÉREZ' });
    prisma.guiaRecibida.findFirst.mockResolvedValue(null);

    await service.crear(
      10,
      vendedor,
      { clienteId: 5, clienteNombre: 'otro texto', numero: 't001-9', fecha: '2026-11-30' },
      foto(2),
    );

    expect(prisma.cliente.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 5, empresaId: 10 } }),
    );
    const { data } = prisma.guiaRecibida.create.mock.calls[0][0];
    expect(data).toMatchObject({
      empresaId: 10,
      sedeId: 3,
      clienteId: 5,
      clienteNombre: 'JUAN PÉREZ',
      numero: 'T001-9',
      usuarioId: 8,
      usuarioNombre: 'Rosa',
    });
    expect(data.fotos.create).toHaveLength(2);
    // Lado de 2000 px: la letra de una guía tiene que poder leerse.
    expect(s3.uploadImage).toHaveBeenCalledWith(
      expect.any(Buffer),
      'k-1',
      'image/jpeg',
      2000,
    );
  });

  it('sin foto no hay guía', async () => {
    const { service } = armar();
    await expect(
      service.crear(10, vendedor, { clienteNombre: 'Ana' }, []),
    ).rejects.toThrow(/al menos una foto/);
  });

  it('no acepta más de 6 fotos', async () => {
    const { service } = armar();
    await expect(
      service.crear(10, vendedor, { clienteNombre: 'Ana' }, foto(7)),
    ).rejects.toThrow(/hasta 6/);
  });

  it('sin almacenamiento falla en vez de fingir que guardó', async () => {
    const { service, s3 } = armar({ s3: false });
    await expect(
      service.crear(10, vendedor, { clienteNombre: 'Ana' }, foto()),
    ).rejects.toThrow(/almacenamiento/);
    expect(s3.uploadImage).not.toHaveBeenCalled();
  });

  it('exige el cliente', async () => {
    const { service } = armar();
    await expect(service.crear(10, vendedor, {}, foto())).rejects.toThrow(
      /de qué cliente/,
    );
  });

  it('no deja usar el cliente de otra empresa', async () => {
    const { prisma, service, s3 } = armar();
    prisma.cliente.findFirst.mockResolvedValue(null);
    await expect(
      service.crear(10, vendedor, { clienteId: 99 }, foto()),
    ).rejects.toThrow(/no pertenece/);
    expect(s3.uploadImage).not.toHaveBeenCalled();
  });

  it('rechaza la misma guía del mismo cliente, antes de subir fotos', async () => {
    const { prisma, service, s3 } = armar();
    prisma.guiaRecibida.findFirst.mockResolvedValue({
      id: 4,
      fecha: new Date('2026-11-20T00:00:00.000Z'),
    });
    await expect(
      service.crear(10, vendedor, { clienteNombre: 'ana', numero: 'T001-9' }, foto()),
    ).rejects.toThrow(ConflictException);
    expect(prisma.guiaRecibida.findFirst.mock.calls[0][0].where).toMatchObject({
      empresaId: 10,
      anuladaEn: null,
      clienteId: null,
      clienteNombre: { equals: 'ana', mode: 'insensitive' },
    });
    expect(s3.uploadImage).not.toHaveBeenCalled();
  });

  it('sin número no busca duplicados', async () => {
    const { prisma, service } = armar();
    await service.crear(10, vendedor, { clienteNombre: 'Ana' }, foto());
    expect(prisma.guiaRecibida.findFirst).not.toHaveBeenCalled();
  });
});

describe('GuiasRecibidasService.actualizar', () => {
  it('no cambia una guía anulada', async () => {
    const { prisma, service } = armar();
    prisma.guiaRecibida.findFirst.mockResolvedValue({ id: 1, anuladaEn: new Date() });
    await expect(service.actualizar(1, 10, { nota: 'x' })).rejects.toThrow(/anulada/);
  });

  it('no encuentra la guía de otra empresa', async () => {
    const { prisma, service } = armar();
    prisma.guiaRecibida.findFirst.mockResolvedValue(null);
    await expect(service.actualizar(1, 10, { nota: 'x' })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('al cambiar el número revisa duplicados sin contarse a sí misma', async () => {
    const { prisma, service } = armar();
    prisma.guiaRecibida.findFirst
      .mockResolvedValueOnce({ id: 1, anuladaEn: null, numero: null, clienteId: 5, clienteNombre: 'JUAN' })
      .mockResolvedValueOnce(null);
    await service.actualizar(1, 10, { numero: ' t002-1 ' });
    expect(prisma.guiaRecibida.findFirst.mock.calls[1][0].where).toMatchObject({
      numero: { equals: 'T002-1', mode: 'insensitive' },
      clienteId: 5,
      id: { not: 1 },
    });
    expect(prisma.guiaRecibida.update.mock.calls[0][0].data).toEqual({ numero: 'T002-1' });
  });

  it('borrar el cliente sin poner otro no se permite', async () => {
    const { prisma, service } = armar();
    prisma.guiaRecibida.findFirst.mockResolvedValue({ id: 1, anuladaEn: null });
    await expect(
      service.actualizar(1, 10, { clienteId: null, clienteNombre: null }),
    ).rejects.toThrow(/de qué cliente/);
  });
});

describe('GuiasRecibidasService fotos', () => {
  it('no pasa de 6 fotos al agregar', async () => {
    const { prisma, service } = armar();
    prisma.guiaRecibida.findFirst.mockResolvedValue({ id: 1, anuladaEn: null });
    prisma.guiaRecibidaFoto.count.mockResolvedValue(5);
    await expect(service.agregarFotos(1, 10, foto(2))).rejects.toThrow(/ya tiene 5/);
  });

  it('no deja la guía sin fotos', async () => {
    const { prisma, service } = armar();
    prisma.guiaRecibida.findFirst.mockResolvedValue({ id: 1, anuladaEn: null });
    prisma.guiaRecibidaFoto.findFirst.mockResolvedValue({ id: 3 });
    prisma.guiaRecibidaFoto.count.mockResolvedValue(1);
    await expect(service.quitarFoto(1, 3, 10, vendedor)).rejects.toThrow(
      /al menos una foto/,
    );
    expect(prisma.guiaRecibidaFoto.update).not.toHaveBeenCalled();
  });

  it('quitar deja rastro de quién la quitó', async () => {
    const { prisma, service } = armar();
    prisma.guiaRecibida.findFirst.mockResolvedValue({ id: 1, anuladaEn: null });
    prisma.guiaRecibidaFoto.findFirst.mockResolvedValue({ id: 3 });
    prisma.guiaRecibidaFoto.count.mockResolvedValue(2);
    await service.quitarFoto(1, 3, 10, vendedor);
    expect(prisma.guiaRecibidaFoto.update).toHaveBeenCalledWith({
      where: { id: 3 },
      data: { quitadaEn: expect.any(Date), quitadaPor: 'Rosa' },
    });
  });
});

describe('GuiasRecibidasService.anular', () => {
  it('solo administración anula', async () => {
    const { service } = armar();
    await expect(service.anular(1, 10, vendedor, 'error')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('el administrador anula con motivo y nombre', async () => {
    const { prisma, service } = armar();
    prisma.guiaRecibida.findFirst.mockResolvedValue({ id: 1, anuladaEn: null });
    await service.anular(1, 10, admin, '  foto equivocada ');
    expect(prisma.guiaRecibida.update.mock.calls[0][0].data).toEqual({
      anuladaEn: expect.any(Date),
      anuladaPor: 'Rosa',
      motivoAnulacion: 'foto equivocada',
    });
  });
});

describe('GuiasRecibidasService.listar', () => {
  it('por defecto solo vigentes, de la empresa, más nuevas primero', async () => {
    const { prisma, service } = armar();
    prisma.guiaRecibida.count.mockResolvedValue(0);
    prisma.guiaRecibida.findMany.mockResolvedValue([]);
    await service.listar(10, { q: 't001 - 5', limit: 500 });
    const arg = prisma.guiaRecibida.findMany.mock.calls[0][0];
    expect(arg.where).toMatchObject({ empresaId: 10, anuladaEn: null });
    expect(arg.where.OR).toEqual(
      expect.arrayContaining([{ numero: { contains: 'T001-5', mode: 'insensitive' } }]),
    );
    expect(arg.take).toBe(100);
    expect(arg.orderBy).toEqual([{ fecha: 'desc' }, { id: 'desc' }]);
  });
});
