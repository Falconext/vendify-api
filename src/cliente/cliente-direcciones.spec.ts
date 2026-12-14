import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ClienteService } from './cliente.service';

describe('ClienteService — direcciones adicionales', () => {
  const prisma: any = {
    cliente: { findFirst: jest.fn() },
    clienteDireccion: { count: jest.fn(), findFirst: jest.fn(), create: jest.fn(), deleteMany: jest.fn() },
  };
  const s = new (ClienteService as any)(prisma) as ClienteService;
  beforeEach(() => jest.resetAllMocks());

  it('lista la fiscal primero y luego las guardadas', async () => {
    prisma.cliente.findFirst.mockResolvedValue({
      direccion: 'AV. SAN CRISTOBAL 205', ubigeo: '110201',
      direccionesAdicionales: [{ id: 7, etiqueta: 'Colegio', direccion: 'COLEGIO SR DE LOS MILAGROS', ubigeo: '110201' }],
    });
    const r = await s.listarDirecciones(1, 9);
    expect(r).toEqual([
      { id: null, etiqueta: 'Fiscal (SUNAT)', direccion: 'AV. SAN CRISTOBAL 205', ubigeo: '110201', principal: true },
      { id: 7, etiqueta: 'Colegio', direccion: 'COLEGIO SR DE LOS MILAGROS', ubigeo: '110201', principal: false },
    ]);
    expect(prisma.cliente.findFirst.mock.calls[0][0].where).toEqual({ id: 1, empresaId: 9 });
  });

  it('agrega una nueva; no repite ni acepta clientes de otra empresa', async () => {
    prisma.cliente.findFirst.mockResolvedValue({ id: 1 });
    prisma.clienteDireccion.count.mockResolvedValue(0);
    prisma.clienteDireccion.findFirst.mockResolvedValue(null);
    prisma.clienteDireccion.create.mockResolvedValue({ id: 8 });
    await s.agregarDireccion(1, 9, { etiqueta: 'Almacén', direccion: '  Jr. Lima 1 ', ubigeo: '150101' });
    expect(prisma.clienteDireccion.create.mock.calls[0][0].data).toEqual({ clienteId: 1, empresaId: 9, etiqueta: 'Almacén', direccion: 'Jr. Lima 1', ubigeo: '150101' });
    prisma.clienteDireccion.findFirst.mockResolvedValue({ id: 8 });
    await expect(s.agregarDireccion(1, 9, { direccion: 'Jr. Lima 1', ubigeo: '150101' })).rejects.toBeInstanceOf(BadRequestException);
    prisma.cliente.findFirst.mockResolvedValue(null);
    await expect(s.agregarDireccion(1, 99, { direccion: 'x' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('borra solo dentro de su empresa', async () => {
    prisma.clienteDireccion.deleteMany.mockResolvedValue({ count: 0 });
    await expect(s.eliminarDireccion(1, 99, 8)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.clienteDireccion.deleteMany.mock.calls[0][0].where).toEqual({ id: 8, clienteId: 1, empresaId: 99 });
  });
});

describe('ClienteService — direcciones por documento', () => {
  it('busca el cliente activo de la empresa por documento; sin cliente devuelve []', async () => {
    const prisma: any = { cliente: { findFirst: jest.fn() }, clienteDireccion: {} };
    const s = new (ClienteService as any)(prisma) as ClienteService;
    prisma.cliente.findFirst.mockResolvedValueOnce(null);
    expect(await s.listarDireccionesPorDocumento('40420741', 9)).toEqual([]);
    expect(prisma.cliente.findFirst.mock.calls[0][0].where).toEqual({ empresaId: 9, nroDoc: '40420741', estado: 'ACTIVO' });
    expect(await s.listarDireccionesPorDocumento('  ', 9)).toEqual([]);
  });
});
