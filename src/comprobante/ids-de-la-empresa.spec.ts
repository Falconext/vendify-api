/**
 * Los ids que llegan en el cuerpo (cuenta bancaria del cobro, vendedor de
 * campo, lista de precios) se guardaban tal cual: con el id de otra empresa el
 * cobro quedaba en su cuenta o la venta a nombre de su usuario.
 */
jest.mock('archiver', () => () => ({
  append: () => undefined,
  finalize: () => undefined,
  pipe: () => undefined,
}));

import { BadRequestException } from '@nestjs/common';
import { ComprobanteService } from './comprobante.service';

const EMPRESA = 5;
const CUENTA_PROPIA = 10;
const CUENTA_AJENA = 99;

function armar() {
  const svc: any = Object.create(ComprobanteService.prototype);
  svc.logger = { warn: jest.fn(), error: jest.fn(), log: jest.fn() };
  const nota = {
    id: 1, empresaId: EMPRESA, tipoDoc: 'NV', serie: 'NV01', correlativo: 1, clienteId: 3,
    tipoMoneda: 'PEN', saldo: 50, fechaEmision: new Date('2026-12-01'), estadoEnvioSunat: 'NO_APLICA',
  };
  svc.prisma = {
    comprobante: {
      findUnique: jest.fn(async () => nota),
      findMany: jest.fn(async () => [nota]),
      update: jest.fn(async () => nota),
    },
    pago: { create: jest.fn(async () => ({ id: 1 })), findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null) },
    cuentaBancaria: {
      count: jest.fn(async ({ where }: any) =>
        where.empresaId === EMPRESA && where.id.in.includes(CUENTA_PROPIA) ? 1 : 0,
      ),
    },
    usuario: {
      count: jest.fn(async ({ where }: any) => (where.empresaId === EMPRESA && where.id.in.includes(230) ? 1 : 0)),
    },
    listaPrecio: {
      // 40 es de la empresa, 41 de otra, 42 ya fue eliminada.
      count: jest.fn(async ({ where }: any) => {
        if (where.empresaId != null) return where.empresaId === EMPRESA && where.id.in.includes(40) ? 1 : 0;
        return [40, 41].includes(where.id) ? 1 : 0;
      }),
    },
  };
  return svc;
}

describe('cuenta bancaria del cobro', () => {
  it('completar pago: la cuenta de otra empresa se rechaza antes de registrar el pago', async () => {
    const svc = armar();
    await expect(
      svc.completarPagoOT(1, { montoPagado: 50, medioPago: 'TRANSFERENCIA', cuentaBancariaId: CUENTA_AJENA }, 2, EMPRESA),
    ).rejects.toThrow(new BadRequestException('La cuenta bancaria destino no pertenece a la empresa'));
    expect(svc.prisma.pago.create).not.toHaveBeenCalled();
  });

  it('completar pago: con cuenta propia pasa la revisión y registra el pago', async () => {
    const svc = armar();
    // Lo que sigue al pago (caja, estados) no es de esta prueba.
    await svc
      .completarPagoOT(1, { montoPagado: 50, medioPago: 'TRANSFERENCIA', cuentaBancariaId: CUENTA_PROPIA }, 2, EMPRESA)
      .catch(() => undefined);
    expect(svc.prisma.cuentaBancaria.count).toHaveBeenCalledWith({
      where: { id: { in: [CUENTA_PROPIA] }, empresaId: EMPRESA },
    });
    expect(svc.prisma.pago.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ cuentaBancariaId: CUENTA_PROPIA }) }),
    );
  });

  it('cobrar varias: se rechaza antes del primer pago', async () => {
    const svc = armar();
    svc.completarPagoOT = jest.fn();
    await expect(
      svc.cobrarVarias(EMPRESA, 2, { ids: [1], monto: 50, medioPago: 'TRANSFERENCIA', cuentaBancariaId: CUENTA_AJENA }),
    ).rejects.toThrow('La cuenta bancaria destino no pertenece a la empresa');
    expect(svc.completarPagoOT).not.toHaveBeenCalled();
  });

  it('cobrar varias: sin cuenta o con cuenta propia sigue', async () => {
    for (const cuentaBancariaId of [undefined, null, CUENTA_PROPIA]) {
      const svc = armar();
      svc.completarPagoOT = jest.fn(async () => ({}));
      await svc.cobrarVarias(EMPRESA, 2, { ids: [1], monto: 50, cuentaBancariaId });
      expect(svc.completarPagoOT).toHaveBeenCalledTimes(1);
    }
  });
});

describe('vendedor de campo y lista de precios de la venta', () => {
  it('sin ninguno de los dos no consulta', async () => {
    const svc = armar();
    await svc.exigirVendedorYListaDeLaEmpresa(EMPRESA, {});
    expect(svc.prisma.usuario.count).not.toHaveBeenCalled();
    expect(svc.prisma.listaPrecio.count).not.toHaveBeenCalled();
  });

  it('vendedor y lista propios pasan', async () => {
    const svc = armar();
    await expect(
      svc.exigirVendedorYListaDeLaEmpresa(EMPRESA, { vendedorCampoId: 230, listaPrecioId: 40 }),
    ).resolves.toBeUndefined();
  });

  it('el vendedor de otra empresa se rechaza', async () => {
    const svc = armar();
    await expect(
      svc.exigirVendedorYListaDeLaEmpresa(EMPRESA, { vendedorCampoId: 999 }),
    ).rejects.toThrow('El vendedor seleccionado no pertenece a esta empresa');
  });

  it('la lista de otra empresa se rechaza', async () => {
    const svc = armar();
    await expect(
      svc.exigirVendedorYListaDeLaEmpresa(EMPRESA, { listaPrecioId: 41 }),
    ).rejects.toThrow('La lista de precios no pertenece a esta empresa');
  });

  it('una lista ya eliminada no bloquea (la nota que se convierte la sigue nombrando)', async () => {
    const svc = armar();
    await expect(
      svc.exigirVendedorYListaDeLaEmpresa(EMPRESA, { listaPrecioId: 42 }),
    ).resolves.toBeUndefined();
  });
});
