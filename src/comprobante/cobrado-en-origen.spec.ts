/**
 * OT convertida en nota: el adelanto de la OT no se vuelve a cobrar, la OT se
 * puede entregar cuando su nota está cobrada y no se puede cobrar la OT por
 * segunda vez. Caso real: LINNA MODA OT01-20 → NV01-96 (19-11).
 */
import { BadRequestException } from '@nestjs/common';
import { ComprobanteService } from './comprobante.service';
import { cobradoEnOrigenOT, descontarDeLineas } from './cobrado-en-origen';

const prismaOrigen = (origen: any, sumaPagos: number | null) => ({
  comprobante: { findUnique: jest.fn().mockResolvedValue(origen) },
  pago: { aggregate: jest.fn().mockResolvedValue({ _sum: { monto: sumaPagos } }) },
});

describe('cobradoEnOrigenOT', () => {
  test('suma los pagos de la OT de origen', async () => {
    const p = prismaOrigen({ tipoDoc: 'OT', estadoPago: 'PAGO_PARCIAL', mtoImpVenta: 155 }, 50);
    expect(await cobradoEnOrigenOT(p, 33852)).toBe(50);
  });

  test('sin origen, o con origen que no es OT, es 0', async () => {
    const p = prismaOrigen({ tipoDoc: 'NV', estadoPago: 'COMPLETADO', mtoImpVenta: 100 }, 100);
    expect(await cobradoEnOrigenOT(p, null)).toBe(0);
    expect(await cobradoEnOrigenOT(p, 1)).toBe(0);
  });

  test('OT COMPLETADO sin filas de pago cuenta su total, no la suma de ambos', async () => {
    const p = prismaOrigen({ tipoDoc: 'OT', estadoPago: 'COMPLETADO', mtoImpVenta: 80 }, null);
    expect(await cobradoEnOrigenOT(p, 7)).toBe(80);
    const p2 = prismaOrigen({ tipoDoc: 'OT', estadoPago: 'COMPLETADO', mtoImpVenta: 80 }, 80);
    expect(await cobradoEnOrigenOT(p2, 7)).toBe(80);
  });
});

describe('descontarDeLineas', () => {
  test('quita lo cobrado en la OT de la primera línea en adelante', () => {
    expect(descontarDeLineas([{ method: 'YAPE', amount: 155 }], 50)).toEqual([{ method: 'YAPE', amount: 105 }]);
    expect(
      descontarDeLineas([{ method: 'YAPE', amount: 30 }, { method: 'EFECTIVO', amount: 125 }], 50),
    ).toEqual([{ method: 'EFECTIVO', amount: 105 }]);
  });

  test('si todo ya estaba cobrado no queda ninguna línea', () => {
    expect(descontarDeLineas([{ method: 'YAPE', amount: 50 }], 50)).toEqual([]);
    expect(descontarDeLineas([{ method: 'YAPE', amount: 50 }], 0)).toEqual([{ method: 'YAPE', amount: 50 }]);
  });
});

/** Servicio con solo lo que tocan actualizarEstadoOT y completarPagoOT. */
const servicio = (ot: any, nota: any) => {
  const prisma: any = {
    comprobante: {
      findFirst: jest.fn((args: any) =>
        Promise.resolve(args.where.comprobanteOrigenId ? nota : ot),
      ),
      findUnique: jest.fn().mockResolvedValue(ot),
      update: jest.fn((args: any) => Promise.resolve({ ...ot, ...args.data })),
    },
    pago: { create: jest.fn().mockResolvedValue({ id: 1 }) },
  };
  const svc = Object.create(ComprobanteService.prototype) as any;
  svc.prisma = prisma;
  return { svc, prisma };
};

const OT = {
  id: 33852, empresaId: 86, tipoDoc: 'OT', serie: 'OT01', correlativo: 20,
  saldo: 105, estadoPago: 'PAGO_PARCIAL', estadoEnvioSunat: 'NO_APLICA',
};

describe('entregar una OT', () => {
  test('convertida y con la nota cobrada entera: se entrega', async () => {
    const { svc, prisma } = servicio(OT, { serie: 'NV01', correlativo: 96, saldo: 0 });
    await svc.actualizarEstadoOT(33852, { estadoOT: 'ENTREGADO' }, 86);
    expect(prisma.comprobante.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ estadoOT: 'ENTREGADO' }) }),
    );
  });

  test('convertida con saldo en la nota: no se entrega y dice qué nota', async () => {
    const { svc } = servicio(OT, { serie: 'NV01', correlativo: 96, saldo: 105 });
    await expect(svc.actualizarEstadoOT(33852, { estadoOT: 'ENTREGADO' }, 86)).rejects.toThrow(
      'NV01-96 tiene saldo pendiente',
    );
  });

  test('sin convertir y con saldo: sigue bloqueada como antes', async () => {
    const { svc } = servicio(OT, null);
    await expect(svc.actualizarEstadoOT(33852, { estadoOT: 'ENTREGADO' }, 86)).rejects.toThrow(
      'No se puede marcar como entregado si hay saldo pendiente',
    );
  });
});

describe('cobrar una OT', () => {
  test('convertida: se rechaza y no se crea ningún pago', async () => {
    const { svc, prisma } = servicio(OT, { serie: 'NV01', correlativo: 96, saldo: 105 });
    await expect(svc.completarPagoOT(33852, { montoPagado: 105 }, 141, 86)).rejects.toThrow(BadRequestException);
    await expect(svc.completarPagoOT(33852, { montoPagado: 105 }, 141, 86)).rejects.toThrow(
      'cobra el saldo en esa nota',
    );
    expect(prisma.pago.create).not.toHaveBeenCalled();
  });
});
