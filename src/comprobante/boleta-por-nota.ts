/**
 * Varias notas de venta de clientes distintos → una boleta por cada nota
 * (AROMA360, 27-11). "Emitir una boleta con estas notas" las junta en una
 * sola y exige un mismo cliente; aquí cada boleta sale a nombre del cliente
 * de su nota, como si se hubiera convertido una por una.
 *
 * Cada boleta es una conversión de su nota (`comprobanteOrigenId`): no vuelve
 * a descontar stock ni a cobrar. Lo que no se puede emitir sin que alguien lo
 * mire se salta con su motivo, para hacerlo desde el menú de la nota.
 */

import { esAfectacionGratuita, lineasACero } from './linea-a-cero';

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Tipos que se pueden convertir (los mismos que acepta `crearFormal`). */
export const TIPOS_CONVERTIBLES = ['NV', 'TICKET', 'NP', 'OT', 'RH', 'CP'];

/** Desde cuánto SUNAT exige identificar al cliente de una boleta (ver enviar-sunat). */
export const LIMITE_BOLETA_SIN_DOCUMENTO = 700;

/** Cuántas notas se revisan en una sola vez. */
export const MAX_NOTAS_POR_LOTE = 100;

export interface LineaDeNota {
  productoId: number | null;
  descripcion: string;
  cantidad: number;
  unidad: string;
  mtoPrecioUnitario: number;
  mtoValorVenta: number;
  igv: number;
  tipAfeIgv: number;
  mtoDescuento?: number | null;
  numerosSerie?: unknown;
  detalleAdicional?: string | null;
  loteId?: number | null;
  comboId?: number | null;
  kitQuitados?: unknown;
  kitAgregados?: unknown;
  unidadesPorPaquete?: number | null;
  numeroReceta?: string | null;
  dniPaciente?: string | null;
  nombrePaciente?: string | null;
  medicoNombre?: string | null;
  /** Afectación actual del producto, para el candado de Ley de Amazonía. */
  afectacionProducto?: number | null;
}

export interface NotaParaBoleta {
  id: number;
  tipoDoc: string;
  serie: string;
  correlativo: number;
  estadoEnvioSunat: string | null;
  mtoImpVenta: number;
  saldo: number | null;
  formaPagoTipo: string | null;
  formaPagoMoneda?: string | null;
  medioPago: string | null;
  paymentDetails?: unknown;
  tipoMoneda: string | null;
  tipoCambio?: number | null;
  tipoOperacionId?: number | null;
  mtoDescuentoGlobal?: number | null;
  observaciones?: string | null;
  fechaVencimientoCredito?: Date | string | null;
  cuotas?: unknown;
  vendedorCampoId?: number | null;
  vendedorCampoNombre?: string | null;
  listaPrecioId?: number | null;
  listaPrecioNombre?: string | null;
  clienteId: number | null;
  cliente: { nombre: string | null; nroDoc: string | null; estado?: string | null } | null;
  detalles: LineaDeNota[];
}

export interface EstadoConversion {
  /** Formal que ya la contiene ("B0A1-12"), o null. */
  convertidoA: string | null;
  /** Convertida solo en parte: le queda saldo por emitir. */
  enParte: boolean;
  /** Lo que el delivery del chat le quita al total (0 si no viene del chat). */
  delivery: number;
}

export const documentoCorto = (n: { serie: string; correlativo: number }) => `${n.serie}-${n.correlativo}`;

const esCredito = (n: NotaParaBoleta) => String(n.formaPagoTipo ?? '').trim().toUpperCase() === 'CREDITO';

/** Mismo criterio que `EnviarSunatService.esClienteNoIdentificado`. */
export function clienteSinDocumento(cliente: NotaParaBoleta['cliente']): boolean {
  const nombre = String(cliente?.nombre ?? '').trim().toUpperCase();
  if (!nombre || nombre === 'CLIENTES VARIOS' || nombre === 'VARIOS') return true;
  const doc = String(cliente?.nroDoc ?? '').trim();
  return !doc || /^0+$/.test(doc) || doc === '10000000';
}

/** Gratuitas (Catálogo 07: 11-16, 21, 31-37): su precio guardado no es lo cobrado. */
const esGratuita = esAfectacionGratuita;

/**
 * Precio por unidad que reproduce el total guardado de la línea. Igual que
 * `precioExactoDeLinea` del POS: un six-pack a S/ 8.33 × 6 da 49.98, con
 * 8.3333 da los S/ 50.00 de la nota.
 */
export function precioDeLinea(l: Pick<LineaDeNota, 'cantidad' | 'mtoValorVenta' | 'igv' | 'mtoPrecioUnitario'>): number {
  const cantidad = Number(l.cantidad);
  const unitario = Number(l.mtoPrecioUnitario);
  const valor = Number(l.mtoValorVenta);
  if (!(cantidad > 0) || !(valor > 0) || !Number.isFinite(unitario)) return unitario;
  const total = round2(valor + (Number(l.igv) || 0));
  if (Math.abs(unitario * cantidad - total) < 0.005) return unitario;
  const exacto = Math.round((total / cantidad) * 10000) / 10000;
  return Math.abs(exacto - unitario) < 0.01 ? exacto : unitario;
}

/** Con Ley de Amazonía, una línea gravada de un producto exonerado/inafecto sale como el producto. */
export function afectacionDeLaLinea(l: LineaDeNota, leyAmazonia: boolean): string {
  const deLaLinea = Number(l.tipAfeIgv);
  if (leyAmazonia && deLaLinea === 10 && [20, 30].includes(Number(l.afectacionProducto))) {
    return String(l.afectacionProducto);
  }
  return String(deLaLinea);
}

/** Lo que suman las líneas de la nota, con el precio de `precioDeLinea`. */
export function sumaDeLineas(nota: NotaParaBoleta): number {
  return round2(nota.detalles.reduce((s, l) => s + precioDeLinea(l) * Number(l.cantidad), 0));
}

/**
 * Los precios con que sale la boleta y el descuento global a mandarle, o null
 * si las líneas no cuadran con el total de la nota.
 *
 * Desde OWENSOFT NV01-300 la nota guarda las líneas con el descuento ya
 * repartido (descuento-global.ts): mandarlo otra vez lo restaría dos veces,
 * así que va 0. Las notas de antes guardaban el bruto y restaban al final:
 * ahí sí va el descuento.
 *
 * Al repartir, cada línea redondea a céntimos y pueden sumar uno o dos de
 * más o de menos (NV01-290: 58.81 + 14.77 = 73.58 de una nota de S/ 73.59).
 * Esa diferencia va a la línea más grande para que la boleta salga por el
 * total exacto de la nota.
 */
export function preciosParaLaBoleta(nota: NotaParaBoleta): { precios: number[]; descuento: number } | null {
  const total = round2(Number(nota.mtoImpVenta) || 0);
  const descuento = round2(Math.max(0, Number(nota.mtoDescuentoGlobal) || 0));
  const precios = nota.detalles.map((l) => precioDeLinea(l));
  const cantidades = nota.detalles.map((l) => Number(l.cantidad));
  const suma = sumaDeLineas(nota);
  // En céntimos enteros: 73.59 - 73.58 da 0.010000000000005 y no pasaba de 0.01.
  const centimos = (n: number) => Math.round(n * 100);
  const margen = Math.max(2, Math.floor(nota.detalles.length / 2));
  const cuadrar = (objetivo: number, desc: number) => {
    const falta = centimos(objetivo) - centimos(suma);
    if (Math.abs(falta) > margen) return null;
    if (falta === 0) return { precios, descuento: desc };
    let mayor = 0;
    precios.forEach((p, i) => {
      if (p * cantidades[i] > precios[mayor] * cantidades[mayor]) mayor = i;
    });
    const linea = round2(precios[mayor] * cantidades[mayor]) + falta / 100;
    if (!(cantidades[mayor] > 0) || !(linea > 0)) return null;
    const ajustados = [...precios];
    ajustados[mayor] = Math.round((linea / cantidades[mayor]) * 10000) / 10000;
    return { precios: ajustados, descuento: desc };
  };
  return cuadrar(total, 0) ?? (descuento > 0 ? cuadrar(total + descuento, descuento) : null);
}

/** El descuento global que hay que mandarle a la boleta, o null si las líneas no cuadran. */
export function descuentoParaLaBoleta(nota: NotaParaBoleta): number | null {
  return preciosParaLaBoleta(nota)?.descuento ?? null;
}

/** Por qué esta nota no sale en el lote (null = sí sale). */
export function motivoNoEmitir(nota: NotaParaBoleta, estado: EstadoConversion): string | null {
  if (!TIPOS_CONVERTIBLES.includes(nota.tipoDoc)) return 'No es una nota de venta';
  if (nota.estadoEnvioSunat === 'ANULADO') return 'Está anulada';
  if (estado.enParte) return 'Ya se emitió en parte: usa «Saldo a Boleta» en su menú';
  if (estado.convertidoA) return `Ya está en ${estado.convertidoA}`;
  if (!nota.detalles.length) return 'No tiene productos';
  if (!nota.clienteId || !nota.cliente) return 'No tiene cliente';
  if (nota.cliente.estado && nota.cliente.estado !== 'ACTIVO') return 'Su cliente está desactivado';
  if (nota.detalles.some((l) => esGratuita(Number(l.tipAfeIgv)))) {
    return 'Tiene productos gratuitos: emítela desde su menú';
  }
  // Un regalo a S/ 0 sin marcar como gratuito: SUNAT rechaza la boleta y
  // quema el número (HENKO, 30-11). Hay que quitarlo o marcarlo al emitir.
  if (lineasACero(nota.detalles).length) {
    return 'Tiene productos a S/ 0 (regalos): SUNAT no los acepta en una boleta. Emítela desde su menú quitándolos o marcándolos como gratuitos';
  }
  const saldo = round2(Number(nota.saldo) || 0);
  if (saldo > 0.009 && !esCredito(nota)) {
    return `Falta cobrar ${String(nota.tipoMoneda).toUpperCase() === 'USD' ? 'US$' : 'S/'} ${saldo.toFixed(2)}: cóbrala primero`;
  }
  const total = round2(Number(nota.mtoImpVenta) || 0);
  if (descuentoParaLaBoleta(nota) == null) {
    return 'Sus productos no suman el total de la nota: emítela desde su menú';
  }
  if (clienteSinDocumento(nota.cliente) && total - estado.delivery > LIMITE_BOLETA_SIN_DOCUMENTO) {
    return `Pasa de S/ ${LIMITE_BOLETA_SIN_DOCUMENTO} y el cliente no tiene DNI: SUNAT exige identificarlo`;
  }
  return null;
}

const parsear = (v: unknown) => {
  if (typeof v !== 'string') return v ?? null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};

/**
 * El cuerpo de `crearFormal('03')` para convertir la nota: las mismas líneas,
 * precios, afectación, cliente, moneda, cobro y crédito. El cobro no se
 * registra otra vez: `crearFormal` ve lo cobrado en la nota y lo descuenta.
 */
export function boletaDeNota(nota: NotaParaBoleta, opts: { leyAmazonia: boolean }) {
  const saldo = round2(Number(nota.saldo) || 0);
  // Crédito solo si todavía falta cobrar; uno ya pagado sale al contado (OWENSOFT NV01-297).
  const credito = esCredito(nota) && saldo > 0.009;
  const cuadre = preciosParaLaBoleta(nota);
  const observaciones = [`Nota: ${documentoCorto(nota)}`, String(nota.observaciones ?? '').trim()]
    .filter(Boolean)
    .join('\n');
  return {
    comprobanteOrigenId: nota.id,
    clienteId: nota.clienteId,
    tipoMoneda: nota.tipoMoneda || 'PEN',
    tipoCambio: nota.tipoCambio ?? undefined,
    formaPagoMoneda: nota.formaPagoMoneda || nota.tipoMoneda || 'PEN',
    formaPagoTipo: credito ? 'Credito' : 'Contado',
    ...(credito
      ? {
          fechaVencimientoCredito: nota.fechaVencimientoCredito ?? undefined,
          cuotas: parsear(nota.cuotas) ?? undefined,
        }
      : {}),
    medioPago: nota.medioPago || 'EFECTIVO',
    paymentDetails: parsear(nota.paymentDetails) ?? undefined,
    tipoOperacionId: nota.tipoOperacionId ?? undefined,
    montoDescuentoGlobal: cuadre?.descuento || undefined,
    observaciones,
    vendedorCampoId: nota.vendedorCampoId ?? undefined,
    vendedorCampoNombre: nota.vendedorCampoNombre ?? undefined,
    listaPrecioId: nota.listaPrecioId ?? undefined,
    listaPrecioNombre: nota.listaPrecioNombre ?? undefined,
    detalles: nota.detalles.map((l, i) => {
      const precio = cuadre ? cuadre.precios[i] : precioDeLinea(l);
      const cantidad = Number(l.cantidad);
      const descuento = Number(l.mtoDescuento) || 0;
      return {
        productoId: l.productoId,
        descripcion: l.descripcion,
        cantidad,
        unidad: l.unidad,
        unidadVenta: l.unidad,
        nuevoValorUnitario: precio,
        ...(descuento > 0 && cantidad > 0 ? { precioUnitarioOriginal: round2(precio + descuento / cantidad) } : {}),
        tipoAfectacionIGV: afectacionDeLaLinea(l, opts.leyAmazonia),
        ...(l.numerosSerie != null ? { numerosSerie: l.numerosSerie } : {}),
        ...(l.detalleAdicional ? { detalleAdicional: l.detalleAdicional } : {}),
        ...(l.loteId != null ? { loteId: l.loteId } : {}),
        ...(l.comboId != null ? { comboId: l.comboId } : {}),
        ...(l.kitQuitados != null ? { kitQuitados: l.kitQuitados } : {}),
        ...(l.kitAgregados != null ? { kitAgregados: l.kitAgregados } : {}),
        ...(l.unidadesPorPaquete != null ? { unidadesPorPaquete: l.unidadesPorPaquete } : {}),
        ...(l.numeroReceta ? { numeroReceta: l.numeroReceta } : {}),
        ...(l.dniPaciente ? { dniPaciente: l.dniPaciente } : {}),
        ...(l.nombrePaciente ? { nombrePaciente: l.nombrePaciente } : {}),
        ...(l.medicoNombre ? { medicoNombre: l.medicoNombre } : {}),
      };
    }),
  };
}
