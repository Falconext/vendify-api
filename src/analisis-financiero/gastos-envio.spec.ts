/**
 * Gastos de envío en Finanzas: lo pagado a motorizados y en fletes, aparte de
 * los gastos operativos (no entra a la utilidad: se vería dos veces si el
 * negocio ya anota sus envíos como gasto "Envíos").
 */
import {
  gastosEnvioDelPeriodo,
  nombreDeCourier,
  resumirGastosEnvio,
} from './gastos-envio';

const periodo = { fechaInicio: '2026-12-01', fechaFin: '2026-12-31' };

describe('Gastos de envío (Finanzas)', () => {
  it('separa motorizados (reparto propio) de fletes y ordena de mayor a menor', () => {
    const r = resumirGastosEnvio(
      [
        {
          transportista: 'PROPIOS',
          costoCourier: 8,
          repartidor: { nombre: 'Luis' },
        },
        {
          transportista: 'PROPIOS',
          costoCourier: 10,
          repartidor: { nombre: 'Luis' },
        },
        {
          transportista: 'PROPIOS',
          costoCourier: 25,
          repartidor: { nombre: 'GERNI' },
          repartidorPersona: 'Pedro',
        },
        { transportista: 'SHALOM_PRO', costoCourier: 21 },
        { transportista: 'SHALOM_COD', costoCourier: 9.5 },
        { transportista: 'OLVA', costoCourier: 40 },
        {
          transportista: 'OTRA_AGENCIA',
          agenciaTransporte: 'Cavassa Cargo',
          costoCourier: 30,
        },
        {
          transportista: 'PROPIOS',
          costoCourier: null,
          repartidor: { nombre: 'Luis' },
        },
        { transportista: 'OLVA', costoCourier: 0 },
      ],
      periodo,
    );
    expect(r.motorizados.monto).toBe(43);
    expect(r.motorizados.envios).toBe(3);
    expect(r.motorizados.porRepartidor.map((g) => g.monto)).toEqual([25, 18]);
    expect(r.motorizados.porRepartidor[1]).toEqual({
      nombre: 'Luis',
      envios: 2,
      monto: 18,
    });
    expect(r.fletes.monto).toBe(100.5);
    expect(r.fletes.porCourier.map((g) => g.nombre)).toEqual([
      'Olva',
      'Shalom',
      'Cavassa Cargo',
    ]);
    expect(r.fletes.porCourier.find((g) => g.nombre === 'Shalom')).toEqual({
      nombre: 'Shalom',
      envios: 2,
      monto: 30.5,
    });
    expect(r.total).toBe(143.5);
    expect(r.enviosSinPago).toBe(2);
  });

  it('sin envíos: todo en cero', () => {
    const r = resumirGastosEnvio([], periodo);
    expect(r).toMatchObject({
      total: 0,
      enviosSinPago: 0,
      motorizados: { monto: 0, envios: 0 },
      fletes: { monto: 0 },
    });
  });

  it('nombres de courier', () => {
    expect(nombreDeCourier('SHALOM_PRO')).toBe('Shalom');
    expect(nombreDeCourier('OLVA')).toBe('Olva');
    expect(nombreDeCourier(null)).toBe('Otros envíos');
  });

  it('consulta: empresa, sin anuladas, día programado o de creación; con sede deja fuera las órdenes sin venta', async () => {
    const prisma = {
      envioDespacho: {
        findMany: jest.fn().mockResolvedValue([
          { transportista: 'NO_APLICA', costoCourier: null },
          {
            transportista: 'PROPIOS',
            costoCourier: 7,
            repartidor: { nombre: 'Ana' },
          },
        ]),
      },
    };
    const r = await gastosEnvioDelPeriodo(prisma, 121, periodo, null);
    const where = prisma.envioDespacho.findMany.mock.calls[0][0].where;
    const json = JSON.stringify(where);
    expect(json).toContain('"empresaId":121');
    expect(json).toContain('"estadoEnvioSunat":{"not":"ANULADO"}');
    expect(json).toContain('"comprobanteId":null');
    expect(where.AND[2].OR[0].fechaEstimada.gte.toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    );
    expect(where.AND[2].OR[1].creadoEn.gte.toISOString()).toBe(
      '2026-12-01T05:00:00.000Z',
    );
    // El retiro en tienda sin pago no cuenta como "envío sin pago".
    expect(r.enviosSinPago).toBe(0);
    expect(r.motorizados.monto).toBe(7);

    await gastosEnvioDelPeriodo(prisma, 121, periodo, 4);
    const conSede = JSON.stringify(
      prisma.envioDespacho.findMany.mock.calls[1][0].where,
    );
    expect(conSede).toContain('"sedeId":4');
    expect(conSede).not.toContain('"comprobanteId":null');
  });
});

describe('Gastos de envío en la utilidad (P&L)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { AnalisisFinancieroService } = require('./analisis-financiero.service');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { diaDelEnvio, enviosComoGastosPnl, CATEGORIA_ENVIOS_DESPACHO } = require('./gastos-envio');
  const service = new AnalisisFinancieroService({} as any);

  it('el día del envío: el programado (fechas viejas a medianoche UTC incluidas) o el de creación en Lima', () => {
    expect(diaDelEnvio({ fechaEstimada: new Date('2026-12-05T12:00:00.000Z') })).toBe('2026-12-05');
    expect(diaDelEnvio({ fechaEstimada: new Date('2026-12-05T00:00:00.000Z') })).toBe('2026-12-05');
    expect(diaDelEnvio({ creadoEn: new Date('2026-12-06T03:00:00.000Z') })).toBe('2026-12-05');
  });

  it('solo los envíos con pago anotado entran, uno por envío, a mediodía de Lima', () => {
    const g = enviosComoGastosPnl([
      { transportista: 'PROPIOS', costoCourier: 12, fechaEstimada: new Date('2026-12-05T00:00:00.000Z') },
      { transportista: 'OLVA', costoCourier: null, creadoEn: new Date('2026-12-05T15:00:00.000Z') },
      { transportista: 'SHALOM_PRO', costoCourier: 0, creadoEn: new Date('2026-12-05T15:00:00.000Z') },
    ]);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ categoria: CATEGORIA_ENVIOS_DESPACHO, moneda: 'PEN', recurrenteDiario: false });
    expect(g[0].fecha.toISOString()).toBe('2026-12-05T17:00:00.000Z');
  });

  it('restan de la utilidad como su propia línea y caen en su día', () => {
    const periodo = (service as any).periodoMes(12, 2026);
    const gastos = [
      ...enviosComoGastosPnl([
        { transportista: 'PROPIOS', costoCourier: 12, fechaEstimada: new Date('2026-12-05T12:00:00.000Z') },
        { transportista: 'SHALOM_PRO', costoCourier: 30.5, creadoEn: new Date('2026-12-07T15:00:00.000Z') },
      ]),
      { categoria: 'SUELDOS', etiqueta: null, monto: { toNumber: () => 900 }, fecha: new Date('2026-12-02T17:00:00.000Z'), recurrenteDiario: false },
    ];
    const sin = (service as any).calcularPnl([], gastos.slice(2), periodo, 0, 'ELECTRONICOS');
    const con = (service as any).calcularPnl([], gastos, periodo, 0, 'ELECTRONICOS');
    expect(sin.gananciaNeta - con.gananciaNeta).toBeCloseTo(42.5, 2);
    expect(con.gastosPorCategoria).toEqual(expect.arrayContaining([
      { categoria: CATEGORIA_ENVIOS_DESPACHO, etiqueta: null, monto: 42.5 },
    ]));
    const dia7 = con.resumenDiario.find((d: any) => d.fecha === '2026-12-07');
    expect(dia7.gastosOperativos).toBe(30.5);
  });
});
