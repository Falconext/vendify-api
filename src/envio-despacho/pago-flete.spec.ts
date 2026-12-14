/**
 * "Pago del flete" (PUNTO FERRETERO 10-12): al registrar el pago final se
 * anota lo que se le pagó al motorizado o a la agencia. Va al despacho de la
 * venta (`costoCourier`), nunca al pago.
 */
import {
  BadRequestException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import {
  despachoDeVenta,
  guardarPagoFlete,
  GuardarPagoFleteDto,
  leerPagoFlete,
  montoDeFlete,
} from './pago-flete';

function armar(opciones: { venta?: boolean; propio?: any; nota?: any } = {}) {
  return {
    comprobante: {
      findFirst: jest
        .fn()
        .mockResolvedValue(opciones.venta === false ? null : { id: 120 }),
    },
    envioDespacho: {
      findUnique: jest.fn().mockResolvedValue(opciones.propio ?? null),
      update: jest.fn().mockResolvedValue({}),
    },
    envioDespachoNota: {
      findUnique: jest.fn().mockResolvedValue(opciones.nota ?? null),
    },
  };
}

describe('Pago del flete', () => {
  describe('montoDeFlete', () => {
    it('redondea a céntimos y acepta coma decimal', () => {
      expect(montoDeFlete(12.345)).toBe(12.35);
      expect(montoDeFlete('8,5')).toBe(8.5);
      expect(montoDeFlete(0)).toBe(0);
    });
    it('rechaza negativos, vacíos, texto y montos absurdos', () => {
      for (const v of [-1, '', null, 'abc', NaN, 100001]) {
        expect(() => montoDeFlete(v)).toThrow(BadRequestException);
      }
    });
  });

  it('el DTO exige un número de 0 a 100 000', async () => {
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const meta = { type: 'body' as const, metatype: GuardarPagoFleteDto };
    await expect(
      pipe.transform({ costoCourier: '15.5' }, meta),
    ).resolves.toMatchObject({ costoCourier: 15.5 });
    await expect(
      pipe.transform({ costoCourier: -2 }, meta),
    ).rejects.toBeDefined();
    await expect(pipe.transform({}, meta)).rejects.toBeDefined();
  });

  it('venta de otra empresa: 404 sin mirar despachos', async () => {
    const prisma = armar({ venta: false });
    await expect(despachoDeVenta(prisma, 120, 3)).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.comprobante.findFirst.mock.calls[0][0].where).toEqual({
      id: 120,
      empresaId: 3,
    });
    expect(prisma.envioDespacho.findUnique).not.toHaveBeenCalled();
  });

  it('venta sin envío: el formulario no muestra el campo', async () => {
    const prisma = armar();
    await expect(leerPagoFlete(prisma, 120, 3)).resolves.toEqual({
      tieneDespacho: false,
    });
  });

  it('lee el pago ya anotado del despacho propio', async () => {
    const prisma = armar({
      propio: {
        id: 50,
        costoCourier: 9,
        transportista: 'PROPIOS',
        comprobanteId: 120,
      },
    });
    await expect(leerPagoFlete(prisma, 120, 3)).resolves.toEqual({
      tieneDespacho: true,
      costoCourier: 9,
      transportista: 'PROPIOS',
      agrupadaEn: null,
    });
  });

  it('nota que viaja en el paquete de otra: usa ese despacho y lo dice', async () => {
    const prisma = armar({
      nota: {
        despacho: {
          id: 77,
          costoCourier: null,
          transportista: 'SHALOM_PRO',
          comprobanteId: 100,
          comprobante: { serie: 'NV01', correlativo: 15 },
        },
      },
    });
    const r = await guardarPagoFlete(prisma, 120, 3, 18);
    expect(prisma.envioDespacho.update).toHaveBeenCalledWith({
      where: { id: 77 },
      data: { costoCourier: 18 },
    });
    expect(r).toMatchObject({
      costoCourier: 18,
      anterior: null,
      agrupadaEn: 'NV01-00000015',
    });
  });

  it('guardar en una venta sin envío: 404 y no escribe nada', async () => {
    const prisma = armar();
    await expect(guardarPagoFlete(prisma, 120, 3, 10)).rejects.toThrow(
      /no tiene envío/,
    );
    expect(prisma.envioDespacho.update).not.toHaveBeenCalled();
  });

  it('monto inválido: 400 antes de ir a la base', async () => {
    const prisma = armar({ propio: { id: 50 } });
    await expect(guardarPagoFlete(prisma, 120, 3, -5)).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.comprobante.findFirst).not.toHaveBeenCalled();
  });
});

describe('Auditoría del pago del flete', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { AUD } = require('../auditoria/reglas');
  const regla = AUD.despachoPagoFlete;
  const venta = {
    tipoDoc: 'NV',
    serie: 'NV01',
    correlativo: 15,
    mtoImpVenta: 300,
    tipoMoneda: 'PEN',
  };
  const ctx = (respuesta: any) =>
    ({
      antes: venta,
      despues: venta,
      cambios: { campos: [] },
      req: { params: { comprobanteId: '120' } },
      respuesta,
    }) as any;

  it('anota el monto nuevo y el anterior', () => {
    expect(regla.descripcion(ctx({ costoCourier: 15, anterior: 9 }))).toBe(
      'Anotó el pago del flete de S/ 15.00 (antes S/ 9.00) del envío de la nota de venta NV01-15 por S/ 300.00',
    );
    expect(regla.fotos(ctx({ costoCourier: 15, anterior: 9 }))).toEqual({
      antes: { pagoFlete: 9 },
      despues: { pagoFlete: 15 },
    });
    expect(regla.id({ params: { comprobanteId: '120' } })).toBe('120');
  });

  it('si no cambió, no anota nada', () => {
    expect(
      regla.descripcion(ctx({ costoCourier: 15, anterior: 15 })),
    ).toBeNull();
  });
});
