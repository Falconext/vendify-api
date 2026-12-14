import { PagoService } from './pago.service';
import { diaLima } from '../compras/fecha-pago';

// WAWABB (04-12): facturas cobradas en otras fechas y anotadas después.
describe('Registrar pago con la fecha en que se cobró', () => {
  const armar = () => {
    const service: any = Object.create(PagoService.prototype);
    service.prisma = {
      comprobante: {
        findUnique: jest.fn().mockResolvedValue({ id: 2, empresaId: 36, saldo: 1540.87, mtoImpVenta: 1540.87, estadoPago: 'PENDIENTE_PAGO', fechaEmision: new Date('2026-10-14T15:00:00-05:00') }),
        update: jest.fn(async ({ data }: any) => ({ id: 2, mtoImpVenta: 1540.87, ...data })),
      },
      cuentaBancaria: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
      pago: { create: jest.fn(async ({ data }: any) => ({ id: 1, ...data })), findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
      pagoCompra: { findFirst: jest.fn().mockResolvedValue(null) },
      pedidoTienda: { findMany: jest.fn().mockResolvedValue([]) },
    };
    return service;
  };
  const pagar = (s: any, fecha?: string) => s.registrarPago(2, { monto: 1540.87, medioPago: 'YAPE', fecha }, 1, 36);

  it('guarda el día elegido (y salda la factura)', async () => {
    const s = armar();
    const r = await pagar(s, '2026-10-20');
    const datos = s.prisma.pago.create.mock.calls[0][0].data;
    expect(diaLima(datos.fecha)).toBe('2026-10-20');
    expect(r.comprobanteActualizado.estadoPago).toBe('COMPLETADO');
  });

  it('sin fecha queda con la de ahora, como antes', async () => {
    const s = armar();
    await pagar(s);
    const datos = s.prisma.pago.create.mock.calls[0][0].data;
    expect(diaLima(datos.fecha)).toBe(diaLima(new Date()));
  });

  it('no acepta una fecha antes de la emisión ni futura', async () => {
    await expect(pagar(armar(), '2026-10-13')).rejects.toThrow('anterior a la emisión del comprobante (2026-10-14)');
    await expect(pagar(armar(), '2099-01-01')).rejects.toThrow('posterior a hoy');
    expect(armar().prisma.pago.create).not.toHaveBeenCalled();
  });
});
