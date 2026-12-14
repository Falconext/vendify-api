import { BadRequestException } from '@nestjs/common';
import {
  esOperacionReal,
  exigirOperacionLibre,
  normalizarOperacion,
  operacionesDelDetalle,
} from './nro-operacion-unico';

describe('N° de operación único', () => {
  it('normaliza espacios, guiones, mayúsculas y ceros a la izquierda', () => {
    expect(normalizarOperacion(' 00123-456 ')).toBe('123456');
    expect(normalizarOperacion('op 12a')).toBe('OP12A');
    expect(normalizarOperacion('0000')).toBe('0');
  });

  it('la referencia automática del documento no es un N° de operación', () => {
    for (const auto of ['NV01-169', 'NV-NV01-169', 'OT-OT01-5', 'B001-12', 'NV-ENVIO-123', '', null, '12'])
      expect(esOperacionReal(auto)).toBe(false);
    for (const real of ['12345678', '0012 3456', 'OP-99887', 'ABC123'])
      expect(esOperacionReal(real)).toBe(true);
  });

  it('saca los números del detalle de pago en sus tres formas', () => {
    expect(operacionesDelDetalle({ splitPayments: [{ referencia: '11112222' }, { referencia: '' }, { referencia: 'NV01-3' }] })).toEqual(['11112222']);
    expect(operacionesDelDetalle({ pagos: [{ referencia: '33334444' }] })).toEqual(['33334444']);
    expect(operacionesDelDetalle(JSON.stringify({ referencia: '55556666' }))).toEqual(['55556666']);
    expect(operacionesDelDetalle(null)).toEqual([]);
  });

  const prismaCon = (opts: { activo: boolean; pagos?: any[]; cadena?: any[] }) => {
    const pagoFindMany = jest.fn(async (_args: any) => opts.pagos ?? []);
    return {
      pagoFindMany,
      empresa: { findUnique: jest.fn(async () => ({ nroOperacionUnico: opts.activo })) },
      comprobante: { findMany: jest.fn(async () => opts.cadena ?? []) },
      pago: { findMany: pagoFindMany },
    };
  };
  const pagoPrevio = (referencia: string) => ({
    referencia,
    monto: 50,
    fecha: new Date('2026-11-27T15:00:00Z'),
    comprobante: { serie: 'NV01', correlativo: 12, cliente: { nombre: 'FERRETERÍA LUZ' } },
  });

  it('con la opción apagada no revisa nada', async () => {
    const prisma = prismaCon({ activo: false, pagos: [pagoPrevio('12345678')] });
    await expect(exigirOperacionLibre(prisma, { empresaId: 1, referencias: ['12345678'] })).resolves.toBeUndefined();
    expect(prisma.pagoFindMany).not.toHaveBeenCalled();
  });

  it('sin número real ni siquiera consulta la empresa', async () => {
    const prisma = prismaCon({ activo: true });
    await exigirOperacionLibre(prisma, { empresaId: 1, referencias: ['NV01-169', '', undefined] });
    expect(prisma.empresa.findUnique).not.toHaveBeenCalled();
  });

  it('rechaza el número ya usado en otra venta y dice dónde', async () => {
    const prisma = prismaCon({ activo: true, pagos: [pagoPrevio('0012345678')] });
    await expect(exigirOperacionLibre(prisma, { empresaId: 1, referencias: ['12345678'] })).rejects.toThrow(
      /12345678 ya se registró en NV01-12 \(FERRETERÍA LUZ\): S\/ 50\.00 el 27\/11\/2026/,
    );
    await expect(exigirOperacionLibre(prisma, { empresaId: 1, referencias: ['12345678'] })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('un número que solo contiene al buscado no es el mismo', async () => {
    const prisma = prismaCon({ activo: true, pagos: [pagoPrevio('912345678')] });
    await expect(exigirOperacionLibre(prisma, { empresaId: 1, referencias: ['12345678'] })).resolves.toBeUndefined();
  });

  it('deja fuera el propio comprobante y su cadena (pedido ↔ nota ↔ boleta)', async () => {
    const prisma = prismaCon({
      activo: true,
      cadena: [{ id: 20, comprobanteOrigenId: 10 }, { id: 30, comprobanteOrigenId: 20 }],
    });
    await exigirOperacionLibre(prisma, { empresaId: 1, referencias: ['12345678'], comprobanteIds: [20] });
    const where = prisma.pagoFindMany.mock.calls[0][0].where;
    expect([...where.comprobanteId.notIn].sort()).toEqual([10, 20, 30]);
    expect(where.comprobante).toEqual({ empresaId: 1, estadoEnvioSunat: { not: 'ANULADO' } });
  });
});
