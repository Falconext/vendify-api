import { centimos } from './pago.service';

// IRBA NV01-33: 612.30 cobrado en 300 + 300 + 12.30 quedaba con saldo 8.9e-15 y "Parcial".
describe('Saldo en céntimos', () => {
  it('pagar en partes deja el saldo exactamente en 0', () => {
    let saldo = 612.3;
    for (const monto of [300, 300, 12.3]) saldo = centimos(saldo - monto);
    expect(saldo).toBe(0);
    expect(612.3 - 300 - 300 - 12.3).not.toBe(0); // sin redondear, no da 0
  });

  it('no deja de aceptar el último pago por un resto flotante', () => {
    expect(centimos(0.1 + 0.2)).toBe(0.3);
  });
});

// IRBA NV01-64 (26-11): saldo guardado 499.9999999999999 y en pantalla S/ 500.00;
// cobrar los 500 "excedía el saldo pendiente".
describe('Cobrar el saldo que se ve (completarPagoOT)', () => {
  const { ComprobanteService } = require('../comprobante/comprobante.service');
  const armar = (saldo: number) => {
    const service: any = Object.create(ComprobanteService.prototype);
    const creados: any[] = [];
    service.prisma = {
      comprobante: {
        findUnique: jest.fn().mockResolvedValue({ id: 64, empresaId: 7, tipoDoc: 'NV', saldo, mtoImpVenta: 1000, estadoEnvioSunat: null }),
        update: jest.fn(async ({ data }: any) => ({ id: 64, ...data })),
      },
      pago: { create: jest.fn(async ({ data }: any) => { creados.push(data); return { id: 1, ...data }; }) },
    };
    return { service, creados };
  };

  it('acepta cobrar S/ 500 con un saldo de 499.9999999999999 y deja la nota pagada', async () => {
    const { service } = armar(499.9999999999999);
    const r = await service.completarPagoOT(64, { montoPagado: 500 }, 1, 7).catch((e: any) => e);
    expect(String(r?.message ?? '')).not.toMatch(/exceder el saldo/);
    const datos = service.prisma.comprobante.update.mock.calls.at(-1)?.[0]?.data;
    expect(datos?.saldo).toBe(0);
  });

  it('sigue rechazando cobrar de más, con el saldo a 2 decimales', async () => {
    const { service } = armar(500);
    await expect(service.completarPagoOT(64, { montoPagado: 500.5 }, 1, 7)).rejects.toThrow('El monto no puede exceder el saldo pendiente (500.00)');
  });
});
