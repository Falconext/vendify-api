import { NOTA_CONVERTIDA } from '../comprobante/convertidos';

/**
 * "Comisión desde el pedido N° del día": los primeros pedidos de cada vendedor
 * en el día no pagan comisión (pedido de un cliente, 20-11: "a partir del
 * pedido 11"; en temporada baja lo baja a 6).
 *
 * El número se fija al registrar la comisión, contando las ventas vigentes del
 * vendedor ese día (en hora de Perú) hasta esta. Las anulaciones posteriores
 * no reacomodan las comisiones ya registradas.
 */

/** Fecha AAAA-MM-DD de la venta en hora de Perú. */
export const fechaEnPeru = (fecha: Date): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(fecha);

/** ¿Este pedido paga comisión? `desde` vacío o ≤ 1 = todos pagan. */
export const pagaComision = (
  numeroPedido: number,
  desde: number | null | undefined,
): boolean => !desde || desde <= 1 || numeroPedido >= desde;

/** Ventas del vendedor ese día que cuentan como pedido, hasta `comprobanteId`. */
export const wherePedidosDelDia = (params: {
  empresaId: number;
  vendedorId: number;
  comprobanteId: number;
  fecha: Date;
}) => {
  const dia = fechaEnPeru(params.fecha);
  return {
    empresaId: params.empresaId,
    id: { lte: params.comprobanteId },
    fechaEmision: {
      gte: new Date(`${dia}T00:00:00.000-05:00`),
      lte: new Date(`${dia}T23:59:59.999-05:00`),
    },
    estadoEnvioSunat: { not: 'ANULADO' as const },
    // Notas de crédito/débito, cotizaciones y órdenes de trabajo no son pedidos.
    tipoDoc: { notIn: ['07', '08', 'COT', 'OT'] },
    // La nota que ya se convirtió cuenta por su boleta/factura, no dos veces.
    NOT: NOTA_CONVERTIDA,
    OR: [
      { vendedorCampoId: params.vendedorId },
      { vendedorCampoId: null, usuarioId: params.vendedorId },
    ],
  };
};
