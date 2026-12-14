import { BadRequestException } from '@nestjs/common';
import { KardexService } from './kardex.service';
import {
  exigirSinVariantes,
  mensajeModeloConVariantes,
  nombreCorto,
} from './modelo-con-variantes';

describe('traslados y ajustes sobre un modelo con tallas/colores', () => {
  it('nombra la variante por sus valores, o por lo que agrega al nombre', () => {
    expect(nombreCorto('Pañal', { descripcion: 'Pañal - L', valoresAtributos: { Talla: 'L' } })).toBe('L');
    expect(
      nombreCorto('Polo', { descripcion: 'Polo - Azul / M', valoresAtributos: { Color: 'Azul', Talla: 'M' } }),
    ).toBe('Azul / M');
    expect(nombreCorto('Pañal', { descripcion: 'Pañal - XL', valoresAtributos: {} })).toBe('XL');
    expect(nombreCorto('Pañal', { descripcion: 'Otro nombre', valoresAtributos: null })).toBe('Otro nombre');
  });

  it('el mensaje dice qué elegir y corta las listas largas', () => {
    expect(mensajeModeloConVariantes('Pañal de piso', ['L', 'XL'], 'trasladas')).toBe(
      '«Pañal de piso» tiene tallas/colores: elige cuál trasladas (L, XL).',
    );
    expect(
      mensajeModeloConVariantes('Polo', ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'], 'ajustas'),
    ).toBe('«Polo» tiene tallas/colores: elige cuál ajustas (XS, S, M, L, XL, XXL…).');
    expect(mensajeModeloConVariantes('Polo', [], 'trasladas')).toBe(
      '«Polo» tiene tallas/colores: elige cuál trasladas.',
    );
  });

  it('busca solo modelos con variantes ACTIVAS de la empresa', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await exigirSinVariantes({ producto: { findMany } } as any, 117, [40776, 40776, 5], 'trasladas');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: { in: [40776, 5] },
          empresaId: 117,
          variantes: { some: { estado: 'ACTIVO' } },
        },
      }),
    );
  });

  it('el traslado de un modelo se rechaza antes de mover stock', async () => {
    const tx = {
      producto: {
        findMany: jest.fn().mockResolvedValue([
          {
            descripcion: 'Training Pads Pet + Carbón 8 Capas',
            variantes: [{ descripcion: 'Training Pads Pet + Carbón 8 Capas - L', valoresAtributos: { Talla: 'L' } }],
          },
        ]),
      },
      productoStock: { findUnique: jest.fn(), update: jest.fn(), upsert: jest.fn() },
      movimientoKardex: { create: jest.fn() },
    };
    const service = new KardexService({} as any, {} as any, {} as any);
    const intento = service.trasladarEnTx(
      tx as any,
      { sedeOrigenId: 159, sedeDestinoId: 157, items: [{ productoId: 40775, cantidad: 8 }] },
      117,
      208,
      { sedeOrigen: { nombre: 'Sede Rímac' }, sedeDestino: { nombre: 'Sede Santa Catalina' } },
    );
    await expect(intento).rejects.toThrow(BadRequestException);
    await expect(intento).rejects.toThrow(
      '«Training Pads Pet + Carbón 8 Capas» tiene tallas/colores: elige cuál trasladas (L).',
    );
    expect(tx.movimientoKardex.create).not.toHaveBeenCalled();
    expect(tx.productoStock.update).not.toHaveBeenCalled();
  });

  it('el ajuste de un modelo también se rechaza', async () => {
    const prisma = {
      sede: { findFirst: jest.fn() },
      producto: {
        findFirst: jest.fn().mockResolvedValue({ id: 47238 }),
        findMany: jest.fn().mockResolvedValue([
          {
            descripcion: 'BEBEDERO PORTATIL 500ML',
            variantes: [
              { descripcion: 'BEBEDERO PORTATIL 500ML - Azul', valoresAtributos: { Color: 'Azul' } },
              { descripcion: 'BEBEDERO PORTATIL 500ML - Rosa', valoresAtributos: { Color: 'Rosa' } },
            ],
          },
        ]),
      },
      productoStock: { findUnique: jest.fn() },
    };
    const service = new KardexService(prisma as any, {} as any, {} as any);
    await expect(
      service.realizarAjusteInventario(
        { productoId: 47238, tipoAjuste: 'POSITIVO', cantidad: 2, motivo: 'conteo' } as any,
        117,
        208,
        159,
      ),
    ).rejects.toThrow('«BEBEDERO PORTATIL 500ML» tiene tallas/colores: elige cuál ajustas (Azul, Rosa).');
    expect(prisma.productoStock.findUnique).not.toHaveBeenCalled();
  });
});
