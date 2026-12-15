/**
 * Las imágenes del producto llegan como URL en el cuerpo y luego se firman
 * sacando la key de esa URL. Guardando la URL del PDF o del archivo de otra
 * empresa como "imagen", el listado devolvía su enlace firmado.
 */
import { BadRequestException } from '@nestjs/common';
import { ProductoService } from './producto.service';

const S3 = 'https://bucket.s3.us-east-1.amazonaws.com/';
const AJENA = `${S3}comprobantes/empresa-9/factura/F001-00000001.pdf`;
const PROPIA = `${S3}productos/empresa-5/producto-1/extra-1.webp`;

function armar(producto: Record<string, unknown> | null = { id: 1, imagenUrl: null, imagenesExtra: null }) {
  const prisma: any = {
    producto: {
      findFirst: jest.fn(async ({ where }: any) => (where.imagenUrl ? null : producto)),
      findMany: jest.fn(async () => []),
      update: jest.fn(async () => ({})),
    },
    productoCodigoBarras: { findMany: jest.fn(async () => []) },
    productoPlantilla: { findFirst: jest.fn(async () => null) },
    empresa: { findFirst: jest.fn(async () => ({ rubro: { nombre: 'Bodega' } })) },
  };
  const s3 = { getSignedGetUrl: jest.fn(async (k: string) => `${S3}${k}?firma=1`) };
  const service = Object.create(ProductoService.prototype);
  service.prisma = prisma;
  service.s3 = s3;
  return { service, prisma, s3 };
}

describe('Producto: imágenes solo de la empresa', () => {
  it('PATCH imagenes-extra rechaza una key de otra empresa y no guarda ni firma', async () => {
    const { service, prisma, s3 } = armar();
    await expect(service.setImagenesExtra(5, 1, [PROPIA, AJENA])).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.producto.update).not.toHaveBeenCalled();
    expect(s3.getSignedGetUrl).not.toHaveBeenCalled();
  });

  it('PATCH imagenes-extra guarda propias, externas y las que ya tenía', async () => {
    const vieja = `${S3}productos/empresa-9/producto-7/extra-1.webp`;
    const { service, prisma } = armar({ id: 1, imagenUrl: null, imagenesExtra: JSON.stringify([vieja]) });
    await service.setImagenesExtra(5, 1, [PROPIA]);
    await service.setImagenesExtra(5, 1, [`${vieja}?firma=1`, 'https://cdn.otro.com/a.jpg']);
    expect(prisma.producto.update).toHaveBeenCalledTimes(2);
  });

  it('crear/editar: rechaza imagen principal, de presentación o de variante ajena', async () => {
    const { service } = armar();
    for (const data of [
      { imagenUrl: AJENA },
      { codigosBarrasExtra: ['7750001', { codigo: 'X', imagenUrl: AJENA }] },
      { variantesConfig: [{ valoresAtributos: { Talla: 'M' }, imagenUrl: AJENA }] },
    ]) {
      await expect(service.exigirImagenesPropias(5, data)).rejects.toThrow(
        BadRequestException,
      );
    }
  });

  it('crear/editar: lo propio, lo externo y el catálogo compartido pasan sin consultar la base', async () => {
    const { service, prisma } = armar();
    await service.exigirImagenesPropias(5, {
      imagenUrl: `${S3}productos/empresa-0/producto-3/principal-1.webp`,
      codigosBarrasExtra: [{ codigo: 'X', imagenUrl: 'data:image/png;base64,AAAA' }],
      variantesConfig: [{ imagenUrl: PROPIA }, { imagenUrl: 'https://cdn.otro.com/a.jpg' }],
    });
    expect(prisma.producto.findFirst).not.toHaveBeenCalled();
    expect(prisma.productoCodigoBarras.findMany).not.toHaveBeenCalled();
  });

  it('editar: reenviar la imagen que el producto ya tenía no falla', async () => {
    const vieja = `${S3}productos/empresa-9/producto-7/principal-1.webp`;
    const { service } = armar();
    await expect(
      service.exigirImagenesPropias(5, { imagenUrl: `${vieja}?firma=1` }, { id: 1, imagenUrl: vieja }),
    ).resolves.toBeUndefined();
  });
});

describe('Producto: galería por color (la firma la tienda)', () => {
  it('rechaza una URL ajena dentro de atributosTecnicos.galeriaPorColor', async () => {
    const { service } = armar();
    await expect(
      service.exigirImagenesPropias(5, {
        atributosTecnicos: { galeriaPorColor: { Rojo: [PROPIA, AJENA] } },
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.exigirImagenesPropias(5, {
        atributosTecnicos: JSON.stringify({ galeriaPorColor: { Rojo: [AJENA] } }),
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.exigirImagenesPropias(5, {
        atributosTecnicos: { galeriaPorColor: { Rojo: [PROPIA] }, material: 'Algodón' },
      }),
    ).resolves.toBeUndefined();
  });
});
