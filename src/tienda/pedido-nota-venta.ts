/**
 * Pedido de la tienda → nota de venta con su envío, en un clic.
 *
 * Es lo mismo que hace el punto de venta cuando se entra por el botón NV
 * (productos del pedido, cliente por DNI, despacho con la agencia elegida en
 * el checkout), pero sin pasar por la pantalla. Aquí viven las reglas puras;
 * `PedidoNotaVentaService` las aplica.
 */

import { MEDIO_GIFT_CARD } from '../common/utils/medios-pago';

export type MedioPagoNv = 'EFECTIVO' | 'YAPE' | 'PLIN' | 'TRANSFERENCIA' | 'TARJETA';
export const MEDIOS_PAGO_NV: MedioPagoNv[] = ['EFECTIVO', 'YAPE', 'PLIN', 'TRANSFERENCIA', 'TARJETA'];

export interface ItemDePedido {
  productoId: number;
  cantidad: number;
  precioUnit: unknown;
  subtotal: unknown;
  esCombo?: boolean | null;
  comboId?: number | null;
  /** Lo que las promociones le descontaron a esta línea (2x1, 2do al 50 %…). */
  descuentoPromocion?: unknown;
  producto?: { descripcion?: string | null; tipoAfectacionIGV?: string | null } | null;
}

/**
 * Afectación gratuita (Catálogo 07) de una línea que la promo regala entera:
 * gravado → 15 bonificación, exonerado → 21, inafecto → 31 retiro por
 * bonificación. Una línea gravada a precio 0 no la acepta SUNAT al pasar la
 * nota a boleta/factura; la bonificación es como el sistema ya emite regalos.
 */
export function afectacionGratuitaDe(afectacion: unknown): string {
  const a = String(afectacion ?? '10');
  if (a === '20') return '21';
  if (a === '30') return '31';
  return '15';
}

export interface PedidoParaNv {
  total: unknown;
  costoEnvio: unknown;
  tipoEntrega: string;
  envioCourier?: string | null;
  envioAgenciaNombre?: string | null;
  agenciaEnvio?: string | null;
  items: ItemDePedido[];
}

const num = (v: unknown) => Number(v ?? 0) || 0;
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Líneas de la nota. El unitario sale del subtotal de cada línea (respeta
 * precios especiales del pedido):
 *  - las promociones (2x1, 2do al 50 %) son descuentos POR LÍNEA: bajan solo
 *    el precio de la línea que tuvo las unidades gratis o rebajadas;
 *  - lo que falte para cerrar en el total del pedido (el cupón) se reparte
 *    en proporción entre las líneas ya rebajadas, como un descuento global.
 * Así la base imponible y el IGV de cada afectación bajan con su propio
 * descuento (un exonerado gratis no baja el IGV de un gravado). Con
 * promociones, cada línea lleva su precio de lista (`precioUnitarioOriginal`)
 * para que el ticket muestre el ahorro. El envío que paga el cliente va como
 * una línea más, igual que en el resto del sistema
 * (`aplicacionMontoCliente: ITEM_ENVIO`).
 */
export function lineasDeNotaVenta(pedido: PedidoParaNv): Array<Record<string, unknown>> {
  const envio = r2(num(pedido.costoEnvio));
  const subtotales = pedido.items.map((i) => {
    const cantidad = Math.max(1, Number(i.cantidad) || 1);
    return num(i.subtotal) || num(i.precioUnit) * cantidad;
  });
  const promos = pedido.items.map((i, idx) => Math.min(Math.max(0, r2(num(i.descuentoPromocion))), subtotales[idx]));
  const conPromos = promos.some((d) => d > 0);
  const netas = subtotales.map((s, idx) => s - promos[idx]);
  const bruto = netas.reduce((a, n) => a + n, 0);
  const productos = r2(num(pedido.total) - envio);
  const descuento = Math.max(0, r2(bruto - productos));

  const ultimaConValor = netas.reduce((u, n, idx) => (n > 0.005 ? idx : u), pedido.items.length - 1);
  let repartido = 0;
  const lineas: Array<Record<string, unknown>> = pedido.items.map((i, idx) => {
    const cantidad = Math.max(1, Number(i.cantidad) || 1);
    const neta = netas[idx];
    // El céntimo que sobra del reparto va a la última línea que todavía vale algo.
    const esUltima = idx === ultimaConValor;
    const rebaja = esUltima
      ? r2(descuento - repartido)
      : bruto > 0
        ? r2((descuento * neta) / bruto)
        : 0;
    repartido = r2(repartido + rebaja);
    const unitario = Math.max(0, Math.round(((neta - rebaja) / cantidad) * 1e6) / 1e6);
    const precioLista = Math.round((subtotales[idx] / cantidad) * 1e6) / 1e6;
    // Regalada entera (el regalo, el gratis de un 2x1 en su propia línea): sale
    // como bonificación con su valor referencial, no como gravado a S/ 0.
    if (promos[idx] > 0 && promos[idx] >= subtotales[idx] - 0.005 && !(i.esCombo && i.comboId)) {
      return {
        productoId: i.productoId,
        cantidad,
        nuevoValorUnitario: precioLista,
        tipoAfectacionIGV: afectacionGratuitaDe(i.producto?.tipoAfectacionIGV),
      };
    }
    const lista = conPromos ? { precioUnitarioOriginal: precioLista } : {};
    return i.esCombo && i.comboId
      ? { comboId: i.comboId, productoId: null, descripcion: i.producto?.descripcion ?? undefined, cantidad, nuevoValorUnitario: unitario, ...lista }
      : { productoId: i.productoId, cantidad, nuevoValorUnitario: unitario, ...lista };
  });

  if (envio > 0) {
    lineas.push({
      productoId: null,
      descripcion: descripcionEnvio(pedido),
      cantidad: 1,
      nuevoValorUnitario: envio,
      unidad: 'ZZ',
    });
  }
  return lineas;
}

function descripcionEnvio(p: PedidoParaNv): string {
  if (p.envioCourier === 'SHALOM') return `ENVÍO AGENCIA SHALOM${p.envioAgenciaNombre ? ` - ${p.envioAgenciaNombre}` : ''}`.toUpperCase().slice(0, 250);
  if (p.envioCourier === 'OLVA') return `ENVÍO AGENCIA OLVA${p.envioAgenciaNombre ? ` - ${p.envioAgenciaNombre}` : ''}`.toUpperCase().slice(0, 250);
  return 'ENVÍO DELIVERY';
}

/**
 * Cómo se cobra la nota según lo que dijo el negocio en el modal:
 *  - adelanto >= total → contado, ya pagó todo.
 *  - 0 < adelanto < total → pago parcial, el resto queda por cobrar.
 *  - sin adelanto → todo por cobrar ('CREDITO' en `crearInformal` = se cobra
 *    después, no una venta a crédito: es lo que deja el saldo pendiente).
 */
export function cobroDeNotaVenta(total: number, adelanto: number, medio: MedioPagoNv) {
  const t = r2(total);
  const a = Math.min(t, Math.max(0, r2(adelanto)));
  if (a >= t - 0.009) return { formaPagoTipo: 'CONTADO', medioPago: medio, porCobrar: 0, adelanto: t };
  if (a > 0) return { formaPagoTipo: 'CREDITO', adelanto: a, medioPago: medio, porCobrar: r2(t - a) };
  return { formaPagoTipo: 'CREDITO', porCobrar: t, adelanto: 0 };
}

/**
 * Pedido pagado en parte (o del todo) con gift card: la nota sale con el pago
 * partido. `adelanto` es lo que se cobra ahora del resto, con `medio`. Nunca
 * pasa de lo que falta. null si el pedido no usó gift card.
 */
export function pagoConGiftCard(total: number, montoGiftCard: number, adelanto: number, medio: MedioPagoNv) {
  const t = r2(total);
  const gift = Math.min(t, r2(Math.max(0, montoGiftCard)));
  if (!(gift > 0)) return null;
  const resto = Math.min(r2(t - gift), r2(Math.max(0, adelanto)));
  const pagado = r2(gift + resto);
  const splitPayments = [
    { method: MEDIO_GIFT_CARD, amount: gift },
    ...(resto > 0 ? [{ method: medio, amount: resto }] : []),
  ];
  const cobro =
    pagado >= t - 0.009
      ? ({ formaPagoTipo: 'CONTADO', medioPago: 'MIXTO', porCobrar: 0, adelanto: t } as const)
      : ({ formaPagoTipo: 'CREDITO', medioPago: 'MIXTO', porCobrar: r2(t - pagado), adelanto: pagado } as const);
  return { cobro, paymentDetails: { mode: 'MIXTO', splitPayments } };
}

/** Courier del despacho: el de la agencia elegida en el checkout o el que se le puso al pedido. */
export function transportistaDelPedido(p: PedidoParaNv): string {
  if (p.envioCourier === 'SHALOM') return 'SHALOM_PRO';
  if (p.envioCourier === 'OLVA') return 'OLVA';
  const a = String(p.agenciaEnvio ?? '').trim().toUpperCase();
  if (a.includes('SHALOM')) return a.includes('COD') ? 'SHALOM_COD' : 'SHALOM_PRO';
  if (a.includes('OLVA')) return 'OLVA';
  return 'PROPIOS';
}

/**
 * "Cupón BIENVENIDA: −S/ 10.00" para las observaciones; vacío sin cupón. Con
 * dos cupones, una línea por cupón (del desglose `cuponesAplicados`).
 */
export function textoCuponDelPedido(p: {
  cuponCodigo?: string | null;
  descuentoCupon?: unknown;
  cuponesAplicados?: unknown;
}): string {
  const lista = Array.isArray(p.cuponesAplicados) ? p.cuponesAplicados : [];
  if (lista.length > 1) {
    return lista
      .map((a) => {
        const c = (a ?? {}) as { codigo?: unknown; descuento?: unknown; envioGratis?: unknown };
        if (!c.codigo) return '';
        const d = r2(num(c.descuento));
        return d > 0 ? `Cupón ${String(c.codigo)}: −S/ ${d.toFixed(2)}` : c.envioGratis ? `Cupón ${String(c.codigo)}: envío gratis` : '';
      })
      .filter(Boolean)
      .join('\n');
  }
  const descuento = r2(num(p.descuentoCupon));
  if (!p.cuponCodigo) return '';
  return descuento > 0
    ? `Cupón ${p.cuponCodigo}: −S/ ${descuento.toFixed(2)}`
    : `Cupón ${p.cuponCodigo}: envío gratis`;
}

/** "Promo 2x1 en polos: −S/ 20.00" por cada promoción del pedido; vacío sin promos. */
export function textoPromocionesDelPedido(p: { promocionesAplicadas?: unknown }): string {
  const lista = Array.isArray(p.promocionesAplicadas) ? p.promocionesAplicadas : [];
  return lista
    .map((a) => {
      const promo = (a ?? {}) as { nombre?: unknown; descuento?: unknown };
      const descuento = r2(num(promo.descuento));
      return promo.nombre && descuento > 0 ? `Promo ${String(promo.nombre)}: −S/ ${descuento.toFixed(2)}` : '';
    })
    .filter(Boolean)
    .join('\n');
}

/** Hoy en Lima (YYYY-MM-DD): la fecha estimada que el modal de envío exige. */
export function hoyLima(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(d);
}
