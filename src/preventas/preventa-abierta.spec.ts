import {
  PEDIDO_PREVENTA_ABIERTO,
  esPedidoPreventaAbierto,
  lineaPreventaAbierta,
} from './preventa-abierta';

/**
 * "Línea de preventa abierta": la de un pedido que sigue esperando. Solo ellas
 * entran en la cola y solo lo asignado a ellas se resta de lo vendible.
 */
describe('preventa: pedido abierto', () => {
  const pedido = (extra: Record<string, unknown> = {}) => ({
    tipoDoc: 'NP',
    estadoEnvioSunat: 'NO_APLICA',
    comprobantesDerivados: [],
    consolidadoEn: null,
    salidasKardex: 0,
    ...extra,
  });

  it('una nota de pedido sin convertir ni despachar está abierta', () => {
    expect(esPedidoPreventaAbierto(pedido())).toBe(true);
  });

  it('solo la nota de pedido: una nota de venta o cotización no', () => {
    expect(esPedidoPreventaAbierto(pedido({ tipoDoc: 'NV' }))).toBe(false);
    expect(esPedidoPreventaAbierto(pedido({ tipoDoc: 'COT' }))).toBe(false);
  });

  it('anulada: cerrada', () => {
    expect(esPedidoPreventaAbierto(pedido({ estadoEnvioSunat: 'ANULADO' }))).toBe(false);
  });

  it('convertida a venta: cerrada', () => {
    expect(
      esPedidoPreventaAbierto(pedido({ comprobantesDerivados: [{ estadoEnvioSunat: 'NO_APLICA' }] })),
    ).toBe(false);
    expect(
      esPedidoPreventaAbierto(pedido({ comprobantesDerivados: [{ estadoEnvioSunat: 'EMITIDO' }] })),
    ).toBe(false);
  });

  it('si la venta fue ANULADA, el pedido vuelve a estar abierto', () => {
    expect(
      esPedidoPreventaAbierto(pedido({ comprobantesDerivados: [{ estadoEnvioSunat: 'ANULADO' }] })),
    ).toBe(true);
  });

  it('una venta anulada y otra viva: sigue cerrada', () => {
    expect(
      esPedidoPreventaAbierto(
        pedido({
          comprobantesDerivados: [{ estadoEnvioSunat: 'ANULADO' }, { estadoEnvioSunat: 'NO_APLICA' }],
        }),
      ),
    ).toBe(false);
  });

  it('facturada junto con otras notas: cerrada, salvo que ese formal esté anulado', () => {
    expect(
      esPedidoPreventaAbierto(pedido({ consolidadoEn: { formal: { estadoEnvioSunat: 'EMITIDO' } } })),
    ).toBe(false);
    expect(
      esPedidoPreventaAbierto(pedido({ consolidadoEn: { formal: { estadoEnvioSunat: 'ANULADO' } } })),
    ).toBe(true);
  });

  it('con salida de kardex (descontó al emitir o salió con guía): cerrada', () => {
    expect(esPedidoPreventaAbierto(pedido({ salidasKardex: 1 }))).toBe(false);
  });

  it('nulo no es un pedido abierto', () => {
    expect(esPedidoPreventaAbierto(null)).toBe(false);
    expect(esPedidoPreventaAbierto(undefined)).toBe(false);
  });

  describe('filtro de Prisma (la misma regla, en la base)', () => {
    it('la venta anulada no cierra el pedido', () => {
      expect(PEDIDO_PREVENTA_ABIERTO.tipoDoc).toBe('NP');
      expect(PEDIDO_PREVENTA_ABIERTO.estadoEnvioSunat).toEqual({ not: 'ANULADO' });
      expect(PEDIDO_PREVENTA_ABIERTO.comprobantesDerivados).toEqual({
        none: { estadoEnvioSunat: { not: 'ANULADO' } },
      });
      expect(PEDIDO_PREVENTA_ABIERTO.NOT).toEqual([
        { consolidadoEn: { is: { formal: { estadoEnvioSunat: { not: 'ANULADO' } } } } },
      ]);
      expect(PEDIDO_PREVENTA_ABIERTO.movimientosKardex).toEqual({
        none: { tipoMovimiento: 'SALIDA' },
      });
    });

    it('la línea: marcada como preventa y de un pedido abierto de ESA empresa', () => {
      const where = lineaPreventaAbierta(7);
      expect(where.esPreventa).toBe(true);
      expect(where.comprobante.empresaId).toBe(7);
      expect(where.comprobante.tipoDoc).toBe('NP');
    });
  });
});
