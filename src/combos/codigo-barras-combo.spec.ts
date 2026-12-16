import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  exigirCodigoLibreParaCombo,
  exigirCodigosSinCombo,
  generarEan13ComboAlternativo,
  generarEan13DesdeComboId,
  normalizarCodigoBarrasCombo,
} from './codigo-barras-combo.util';
import { CombosService, buscarComboPorCodigoBarras } from './combos.service';
import {
  esEan13Valido,
  generarEan13DesdeProductoId,
} from '../producto/ean13.util';

describe('Código de barras del combo', () => {
  describe('generarEan13DesdeComboId', () => {
    it('EAN-13 válido con prefijo 29 y determinista', () => {
      const c = generarEan13DesdeComboId(42);
      expect(c).toMatch(/^29\d{11}$/);
      expect(esEan13Valido(c)).toBe(true);
      expect(generarEan13DesdeComboId(42)).toBe(c);
    });

    it('no cae en el espacio de los productos (20…)', () => {
      expect(generarEan13DesdeComboId(1)).not.toBe(
        generarEan13DesdeProductoId(1),
      );
      expect(generarEan13DesdeProductoId(999_999).startsWith('29')).toBe(false);
      expect(generarEan13ComboAlternativo(7, 3).startsWith('29')).toBe(true);
    });

    it('rechaza ids inválidos', () => {
      expect(() => generarEan13DesdeComboId(0)).toThrow();
    });
  });

  describe('normalizarCodigoBarrasCombo', () => {
    it('undefined no toca; vacío o null quita el código', () => {
      expect(normalizarCodigoBarrasCombo(undefined)).toBeUndefined();
      expect(normalizarCodigoBarrasCombo(null)).toBeNull();
      expect(normalizarCodigoBarrasCombo('   ')).toBeNull();
    });

    it('recorta y acepta EAN-13 o código propio', () => {
      expect(normalizarCodigoBarrasCombo(' KIT-01 ')).toBe('KIT-01');
      expect(normalizarCodigoBarrasCombo('2900000000428')).toBe(
        '2900000000428',
      );
    });

    it('rechaza lo que un lector no leería', () => {
      expect(() => normalizarCodigoBarrasCombo('ñandú')).toThrow(
        BadRequestException,
      );
      expect(() => normalizarCodigoBarrasCombo('X'.repeat(30))).toThrow(
        BadRequestException,
      );
    });
  });

  const prismaVacio = () => ({
    producto: { findFirst: jest.fn().mockResolvedValue(null) },
    productoCodigoBarras: { findFirst: jest.fn().mockResolvedValue(null) },
    combo: { findFirst: jest.fn().mockResolvedValue(null) },
  });

  describe('exigirCodigoLibreParaCombo', () => {
    it('pasa si nadie lo usa', async () => {
      await expect(
        exigirCodigoLibreParaCombo(prismaVacio(), 1, 'KIT-1'),
      ).resolves.toBeUndefined();
    });

    it('choca con otro combo (sin contar el mismo)', async () => {
      const prisma = prismaVacio();
      prisma.combo.findFirst.mockResolvedValue({ nombre: 'Pack A' });
      await expect(
        exigirCodigoLibreParaCombo(prisma, 1, 'KIT-1', 5),
      ).rejects.toThrow('combo: Pack A');
      expect(prisma.combo.findFirst.mock.calls[0][0].where).toMatchObject({
        empresaId: 1,
        id: { not: 5 },
      });
    });

    it('choca con el código de barras o SKU de un producto', async () => {
      const prisma = prismaVacio();
      prisma.producto.findFirst.mockResolvedValue({ descripcion: 'Taladro' });
      await expect(
        exigirCodigoLibreParaCombo(prisma, 1, 'PR001'),
      ).rejects.toThrow(ForbiddenException);
      const where = prisma.producto.findFirst.mock.calls[0][0].where;
      expect(where.OR).toHaveLength(2);
    });

    it('choca con un código alterno o interno de presentación', async () => {
      const prisma = prismaVacio();
      prisma.productoCodigoBarras.findFirst.mockResolvedValue({
        producto: { descripcion: 'Cerveza' },
      });
      await expect(
        exigirCodigoLibreParaCombo(prisma, 1, 'SIX'),
      ).rejects.toThrow('producto: Cerveza');
    });
  });

  describe('exigirCodigosSinCombo (lado del producto)', () => {
    it('ignora vacíos y no repite consultas', async () => {
      const prisma = prismaVacio();
      await exigirCodigosSinCombo(prisma, 1, [null, '', 'A', 'a', undefined]);
      expect(prisma.combo.findFirst).toHaveBeenCalledTimes(1);
    });

    it('rechaza un código que es de un combo', async () => {
      const prisma = prismaVacio();
      prisma.combo.findFirst.mockResolvedValue({ nombre: 'Kit Horno' });
      await expect(
        exigirCodigosSinCombo(prisma, 1, ['2900000000015']),
      ).rejects.toThrow('combo: Kit Horno');
    });
  });

  describe('buscarComboPorCodigoBarras', () => {
    it('solo combos activos y vigentes de la empresa, con el armable de la sede', async () => {
      const prisma = {
        combo: {
          findFirst: jest.fn().mockResolvedValue({
            id: 3,
            nombre: 'Kit',
            items: [
              {
                cantidad: 2,
                producto: {
                  id: 1,
                  stock: 50,
                  stocks: [{ stock: 5 }],
                  _count: { variantes: 0 },
                },
              },
              {
                cantidad: 1,
                producto: {
                  id: 2,
                  stock: 50,
                  stocks: [{ stock: 9 }],
                  _count: { variantes: 0 },
                },
              },
            ],
          }),
        },
      };
      const r: any = await buscarComboPorCodigoBarras(prisma, 7, ' KIT-1 ', 4);
      const where = prisma.combo.findFirst.mock.calls[0][0].where;
      expect(where).toMatchObject({ empresaId: 7, activo: true });
      expect(where.codigoBarras).toEqual({
        equals: 'KIT-1',
        mode: 'insensitive',
      });
      expect(r.stockDisponible).toBe(2);
      // `stocks` no viaja: el POS mira producto.stock, igual que con findAll.
      expect(r.items[0].producto.stocks).toBeUndefined();
      expect(r.items[0].producto.requiereVariante).toBe(false);
    });

    it('null sin código o sin coincidencia', async () => {
      const prisma = {
        combo: { findFirst: jest.fn().mockResolvedValue(null) },
      };
      expect(await buscarComboPorCodigoBarras(prisma, 1, '  ')).toBeNull();
      expect(prisma.combo.findFirst).not.toHaveBeenCalled();
      expect(await buscarComboPorCodigoBarras(prisma, 1, 'X')).toBeNull();
    });
  });

  describe('CombosService.generarCodigosBarras', () => {
    it('genera solo a los que no tienen y no pisa el existente', async () => {
      const prisma: any = {
        ...prismaVacio(),
        combo: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([
            { id: 10, codigoBarras: null },
            { id: 11, codigoBarras: 'PROPIO' },
          ]),
          update: jest.fn((args) => args),
        },
        $transaction: jest.fn((ops) => Promise.all(ops)),
      };
      const service = new CombosService(prisma, {} as any);
      const r = await service.generarCodigosBarras(1, [10, 11]);
      expect(r.generados).toEqual([
        { id: 10, codigoBarras: generarEan13DesdeComboId(10) },
      ]);
      expect(r.omitidos).toEqual([{ id: 11, motivo: 'ya tiene código' }]);
      expect(prisma.combo.update).toHaveBeenCalledTimes(1);
    });

    it('si el determinista está ocupado por un producto, usa el siguiente libre', async () => {
      const prisma: any = {
        ...prismaVacio(),
        combo: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([{ id: 10, codigoBarras: '' }]),
          update: jest.fn((args) => args),
        },
        $transaction: jest.fn((ops) => Promise.all(ops)),
      };
      prisma.producto.findFirst.mockResolvedValueOnce({
        descripcion: 'Tecleado a mano',
      });
      const service = new CombosService(prisma, {} as any);
      const r = await service.generarCodigosBarras(1, [10]);
      expect(r.generados[0].codigoBarras).toBe(
        generarEan13ComboAlternativo(10, 1),
      );
    });
  });

  describe('CombosService.create / update con código', () => {
    const base = () => {
      const prisma: any = {
        ...prismaVacio(),
        producto: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest
            .fn()
            .mockResolvedValue([
              {
                id: 1,
                precioUnitario: 10,
                descripcion: 'A',
                _count: { variantes: 0 },
              },
            ]),
        },
        combo: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn((args) => ({ id: 9, ...args.data, items: [] })),
          update: jest.fn((args) => ({ id: 9, ...args.data, items: [] })),
        },
        imagen: { findFirst: jest.fn() },
      };
      return { prisma, service: new CombosService(prisma, {} as any) };
    };

    it('create guarda el código recortado', async () => {
      const { prisma, service } = base();
      await service.create(1, {
        nombre: 'Kit',
        precioCombo: 15,
        codigoBarras: ' KIT-9 ',
        items: [{ productoId: 1, cantidad: 1 }],
      });
      expect(prisma.combo.create.mock.calls[0][0].data.codigoBarras).toBe(
        'KIT-9',
      );
    });

    it('create rechaza un código que ya es de un producto', async () => {
      const { prisma, service } = base();
      prisma.producto.findFirst.mockResolvedValue({ descripcion: 'Martillo' });
      await expect(
        service.create(1, {
          nombre: 'Kit',
          precioCombo: 15,
          codigoBarras: '775',
          items: [{ productoId: 1, cantidad: 1 }],
        }),
      ).rejects.toThrow('producto: Martillo');
      expect(prisma.combo.create).not.toHaveBeenCalled();
    });

    it('update con el mismo código no lo vuelve a validar; vacío lo quita', async () => {
      const { prisma, service } = base();
      prisma.combo.findFirst.mockResolvedValue({
        id: 9,
        codigoBarras: 'KIT-9',
        items: [],
      });
      await service.update(9, 1, { codigoBarras: 'KIT-9' });
      expect(prisma.producto.findFirst).not.toHaveBeenCalled();
      await service.update(9, 1, { codigoBarras: '' });
      expect(prisma.combo.update.mock.calls[1][0].data.codigoBarras).toBeNull();
    });
  });
});
