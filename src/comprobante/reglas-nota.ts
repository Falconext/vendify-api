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
  /** Catálogo 07: 40 = exportación. */
  tipAfeIgv?: number;
}

export interface ComprobanteAfectado {
  estadoEnvioSunat: string;
  clienteId: number | null;
  mtoImpVenta: number;
  /** 01 factura, 03 boleta. */
  tipoDoc?: string;
  formaPagoTipo?: string | null;
  detalles: LineaAfectada[];
}

export interface CuotaNota {
  monto: number;
  /** YYYY-MM-DD */
  fechaVencimiento: string;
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
/**
 * No devuelven dinero, así que no cuentan para el tope: "corrección de
 * descripción" (03) y "corrección del monto pendiente / fechas de pago" (13),
 * que SUNAT exige en 0.
 */
const SIN_EFECTO_EN_MONTO = ['03', '13'];
/** Unidades al precio de venta: devolución por ítem y bonificación. */
const POR_UNIDADES = ['07', '08'];
/** Un monto por unidad: descuento por ítem, disminución en el valor y ajuste de exportación. */
const MONTO_POR_UNIDAD = ['05', '09', '11'];
/** Un monto suelto: descuento global y otros conceptos. */
const MONTO_GLOBAL = ['04', '10'];

const esExportacion = (a: ComprobanteAfectado) =>
  a.detalles.some((d) => Number(d.tipAfeIgv) === 40);

const r2 = (n: number) => Math.round(n * 100) / 100;
const soles = (n: number) => `S/ ${r2(n).toFixed(2)}`;

/** El comprobante afectado existe en el sistema pero, ¿lo aceptó SUNAT? */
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
  /** Motivo 13: el cronograma nuevo. */
  cuotas?: CuotaNota[];
  /** YYYY-MM-DD de la nota. */
  fechaEmision?: string;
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
  if (POR_UNIDADES.includes(motivoCodigo)) {
    const verbo = motivoCodigo === '08' ? 'bonificar' : 'devolver';
    if (!input.detalles.length) p.push(`Elige los productos a ${verbo}.`);
    for (const d of input.detalles) {
      const qty = Number(d.cantidad);
      if (!(qty > 0)) {
        p.push(`Cada producto a ${verbo} necesita una cantidad mayor a 0.`);
        continue;
      }
      const disponible = r2(cantOriginal(d.productoId) - devueltoAntes(d.productoId));
      if (qty > disponible)
        p.push(
          `Se vendieron ${cantOriginal(d.productoId)} y ya se devolvieron ${devueltoAntes(d.productoId)} del producto ${d.productoId}: se pueden ${verbo} como máximo ${disponible}.`,
        );
      const precio = original(d.productoId)[0]?.mtoPrecioUnitario ?? 0;
      estaNota += qty * Number(precio);
    }
  }
  if (MONTO_POR_UNIDAD.includes(motivoCodigo)) {
    if (!input.detalles.length) p.push('Elige los productos y el monto por unidad.');
    for (const d of input.detalles) {
      const qty = Number(d.cantidad);
      const desc = Number(d.nuevoValorUnitario);
      const precio = Number(original(d.productoId)[0]?.mtoPrecioUnitario ?? 0);
      if (!(qty > 0) || qty > cantOriginal(d.productoId))
        p.push(`La cantidad con descuento del producto ${d.productoId} no puede pasar de lo vendido (${cantOriginal(d.productoId)}).`);
      if (!(desc > 0) || desc >= precio)
        p.push(`El monto por unidad del producto ${d.productoId} tiene que ser mayor a 0 y menor al precio (${soles(precio)}).`);
      estaNota += qty * desc;
    }
  }
  if (MONTO_GLOBAL.includes(motivoCodigo)) {
    estaNota = Number(input.montoDescuentoGlobal) || 0;
    if (!(estaNota > 0)) p.push('Indica el monto de la nota (mayor a 0).');
  }
  if (motivoCodigo === '11' && !esExportacion(afectado))
    p.push('"Ajustes de operaciones de exportación" solo se usa sobre una factura de exportación.');
  if (motivoCodigo === '13') p.push(...problemasCuotas13(input, saldo));
  if (ANULAN_TODO.includes(motivoCodigo)) estaNota = afectado.mtoImpVenta;

  const yaAvisadoAnulacion = ANULAN_TODO.includes(motivoCodigo) && yaAcreditado > 0;
  if (!SIN_EFECTO_EN_MONTO.includes(motivoCodigo) && !yaAvisadoAnulacion && r2(estaNota) > saldo)
    p.push(
      saldo <= 0
        ? `Al comprobante ya no le queda nada por acreditar: sus notas de crédito suman ${soles(yaAcreditado)} de un total de ${soles(afectado.mtoImpVenta)}.`
        : `La nota suma ${soles(estaNota)} y al comprobante solo le quedan ${soles(saldo)} por acreditar (total ${soles(afectado.mtoImpVenta)}${yaAcreditado > 0 ? `, ya acreditado ${soles(yaAcreditado)}` : ''}).`,
    );

  return p;
}

/**
 * Motivo 13: solo sobre una factura a crédito (SUNAT 3259), con al menos una
 * cuota. El monto pendiente es la suma de las cuotas y no puede pasar de lo
 * que queda por cobrar.
 */
function problemasCuotas13(
  input: { afectado: ComprobanteAfectado; cuotas?: CuotaNota[]; fechaEmision?: string },
  saldo: number,
): string[] {
  const p: string[] = [];
  const { afectado } = input;
  if (afectado.tipoDoc && afectado.tipoDoc !== '01')
    p.push('La corrección de cuotas y fechas de pago solo se hace sobre una factura.');
  else if (String(afectado.formaPagoTipo || '').toLowerCase() !== 'credito')
    p.push('La corrección de cuotas y fechas de pago solo aplica a una factura al crédito.');
  const cuotas = input.cuotas ?? [];
  if (!cuotas.length) {
    p.push('Agrega el cronograma nuevo: al menos una cuota con monto y fecha.');
    return p;
  }
  cuotas.forEach((c, i) => {
    if (!(Number(c.monto) > 0)) p.push(`La cuota ${i + 1} necesita un monto mayor a 0.`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.fechaVencimiento))
      p.push(`La cuota ${i + 1} necesita una fecha de vencimiento.`);
    else if (input.fechaEmision && c.fechaVencimiento <= input.fechaEmision)
      p.push(`La cuota ${i + 1} tiene que vencer después de hoy.`);
  });
  const suma = r2(cuotas.reduce((s, c) => s + Number(c.monto || 0), 0));
  if (suma > saldo)
    p.push(`Las cuotas suman ${soles(suma)} y a la factura solo le quedan ${soles(saldo)} por cobrar.`);
  return p;
}

export function problemasNotaDebito(input: {
  motivoCodigo?: string | null;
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
  if (input.motivoCodigo === '11' && !esExportacion(input.afectado))
    p.push('"Ajustes de operaciones de exportación" solo se usa sobre una factura de exportación.');
  return p;
}
