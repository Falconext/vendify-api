/**
 * Cómo tiene que pagar el comprador de la tienda web (Helou Shop, 26-11:
 * "por web quiero que compren pagando el total o un adelanto").
 *
 * - `aceptaEfectivo` apagado: no hay pago contra entrega. Antes solo se
 *   escondía la opción en el checkout y el servidor aceptaba EFECTIVO igual.
 * - `tiendaExigePago`: sin pago no hay pedido. Tarjeta y Mercado Pago ya cobran
 *   en línea. Con Yape, Plin o transferencia el comprador sube la captura y el
 *   número de operación, y el pedido entra con el pago por verificar.
 * - `tiendaAdelantoMinimoPct` (1-99): puede pagar solo ese porcentaje y el
 *   resto queda como saldo. Vacío = tiene que pagar el total.
 *
 * Sin Prisma, para probarlo entero.
 */

export const MEDIOS_CON_VOUCHER = ['YAPE', 'PLIN', 'TRANSFERENCIA'] as const;

export interface ReglasPagoTienda {
  aceptaEfectivo?: boolean | null;
  tiendaExigePago?: boolean | null;
  tiendaAdelantoMinimoPct?: number | null;
}

export interface PagoDelComprador {
  medioPago: string;
  adelanto?: number | null;
  voucherKey?: string | null;
  nroOperacion?: string | null;
}

const redondear2 = (n: number) => Math.round(n * 100) / 100;

/** Porcentaje de adelanto válido (1-99) o null = paga el total. */
export function porcentajeAdelanto(valor: unknown): number | null {
  const n = Math.round(Number(valor));
  return Number.isFinite(n) && n >= 1 && n <= 99 ? n : null;
}

/** Lo mínimo que tiene que pagar el comprador ahora. */
export function minimoAPagar(aCobrar: number, reglas: ReglasPagoTienda): number {
  const pct = porcentajeAdelanto(reglas.tiendaAdelantoMinimoPct);
  if (pct == null) return redondear2(aCobrar);
  // Hacia arriba al céntimo: con 30 % de S/ 99.99 no puede quedar en S/ 29.99.
  return Math.min(redondear2(Math.ceil(aCobrar * pct) / 100), redondear2(aCobrar));
}

export class PagoTiendaInvalido extends Error {}

/**
 * Valida el pago del pedido y devuelve cuánto queda pagado (el adelanto) y si
 * lleva voucher. Lanza PagoTiendaInvalido con el mensaje para el comprador.
 * Tarjeta y crédito los resuelve el servicio como siempre.
 */
export function validarPagoTienda(
  reglas: ReglasPagoTienda,
  pago: PagoDelComprador,
  aCobrar: number,
): { adelanto: number; conVoucher: boolean } {
  const medio = String(pago.medioPago || '').toUpperCase();
  const pedido = Math.max(Number(pago.adelanto ?? 0), 0);
  const libre = { adelanto: Math.min(pedido, aCobrar), conVoucher: false };
  if (aCobrar <= 0) return { adelanto: 0, conVoucher: false };

  if (medio === 'EFECTIVO') {
    if (reglas.aceptaEfectivo === false || reglas.tiendaExigePago) {
      throw new PagoTiendaInvalido('Esta tienda no acepta pago contra entrega. Elige otro medio de pago.');
    }
    return libre;
  }
  if (!reglas.tiendaExigePago || !(MEDIOS_CON_VOUCHER as readonly string[]).includes(medio)) {
    return libre;
  }

  if (!String(pago.voucherKey ?? '').trim()) {
    throw new PagoTiendaInvalido('Sube la captura de tu pago para hacer el pedido.');
  }
  const operacion = String(pago.nroOperacion ?? '').replace(/\s+/g, '');
  if (operacion.length < 4) {
    throw new PagoTiendaInvalido('Escribe el número de operación de tu pago.');
  }
  const minimo = minimoAPagar(aCobrar, reglas);
  // Sin adelanto permitido, lo pagado es el total aunque no lo mande.
  if (porcentajeAdelanto(reglas.tiendaAdelantoMinimoPct) == null) {
    return { adelanto: redondear2(aCobrar), conVoucher: true };
  }
  const monto = pago.adelanto == null ? aCobrar : Math.min(pedido, aCobrar);
  if (monto + 0.004 < minimo) {
    throw new PagoTiendaInvalido(`El adelanto mínimo es S/ ${minimo.toFixed(2)}.`);
  }
  return { adelanto: redondear2(monto), conVoucher: true };
}

/** El voucher subido tiene que ser de esta tienda (no una ruta cualquiera del bucket). */
export const prefijoVoucher = (empresaId: number) => `vouchers-tienda/${empresaId}/`;
