/**
 * Reglas puras de los puntos de fidelidad de la tienda (sin base de datos).
 *
 * Ganar: al entregarse el pedido, `puntosPorSol` por cada S/ 1 de productos
 * (lo que el comprador pagó por ellos: sin envío y sin lo que descontaron sus
 * puntos). Canjear: en el checkout, como DESCUENTO del pedido (igual que un
 * cupón), con un mínimo de puntos y un tope en % de los productos.
 */

export interface ReglasPuntos {
  activo: boolean;
  puntosPorSol: number;
  valorPunto: number;
  minimoCanje: number;
  maxPorcentaje: number;
  puntosBienvenida: number;
}

/** Lo que trae un programa nuevo: 1 punto por sol y 100 puntos = S/ 5. */
export const REGLAS_POR_DEFECTO: Readonly<ReglasPuntos> = Object.freeze({
  activo: false,
  puntosPorSol: 1,
  valorPunto: 0.05,
  minimoCanje: 100,
  maxPorcentaje: 50,
  puntosBienvenida: 0,
});

export const MAX_PUNTOS_AJUSTE = 1_000_000;

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Fila de la base (Decimal como string) → reglas con números. Sin fila, las de por defecto. */
export function reglasDe(fila: Partial<Record<keyof ReglasPuntos, unknown>> | null | undefined): ReglasPuntos {
  if (!fila) return { ...REGLAS_POR_DEFECTO };
  return {
    activo: fila.activo === true,
    puntosPorSol: num(fila.puntosPorSol ?? REGLAS_POR_DEFECTO.puntosPorSol),
    valorPunto: num(fila.valorPunto ?? REGLAS_POR_DEFECTO.valorPunto),
    minimoCanje: Math.max(0, Math.trunc(num(fila.minimoCanje ?? REGLAS_POR_DEFECTO.minimoCanje))),
    maxPorcentaje: Math.min(100, Math.max(1, Math.trunc(num(fila.maxPorcentaje ?? REGLAS_POR_DEFECTO.maxPorcentaje)))),
    puntosBienvenida: Math.max(0, Math.trunc(num(fila.puntosBienvenida ?? 0))),
  };
}

/** Motivo por el que unas reglas no se pueden guardar; null si están bien. */
export function motivoReglasInvalidas(r: ReglasPuntos): string | null {
  if (!(r.puntosPorSol > 0) || r.puntosPorSol > 100) return 'Los puntos por cada sol van de 0.01 a 100.';
  if (!(r.valorPunto > 0) || r.valorPunto > 10) return 'El valor de cada punto va de S/ 0.0001 a S/ 10.';
  if (r.minimoCanje < 1 || r.minimoCanje > MAX_PUNTOS_AJUSTE) return 'El mínimo para canjear va de 1 a 1 000 000 puntos.';
  if (r.maxPorcentaje < 1 || r.maxPorcentaje > 100) return 'El tope por pedido va de 1 % a 100 %.';
  if (r.puntosBienvenida < 0 || r.puntosBienvenida > MAX_PUNTOS_AJUSTE) return 'Los puntos de bienvenida van de 0 a 1 000 000.';
  // Que canjear lo que se gana no devuelva más de lo que se pagó: con
  // 1 punto por sol, un punto no puede valer S/ 1 o más.
  if (r.puntosPorSol * r.valorPunto >= 1) {
    return 'Con estas reglas el cliente recuperaría todo lo que gasta. Baja el valor del punto o los puntos por sol.';
  }
  return null;
}

/** "Ganas 1 punto por cada S/ 1 · 100 puntos = S/ 5.00" para el checkout y la cuenta. */
export function resumenReglas(r: ReglasPuntos): string {
  const gana = r.puntosPorSol === 1 ? '1 punto por cada S/ 1' : `${fmtPuntos(r.puntosPorSol)} puntos por cada S/ 1`;
  return `Ganas ${gana} · ${fmtPuntos(r.minimoCanje)} puntos = S/ ${(r.minimoCanje * r.valorPunto).toFixed(2)}`;
}

const fmtPuntos = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ''));

/** Puntos que gana un pedido: por cada sol de productos pagados, hacia abajo. */
export function puntosPorCompra(r: ReglasPuntos, montoProductos: number): number {
  if (!r.activo) return 0;
  const base = Math.max(0, num(montoProductos));
  // El epsilon evita perder un punto por 99.999999 (S/ 100 × 1).
  return Math.max(0, Math.floor(base * r.puntosPorSol + 1e-9));
}

/**
 * Lo que vale para ganar puntos en un pedido: lo pagado por los productos
 * (total menos envío). Lo que descontaron los puntos ya no está en `total`.
 */
export function montoQueSumaPuntos(p: { total: unknown; costoEnvio?: unknown }): number {
  return r2(Math.max(0, num(p.total) - num(p.costoEnvio)));
}

export interface CanjePuntos {
  puntos: number;
  descuento: number;
}

/**
 * Cuántos puntos se pueden usar en un pedido cuyos productos (ya con promos y
 * cupón) suman `montoProductos`: lo que tenga, hasta el tope del pedido.
 * Se canjea en múltiplos que valgan céntimos enteros por punto redondeado.
 */
export function maximoCanjeable(r: ReglasPuntos, saldo: number, montoProductos: number): CanjePuntos {
  const cero = { puntos: 0, descuento: 0 };
  if (!r.activo || r.valorPunto <= 0) return cero;
  const tope = r2((Math.max(0, num(montoProductos)) * r.maxPorcentaje) / 100);
  const puntosTope = Math.floor(tope / r.valorPunto + 1e-9);
  const puntos = Math.min(Math.max(0, Math.trunc(num(saldo))), puntosTope);
  if (puntos < r.minimoCanje || puntos <= 0) return cero;
  return { puntos, descuento: r2(puntos * r.valorPunto) };
}

/**
 * Valida el canje que pide el comprador. `pedidos` son los puntos que quiere
 * usar; devuelve el canje o el motivo para no aceptarlo.
 */
export function evaluarCanje(
  r: ReglasPuntos,
  pedidos: number,
  saldo: number,
  montoProductos: number,
): { ok: true; canje: CanjePuntos } | { ok: false; motivo: string } {
  const p = Math.trunc(num(pedidos));
  if (p <= 0) return { ok: true, canje: { puntos: 0, descuento: 0 } };
  if (!r.activo) return { ok: false, motivo: 'Esta tienda ya no tiene programa de puntos.' };
  if (p > Math.trunc(num(saldo))) return { ok: false, motivo: 'No tienes tantos puntos. Vuelve a elegir cuántos usar.' };
  if (p < r.minimoCanje) return { ok: false, motivo: `Puedes canjear desde ${r.minimoCanje} puntos.` };
  const max = maximoCanjeable(r, saldo, montoProductos);
  if (p > max.puntos) {
    return max.puntos > 0
      ? { ok: false, motivo: `En este pedido puedes usar hasta ${max.puntos} puntos.` }
      : { ok: false, motivo: 'Este pedido no alcanza para usar tus puntos.' };
  }
  return { ok: true, canje: { puntos: p, descuento: r2(p * r.valorPunto) } };
}

/**
 * ¿El pedido ya se entregó? Cualquiera de los tres estados lo dice: el
 * comercial (`ENTREGADO`), el de entrega del panel (`ENTREGADO_COMPLETADO`) o
 * el del envío que sincroniza el despacho. Cancelado nunca cuenta.
 */
export function pedidoEntregado(p: { estado?: unknown; estadoEntrega?: unknown; estadoEnvio?: unknown }): boolean {
  if (p.estado === 'CANCELADO') return false;
  const entrega = String(p.estadoEntrega ?? '');
  if (entrega.startsWith('CANCELADO')) return false;
  return p.estado === 'ENTREGADO' || entrega === 'ENTREGADO_COMPLETADO' || p.estadoEnvio === 'ENTREGADO';
}
