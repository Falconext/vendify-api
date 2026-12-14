/**
 * ¿Qué es una "línea de preventa abierta"?
 *
 * Una línea marcada `esPreventa` de un pedido que sigue esperando: nota de
 * pedido (NP) que no está anulada, que no se convirtió en venta y cuyo stock no
 * salió todavía. Es la misma noción de "pedido abierto" del comprometido del
 * inventario (`ProductoService.cargarComprometidoEnPedidos`), con una
 * diferencia a propósito: un pedido cuya venta fue ANULADA vuelve a estar
 * abierto. `NOTA_SIN_CONVERTIR` lo dejaría afuera para siempre, y con él la
 * mercadería que se le había apartado.
 *
 * Solo las líneas abiertas entran en la cola de asignación y solo lo asignado a
 * ellas se descuenta de lo disponible para vender.
 */

const ANULADO = 'ANULADO';

/** Filtro de Prisma sobre `Comprobante`: el pedido sigue abierto. */
export const PEDIDO_PREVENTA_ABIERTO = {
  tipoDoc: 'NP',
  estadoEnvioSunat: { not: ANULADO as any },
  // Convertido = tiene una venta VIVA. La anulada no cuenta.
  comprobantesDerivados: { none: { estadoEnvioSunat: { not: ANULADO as any } } },
  // Facturado junto con otras notas: igual, solo si ese formal sigue vivo.
  NOT: [
    { consolidadoEn: { is: { formal: { estadoEnvioSunat: { not: ANULADO as any } } } } },
  ],
  // Con salida de kardex (casilla "descontar ahora" o guía de remisión) la
  // mercadería ya salió: no hay nada que apartarle.
  movimientosKardex: { none: { tipoMovimiento: 'SALIDA' as any } },
};

/** Filtro de Prisma sobre `DetalleComprobante`: línea de preventa abierta. */
export const lineaPreventaAbierta = (empresaId: number) => ({
  esPreventa: true,
  comprobante: { empresaId, ...PEDIDO_PREVENTA_ABIERTO },
});

export interface PedidoParaAbierto {
  tipoDoc?: string | null;
  estadoEnvioSunat?: string | null;
  /** Ventas que salieron del pedido (NV, boleta, factura). */
  comprobantesDerivados?: { estadoEnvioSunat?: string | null }[] | null;
  /** Formal en el que se facturó junto con otras notas. */
  consolidadoEn?: { formal?: { estadoEnvioSunat?: string | null } | null } | null;
  /** Salidas de kardex a nombre del pedido. */
  salidasKardex?: number | null;
}

/**
 * El mismo criterio de `PEDIDO_PREVENTA_ABIERTO`, sobre un pedido ya cargado.
 * Existe para poder probar la regla y para los listados que ya tienen el
 * pedido en memoria.
 */
export const esPedidoPreventaAbierto = (pedido: PedidoParaAbierto | null | undefined): boolean => {
  if (!pedido) return false;
  if (String(pedido.tipoDoc ?? '').toUpperCase() !== 'NP') return false;
  if (pedido.estadoEnvioSunat === ANULADO) return false;
  const ventaViva = (pedido.comprobantesDerivados ?? []).some(
    (d) => d?.estadoEnvioSunat !== ANULADO,
  );
  if (ventaViva) return false;
  const formal = pedido.consolidadoEn?.formal;
  if (formal && formal.estadoEnvioSunat !== ANULADO) return false;
  return !(Number(pedido.salidasKardex ?? 0) > 0);
};
