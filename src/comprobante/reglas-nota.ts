/**
 * Lo que una nota de crédito o de débito necesita antes de ir a SUNAT.
 *
 * SUNAT no cruza la nota con el comprobante que corrige: en demo.ropa aceptó
 * una nota de débito sobre una factura que no existe (FDA1-11), una nota de
 * crédito que devolvía S/ 230 de una factura de S/ 156 (FCA1-18) y una nota
 * de débito con el motivo "Anulación de la operación" (FDA1-12). Una vez
 * aceptadas no se pueden corregir, así que el control es nuestro.
 *
 * Funciones puras: el servicio junta los datos y aquí se decide.
 */

export interface LineaAfectada {
  productoId: number | null;
  cantidad: number;
  /** Precio unitario con IGV. */
  mtoPrecioUnitario: number;
}

export interface ComprobanteAfectado {
  estadoEnvioSunat: string;
  clienteId: number | null;
  mtoImpVenta: number;
  detalles: LineaAfectada[];
}

/** Nota de crédito ya emitida sobre el mismo comprobante. */
export interface NotaCreditoPrevia {
  motivoCodigo: string;
  total: number;
  detalles: Array<{ productoId: number | null; cantidad: number }>;
}

export interface LineaNota {
  productoId?: number | null;
  cantidad?: number;
  /** En el motivo 05 es el descuento unitario con IGV. */
  nuevoValorUnitario?: number;
}

/** Motivos que anulan el comprobante entero. */
const ANULAN_TODO = ['01', '02', '06'];
/** "Corrección de descripción" no devuelve dinero: no cuenta para el tope. */
const SIN_EFECTO_EN_MONTO = ['03'];

const r2 = (n: number) => Math.round(n * 100) / 100;
const soles = (n: number) => `S/ ${r2(n).toFixed(2)}`;

/** El comprobante afectado existe en Krezka pero, ¿lo aceptó SUNAT? */
export function problemaEstadoAfectado(estado: string): string | null {
  if (estado === 'EMITIDO') return null;
  if (estado === 'ANULADO')
    return 'El comprobante ya fue anulado o ya tiene una nota de crédito que lo anula.';
  return `El comprobante todavía no fue aceptado por SUNAT (está ${estado}). Primero tiene que quedar emitido.`;
}

export function problemasNotaCredito(input: {
  motivoCodigo: string;
  afectado: ComprobanteAfectado;
  clienteId: number | null;
  detalles: LineaNota[];
  montoDescuentoGlobal?: number | null;
  previas: NotaCreditoPrevia[];
}): string[] {
  const { motivoCodigo, afectado, previas } = input;
  const p: string[] = [];

  const estado = problemaEstadoAfectado(afectado.estadoEnvioSunat);
  if (estado) return [estado];

  if (
    afectado.clienteId != null &&
    input.clienteId != null &&
    afectado.clienteId !== input.clienteId
  )
    p.push('La nota tiene que ser para el mismo cliente del comprobante.');

  const conMonto = previas.filter((n) => !SIN_EFECTO_EN_MONTO.includes(n.motivoCodigo));
  const yaAcreditado = r2(conMonto.reduce((s, n) => s + n.total, 0));
  const saldo = r2(afectado.mtoImpVenta - yaAcreditado);

  if (ANULAN_TODO.includes(motivoCodigo) && yaAcreditado > 0)
    p.push(
      `El comprobante ya tiene notas de crédito por ${soles(yaAcreditado)}: anularlo entero devolvería de más. Usa "Devolución por ítem" o "Descuento global" por el saldo (${soles(saldo)}).`,
    );

  const original = (productoId: number | null | undefined) =>
    afectado.detalles.filter((d) => d.productoId === productoId);
  const cantOriginal = (productoId: number | null | undefined) =>
    original(productoId).reduce((s, d) => s + Number(d.cantidad), 0);
  const devueltoAntes = (productoId: number | null | undefined) =>
    previas
      .filter((n) => n.motivoCodigo === '07')
      .flatMap((n) => n.detalles)
      .filter((d) => d.productoId === productoId)
      .reduce((s, d) => s + Number(d.cantidad), 0);

  let estaNota = 0;
  if (motivoCodigo === '07') {
    for (const d of input.detalles) {
      const qty = Number(d.cantidad);
      if (!(qty > 0)) {
        p.push('Cada producto devuelto necesita una cantidad mayor a 0.');
        continue;
      }
      const disponible = r2(cantOriginal(d.productoId) - devueltoAntes(d.productoId));
      if (qty > disponible)
        p.push(
          `Se vendieron ${cantOriginal(d.productoId)} y ya se devolvieron ${devueltoAntes(d.productoId)} del producto ${d.productoId}: se pueden devolver como máximo ${disponible}.`,
        );
      const precio = original(d.productoId)[0]?.mtoPrecioUnitario ?? 0;
      estaNota += qty * Number(precio);
    }
  }
  if (motivoCodigo === '05') {
    for (const d of input.detalles) {
      const qty = Number(d.cantidad);
      const desc = Number(d.nuevoValorUnitario);
      const precio = Number(original(d.productoId)[0]?.mtoPrecioUnitario ?? 0);
      if (!(qty > 0) || qty > cantOriginal(d.productoId))
        p.push(`La cantidad con descuento del producto ${d.productoId} no puede pasar de lo vendido (${cantOriginal(d.productoId)}).`);
      if (!(desc > 0) || desc >= precio)
        p.push(`El descuento por unidad del producto ${d.productoId} tiene que ser mayor a 0 y menor al precio (${soles(precio)}).`);
      estaNota += qty * desc;
    }
  }
  if (motivoCodigo === '04') estaNota = Number(input.montoDescuentoGlobal) || 0;
  if (ANULAN_TODO.includes(motivoCodigo)) estaNota = afectado.mtoImpVenta;

  if (!SIN_EFECTO_EN_MONTO.includes(motivoCodigo) && r2(estaNota) > saldo && !(ANULAN_TODO.includes(motivoCodigo) && yaAcreditado > 0))
    p.push(
      `La nota suma ${soles(estaNota)} y al comprobante solo le quedan ${soles(saldo)} por acreditar (total ${soles(afectado.mtoImpVenta)}${yaAcreditado > 0 ? `, ya acreditado ${soles(yaAcreditado)}` : ''}).`,
    );

  return p;
}

export function problemasNotaDebito(input: {
  motivoTipo: string | null;
  afectado: ComprobanteAfectado | null;
  clienteId: number | null;
  detalles: Array<{ cantidad?: number; nuevoValorUnitario?: number }>;
}): string[] {
  const p: string[] = [];
  if (input.motivoTipo !== 'DEBITO')
    p.push('Elige un motivo de nota de débito (intereses por mora, aumento en el valor o penalidades).');
  if (!input.afectado) {
    p.push('No se encontró el comprobante que corrige esta nota de débito.');
    return p;
  }
  const estado = problemaEstadoAfectado(input.afectado.estadoEnvioSunat);
  if (estado) p.push(estado);
  if (
    input.afectado.clienteId != null &&
    input.clienteId != null &&
    input.afectado.clienteId !== input.clienteId
  )
    p.push('La nota tiene que ser para el mismo cliente del comprobante.');
  const total = input.detalles.reduce(
    (s, d) => s + Number(d.cantidad || 0) * Number(d.nuevoValorUnitario || 0),
    0,
  );
  if (!input.detalles.length || !(total > 0))
    p.push('La nota de débito necesita un monto mayor a 0.');
  return p;
}
