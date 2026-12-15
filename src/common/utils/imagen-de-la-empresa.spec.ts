import { BadRequestException } from '@nestjs/common';
import {
  exigirImagenDeLaEmpresa,
  keyDeUrlS3,
  keyEsDeLaEmpresa,
} from './imagen-de-la-empresa';

const S3 = 'https://bucket.s3.us-east-1.amazonaws.com/';

const prismaCon = (producto: unknown = null, plantilla: unknown = null) => ({
  producto: { findFirst: jest.fn(async () => producto) },
  productoPlantilla: { findFirst: jest.fn(async () => plantilla) },
});

describe('keyDeUrlS3 / keyEsDeLaEmpresa', () => {
  it('saca la key solo de las URLs de S3', () => {
    expect(keyDeUrlS3(`${S3}productos/empresa-5/a.webp`)).toBe(
      'productos/empresa-5/a.webp',
    );
    expect(keyDeUrlS3('https://cdn.otro.com/a.webp')).toBeNull();
    expect(keyDeUrlS3(undefined)).toBeNull();
  });

  it('la key es de la empresa solo si cuelga de su carpeta', () => {
    expect(keyEsDeLaEmpresa('productos/empresa-5/a.webp', 5)).toBe(true);
    expect(keyEsDeLaEmpresa('productos/empresa-50/a.webp', 5)).toBe(false);
    expect(keyEsDeLaEmpresa('comprobantes/empresa-9/f.pdf', 5)).toBe(false);
    expect(keyEsDeLaEmpresa('x/y/productos/empresa-5/a.webp', 5)).toBe(false);
    expect(keyEsDeLaEmpresa('banners/empresa-5/b.webp', 5, 'banners')).toBe(true);
    expect(keyEsDeLaEmpresa('productos/empresa-5/b.webp', 5, 'banners')).toBe(false);
  });
});

describe('exigirImagenDeLaEmpresa', () => {
  it('deja pasar externas, data-URI, vacías y las propias (firmadas o no)', async () => {
    const prisma = prismaCon();
    await expect(
      exigirImagenDeLaEmpresa(
        prisma,
        [
          null,
          '',
          'https://cdn.otro.com/a.webp',
          'data:image/png;base64,AAAA',
          `${S3}productos/empresa-5/producto-1/principal-1.webp`,
          `${S3}productos/empresa-5/producto-1/extra-1.webp?X-Amz-Signature=abc`,
        ],
        5,
      ),
    ).resolves.toBeUndefined();
    expect(prisma.producto.findFirst).not.toHaveBeenCalled();
  });

  it('deja pasar el catálogo compartido de plantillas', async () => {
    await expect(
      exigirImagenDeLaEmpresa(
        prismaCon(),
        [`${S3}productos/empresa-0/producto-3/principal-1.webp`, `${S3}productos/plantillas/3-x-1.webp`],
        5,
      ),
    ).resolves.toBeUndefined();
  });

  it('rechaza un archivo de otra empresa', async () => {
    for (const ajena of [
      `${S3}comprobantes/empresa-9/factura/F001-00000001.pdf`,
      `${S3}productos/empresa-9/producto-1/principal-1.webp`,
      `${S3}vouchers-tienda/9/123-abc`,
      `${S3}digitales/empresa-9/producto-1/archivo.zip`,
      // Otro dominio con el bucket en la query: los que firman cortan igual.
      `https://evil.com/?u=amazonaws.com/comprobantes/empresa-9/f.pdf`,
    ]) {
      await expect(
        exigirImagenDeLaEmpresa(prismaCon(), [ajena], 5),
      ).rejects.toThrow(BadRequestException);
    }
  });

  it('no rompe lo que el registro ya tenía guardado', async () => {
    const vieja = `${S3}productos/empresa-9/producto-1/principal-1.webp`;
    await expect(
      exigirImagenDeLaEmpresa(prismaCon(), [`${vieja}?X-Amz-Signature=abc`], 5, [vieja]),
    ).resolves.toBeUndefined();
  });

  it('acepta la foto de un producto propio o de una plantilla aunque la key sea de otra carpeta', async () => {
    const url = `${S3}productos/empresa-9/producto-1/principal-1.webp`;
    const propio = prismaCon({ id: 1 });
    await expect(exigirImagenDeLaEmpresa(propio, [url], 5)).resolves.toBeUndefined();
    expect(propio.producto.findFirst).toHaveBeenCalledWith({
      where: { empresaId: 5, imagenUrl: url },
      select: { id: true },
    });
    await expect(
      exigirImagenDeLaEmpresa(prismaCon(null, { id: 2 }), [url], 5),
    ).resolves.toBeUndefined();
  });
});
