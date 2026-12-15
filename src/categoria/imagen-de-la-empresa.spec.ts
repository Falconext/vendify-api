/** Categoría, marca y kit guardan `imagenUrl` del cuerpo: una de S3 debe ser de la empresa. */
import { BadRequestException } from '@nestjs/common';
import { CategoriaService } from './categoria.service';
import { MarcaService } from '../marca/marca.service';
import { CombosService } from '../combos/combos.service';

const S3 = 'https://bucket.s3.us-east-1.amazonaws.com/';
const AJENA = `${S3}comprobantes/empresa-9/factura/F001-00000001.pdf`;

function prismaDe(modelo: 'categoria' | 'marca' | 'combo', actual: any) {
  return {
    [modelo]: {
      findFirst: jest.fn(async ({ where }: any) => (where.NOT || where.nombre ? null : actual)),
      create: jest.fn(async ({ data }: any) => ({ id: 1, ...data })),
      update: jest.fn(async ({ data }: any) => ({ id: 1, ...data })),
    },
    producto: { findFirst: jest.fn(async () => null) },
    productoPlantilla: { findFirst: jest.fn(async () => null) },
  } as any;
}

describe('imagenUrl del cuerpo en categoría, marca y kit', () => {
  it('categoría: rechaza la ajena al crear y al editar; acepta la propia', async () => {
    const prisma = prismaDe('categoria', { id: 1, empresaId: 5, imagenUrl: null });
    const service = Object.create(CategoriaService.prototype);
    service.prisma = prisma;
    await expect(service.crear({ nombre: 'A', imagenUrl: AJENA }, 5)).rejects.toThrow(BadRequestException);
    await expect(service.actualizar(1, { nombre: 'A', imagenUrl: AJENA }, 5)).rejects.toThrow(BadRequestException);
    expect(prisma.categoria.create).not.toHaveBeenCalled();
    expect(prisma.categoria.update).not.toHaveBeenCalled();
    await service.actualizar(1, { nombre: 'A', imagenUrl: `${S3}categorias/empresa-5/categoria-1/1.webp` }, 5);
    expect(prisma.categoria.update).toHaveBeenCalledTimes(1);
  });

  it('marca: rechaza la ajena; no rompe la que ya estaba guardada', async () => {
    const vieja = `${S3}marcas/empresa-9/marca-1/1.webp`;
    const prisma = prismaDe('marca', { id: 1, empresaId: 5, imagenUrl: vieja });
    const service = Object.create(MarcaService.prototype);
    service.prisma = prisma;
    await expect(service.crear({ nombre: 'A', imagenUrl: AJENA }, 5)).rejects.toThrow(BadRequestException);
    await expect(service.actualizar(1, { nombre: 'A', imagenUrl: AJENA }, 5)).rejects.toThrow(BadRequestException);
    await service.actualizar(1, { nombre: 'A', imagenUrl: `${vieja}?X-Amz-Signature=1` }, 5);
    expect(prisma.marca.update).toHaveBeenCalledTimes(1);
  });

  it('kit: la imagen por URL tiene que ser propia o la foto de un producto de la empresa', async () => {
    const prisma = prismaDe('combo', { id: 1, empresaId: 5, imagenUrl: null });
    const service = Object.create(CombosService.prototype);
    service.prisma = prisma;
    await expect(service.actualizarImagenDesdeUrl(5, 1, AJENA)).rejects.toThrow(BadRequestException);
    expect(prisma.combo.update).not.toHaveBeenCalled();

    // Foto de un producto propio que vino del catálogo (key de otra carpeta).
    const delCatalogo = `${S3}productos/empresa-9/producto-3/principal-1.webp`;
    prisma.producto.findFirst.mockResolvedValueOnce({ id: 3 });
    await service.actualizarImagenDesdeUrl(5, 1, delCatalogo);
    expect(prisma.combo.update).toHaveBeenCalledTimes(1);
  });
});
