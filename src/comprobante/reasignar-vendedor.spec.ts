/**
 * Elegan 26-11: cambiar el vendedor de una venta ya emitida solo se podía con
 * "Cobranza con vendedores de campo" activo. Ahora el administrador puede en
 * cualquier negocio; la encargada solo con cobranza en campo.
 */
jest.mock('archiver', () => () => ({
  append: () => undefined,
  finalize: () => undefined,
  pipe: () => undefined,
}));

import { ForbiddenException } from '@nestjs/common';
import { ComprobanteService } from './comprobante.service';

function armar(cobranzaCampo = false) {
  const svc: any = Object.create(ComprobanteService.prototype);
  svc.prisma = {
    empresa: { findUnique: jest.fn(async () => ({ cobranzaCampo })) },
    comprobante: {
      findFirst: jest.fn(async () => ({
        id: 5,
        usuarioId: 230,
        fechaEmision: new Date('2026-11-20'),
        detalles: [],
      })),
      update: jest.fn(async ({ data }) => ({ id: 5, ...data })),
    },
    usuario: {
      findFirst: jest.fn(async ({ where }) =>
        where.id === 231 ? { id: 231, nombre: ' Cielo Chalco ' } : null,
      ),
    },
    comisionVendedor: { findMany: jest.fn(async () => []) },
  };
  return svc;
}

describe('actualizarVendedorCampo', () => {
  it('el administrador lo cambia sin cobranza en campo', async () => {
    const svc = armar(false);
    await svc.actualizarVendedorCampo(122, 5, 231, 'ADMIN_EMPRESA');
    expect(svc.prisma.comprobante.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { vendedorCampoId: 231, vendedorCampoNombre: 'Cielo Chalco', s3PdfUrl: null },
      }),
    );
  });

  it('la encargada no puede sin cobranza en campo', async () => {
    const svc = armar(false);
    await expect(svc.actualizarVendedorCampo(122, 5, 231, 'USUARIO_EMPRESA')).rejects.toBeInstanceOf(ForbiddenException);
    expect(svc.prisma.comprobante.update).not.toHaveBeenCalled();
  });

  it('la encargada sí puede con cobranza en campo', async () => {
    const svc = armar(true);
    await svc.actualizarVendedorCampo(122, 5, 231, 'USUARIO_EMPRESA');
    expect(svc.prisma.comprobante.update).toHaveBeenCalled();
  });

  it('quitarlo vuelve al emisor y no deja nombre', async () => {
    const svc = armar(false);
    await svc.actualizarVendedorCampo(122, 5, null, 'ADMIN_EMPRESA');
    expect(svc.prisma.comprobante.update.mock.calls[0][0].data).toEqual({
      vendedorCampoId: null,
      vendedorCampoNombre: null,
      s3PdfUrl: null,
    });
  });

  it('un vendedor de otra empresa se rechaza', async () => {
    const svc = armar(false);
    await expect(svc.actualizarVendedorCampo(122, 5, 999, 'ADMIN_EMPRESA')).rejects.toThrow('no pertenece');
  });
});
