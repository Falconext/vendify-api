/**
 * La imagen del banner se firma y se BORRA sacando la key de la URL guardada.
 * Antes la URL llegaba libre en el cuerpo: bastaba crear un banner con la URL
 * de un archivo de otra empresa y eliminarlo para borrarle ese archivo.
 */
import { BadRequestException } from '@nestjs/common';
import { BannersService } from './banners.service';

const S3 = 'https://bucket.s3.us-east-1.amazonaws.com/';

function armar(guardado: Record<string, unknown> | null = null) {
  const prisma = {
    banner: {
      count: jest.fn(async () => 0),
      create: jest.fn(async ({ data }: any) => ({ id: 1, ...data })),
      findFirst: jest.fn(async () => (guardado ? { ...guardado } : null)),
      update: jest.fn(async ({ data }: any) => ({ id: 1, ...data })),
      delete: jest.fn(async () => ({ id: 1 })),
    },
  };
  const features = {
    validarFeature: jest.fn(async () => undefined),
    validarLimite: jest.fn(async () => undefined),
  };
  const s3 = {
    deleteFile: jest.fn(async () => undefined),
    // Como en producción: la firmada sigue siendo una URL del bucket.
    getSignedGetUrl: jest.fn(async (k: string) => `${S3}${k}?X-Amz-Signature=x`),
    uploadImage: jest.fn(async (_b: unknown, k: string) => `${S3}${k}`),
  };
  const servicio = new BannersService(prisma as any, features as any, s3 as any);
  return { servicio, prisma, s3 };
}

describe('Banners: S3 solo de la propia empresa', () => {
  it('crear rechaza la URL de un archivo de S3 de otra empresa', async () => {
    const { servicio, prisma } = armar();
    await expect(
      servicio.create(5, { imagenUrl: `${S3}comprobantes/empresa-9/factura/F001-1.pdf` }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      servicio.create(5, { imagenUrl: `${S3}banners/empresa-9/banner-1.webp` }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.banner.create).not.toHaveBeenCalled();
  });

  it('crear acepta una URL externa o una propia', async () => {
    const { servicio, prisma } = armar();
    await servicio.create(5, { imagenUrl: 'https://cdn.otro.com/b.webp' });
    await servicio.create(5, { imagenUrl: `${S3}banners/empresa-5/banner-1.webp` });
    expect(prisma.banner.create).toHaveBeenCalledTimes(2);
  });

  it('editar rechaza imagenUrl ajena y no manda productoId a la base', async () => {
    const { servicio, prisma } = armar({ id: 1, empresaId: 5, imagenUrl: 'https://cdn.otro.com/b.webp' });
    await expect(
      servicio.update(1, 5, { imagenUrl: `${S3}pagos/empresa-9/pago-1/comprobante-1.webp` }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.banner.update).not.toHaveBeenCalled();

    await servicio.update(1, 5, { titulo: 'Hola', productoId: 3 });
    expect(prisma.banner.update.mock.calls[0][0].data).toEqual({ titulo: 'Hola' });
  });

  it('eliminar NO borra de S3 un archivo ajeno ya guardado, ni lo firma', async () => {
    const { servicio, prisma, s3 } = armar({
      id: 1,
      empresaId: 5,
      imagenUrl: `${S3}comprobantes/empresa-9/factura/F001-1.pdf`,
    });
    await servicio.remove(1, 5);
    expect(s3.deleteFile).not.toHaveBeenCalled();
    expect(s3.getSignedGetUrl).not.toHaveBeenCalled();
    expect(prisma.banner.delete).toHaveBeenCalled();
  });

  it('eliminar tampoco borra un archivo propio que no es un banner', async () => {
    const { servicio, s3 } = armar({
      id: 1,
      empresaId: 5,
      imagenUrl: `${S3}comprobantes/empresa-5/factura/F001-1.pdf`,
    });
    await servicio.remove(1, 5);
    expect(s3.deleteFile).not.toHaveBeenCalled();
  });

  it('eliminar sí borra el banner propio', async () => {
    const { servicio, s3 } = armar({
      id: 1,
      empresaId: 5,
      imagenUrl: `${S3}banners/empresa-5/banner-1.webp`,
    });
    await servicio.remove(1, 5);
    expect(s3.deleteFile).toHaveBeenCalledWith('banners/empresa-5/banner-1.webp');
  });

  it('listar no firma keys ajenas', async () => {
    const { servicio, prisma, s3 } = armar();
    (prisma.banner as any).findMany = jest.fn(async () => [
      { id: 1, imagenUrl: `${S3}banners/empresa-5/banner-1.webp` },
      { id: 2, imagenUrl: `${S3}comprobantes/empresa-9/factura/F001-1.pdf` },
    ]);
    const lista = await servicio.findAll(5);
    expect(s3.getSignedGetUrl).toHaveBeenCalledTimes(1);
    expect(lista[0].imagenUrl).toContain('X-Amz-Signature');
    expect(lista[1].imagenUrl).not.toContain('X-Amz-Signature');
    expect(lista[1].imagenUrl).toContain('comprobantes/empresa-9');
  });
});
