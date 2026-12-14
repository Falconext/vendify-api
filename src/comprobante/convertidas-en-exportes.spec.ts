import * as XLSX from 'xlsx';

// archiver@8 es ESM puro y jest no lo transforma; este spec no genera ZIPs.
jest.mock('archiver', () => jest.fn());

import { ComprobanteService } from './comprobante.service';
import { cuantoSumanLasConvertidas, esNotaConvertida } from './convertidas-en-exportes';
import { esFormalDeNotaCobrada } from '../caja/cobrado-en-la-nota';

/**
 * Fixture: NV convertida en boleta, NV facturada junto con otra, NV sin
 * convertir, boleta directa y NV convertida en parte. Lo vendido: 760.
 */
const fila = (id: number, tipoDoc: string, total: number, extra: Record<string, any> = {}) => ({
  id,
  fechaEmision: new Date('2026-11-20T15:00:00Z'),
  tipoDoc,
  serie: tipoDoc === 'NV' ? 'NV01' : tipoDoc === '01' ? 'F0A1' : 'B0A1',
  correlativo: id,
  medioPago: 'EFECTIVO',
  estadoPago: 'COMPLETADO',
  estadoEnvioSunat: tipoDoc === 'NV' ? 'NO_APLICA' : 'EMITIDO',
  mtoImpVenta: total,
  saldo: 0,
  vendedorCampoNombre: null,
  cliente: { nombre: 'CLIENTE', nroDoc: '71820888' },
  usuario: { nombre: 'Caja' },
  pagos: [],
  envioDespacho: null,
  detalles: [{ descripcion: 'Producto', cantidad: 1, mtoPrecioUnitario: total, mtoValorVenta: total / 1.18, igv: total - total / 1.18 }],
  comprobantesDerivados: [],
  consolidadoEn: null,
  ...extra,
});
const formal = (id: number, tipoDoc = '03') => ({ id, tipoDoc, serie: tipoDoc === '01' ? 'F0A1' : 'B0A1', correlativo: id });

const filas = [
  fila(1, 'NV', 100, { comprobantesDerivados: [formal(11)] }), // NV → boleta
  fila(11, '03', 100),
  fila(2, 'NV', 50, { comprobantesDerivados: [formal(12, '01')] }), // facturadas juntas
  fila(3, 'NV', 70, { consolidadoEn: { formal: formal(12, '01') } }),
  fila(12, '01', 120),
  fila(4, 'NV', 40), // sin convertir
  fila(13, '03', 200), // boleta directa
  fila(5, 'NV', 300, { comprobantesDerivados: [formal(14)] }), // en parte: queda 200
  fila(14, '03', 100),
];

/** Prisma de mentira: la consulta de notas en parte devuelve NV5 con su saldo. */
const prismaCon = (rows: any[]) => {
  const findMany = jest.fn(async (args: any) => {
    if (args?.where?.AND) {
      const ids: number[] = args.where.AND[0]?.id?.in ?? [];
      return ids.includes(5)
        ? [{ ...rows.find((r) => r.id === 5), detalles: [{ productoId: 1, descripcion: 'Producto', cantidad: 3, mtoValorVenta: 254.24, igv: 45.76 }] }]
        : [];
    }
    if (args?.where?.comprobanteOrigenId) {
      return [{ comprobanteOrigenId: 5, mtoImpVenta: 100, detalles: [{ productoId: 1, descripcion: 'Producto', cantidad: 1 }] }];
    }
    return rows;
  });
  return {
    comprobante: { findMany },
    leadPedidoBorrador: { findMany: jest.fn().mockResolvedValue([]) },
    empresa: { findUnique: jest.fn().mockResolvedValue({ razonSocial: 'EMPRESA SA', nombreComercial: null, ruc: '20123456789' }) },
  };
};

describe('notas convertidas en los exportes', () => {
  it('reconoce las notas convertidas por las dos vías, y solo las notas', () => {
    expect(filas.filter(esNotaConvertida).map((f) => f.id)).toEqual([1, 2, 3, 5]);
  });

  it('la convertida entera no suma; la convertida en parte suma lo que falta', async () => {
    const suma = await cuantoSumanLasConvertidas(prismaCon(filas), filas);
    expect(Object.fromEntries(suma)).toEqual({ 1: 0, 2: 0, 3: 0, 5: 200 });
  });

  it('el TOTAL del resumen es lo vendido (760), no la suma de todo (1,080)', async () => {
    const service = Object.create(ComprobanteService.prototype) as any;
    service.prisma = prismaCon(filas);
    service.construirWhereComprobantesMasivo = jest.fn().mockResolvedValue({});
    const res = await service.exportarResumenComprobantes({
      empresaId: 1,
      tipoComprobante: 'TODOS',
      fechaInicio: '2026-11-20',
      fechaFin: '2026-11-20',
      formato: 'excel',
      columnas: 'estadoPago',
    });
    const wb = XLSX.read(res.buffer, { type: 'buffer' });
    const aoa: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
    const headers = aoa[2];
    const iTotal = headers.indexOf('Total S/');
    const iEstado = headers.indexOf('Estado Pago');
    expect(aoa[aoa.length - 1][iTotal]).toBeCloseTo(760, 2);
    // Se siguen listando, con el formal en que terminaron.
    const estados = aoa.slice(3, 12).map((r) => r[iEstado]);
    expect(estados[0]).toBe('Convertida en B0A1-00000011');
    expect(estados[3]).toBe('Convertida en F0A1-00000012');
    expect(estados[5]).toBe('Pagado');
  });
});

describe('formal de una nota ya cobrada', () => {
  const conNota = (nota: any, extras: any[] = []) => ({ comprobanteOrigen: nota, origenesExtra: extras.map((origen) => ({ origen })) });

  it('la nota con pagos, o COMPLETADO sin filas de pago, ya trajo la plata', () => {
    expect(esFormalDeNotaCobrada(conNota({ estadoPago: 'COMPLETADO', _count: { pagos: 1 } }))).toBe(true);
    expect(esFormalDeNotaCobrada(conNota({ estadoPago: 'COMPLETADO', _count: { pagos: 0 } }))).toBe(true);
    expect(esFormalDeNotaCobrada(conNota({ estadoPago: 'PAGO_PARCIAL', _count: { pagos: 1 } }))).toBe(true);
  });

  it('cuenta también la nota que se facturó junto con otra', () => {
    expect(
      esFormalDeNotaCobrada(conNota({ estadoPago: 'PENDIENTE_PAGO', _count: { pagos: 0 } }, [{ estadoPago: 'COMPLETADO', _count: { pagos: 1 } }])),
    ).toBe(true);
  });

  it('una boleta directa, o de una nota sin cobrar, sí es plata nueva', () => {
    expect(esFormalDeNotaCobrada(conNota(null))).toBe(false);
    expect(esFormalDeNotaCobrada(conNota({ estadoPago: 'PENDIENTE_PAGO', _count: { pagos: 0 } }))).toBe(false);
  });
});
