/**
 * Historial de ventas de UN producto: a quién se lo vendí, cuándo y a cuánto.
 *
 * Pedido de un cliente que venía de otro POS (15-12): en la tarjeta del
 * producto, ver sus ventas con filtros de cliente, sede y fechas, y saber
 * rápido "a qué precio se lo dejé la última vez a este cliente".
 *
 * Qué cuenta como venta (mismo criterio que los reportes):
 *  - Boleta (03), Factura (01), Nota de venta (NV), Nota de pedido (NP),
 *    Ticket, CP y RH. No cuentan: cotizaciones (COT), órdenes de trabajo (OT)
 *    ni notas de crédito/débito (07/08), que no son una venta del producto.
 *  - Nunca lo ANULADO ni lo RECHAZADO por SUNAT. Una boleta anulada con nota
 *    de crédito queda ANULADO, así que también se va.
 *  - Una nota convertida en boleta/factura NO sale dos veces: sale el formal.
 *    La nota se oculta cuando un formal vigente que nació de ella (o que la
 *    facturó junto con otras) lleva este mismo producto. Si ese formal se
 *    anuló, la nota vuelve a salir: ya nada la contiene. Si se facturó solo
 *    otra parte de la nota (sin este producto), la línea de la nota sigue.
 *
 * Kits/combos: si el kit se vendió desarmado (una línea por componente), la
 * línea del componente lleva su productoId y sale, marcada `enCombo`. Si se
 * vendió como UNA línea (Empresa.kitsComoUnaLinea), la línea no tiene
 * productoId del componente: no hay precio por componente y no sale.
 *
 * Variantes: el historial de un producto padre incluye las ventas de sus
 * variantes (con el nombre de la variante en la fila). El de una variante,
 * solo las suyas.
 *
 * Este archivo es puro (arma el `where` y convierte filas), para probarlo sin
 * base. La consulta vive en historial-ventas-producto.service.ts.
 */

/** Documentos que son una venta del producto. */
export const TIPOS_VENTA = ['01', '03', 'NV', 'NP', 'TICKET', 'CP', 'RH'];

/** Notas informales: las que se convierten en boleta/factura. */
export const TIPOS_NOTA = ['NV', 'NP', 'TICKET', 'CP', 'RH'];

/** Estados que no son venta. */
export const ESTADOS_FUERA = ['ANULADO', 'RECHAZADO'];

export const ETIQUETA_TIPO: Record<string, string> = {
  '01': 'Factura',
  '03': 'Boleta',
  NV: 'Nota de venta',
  NP: 'Nota de pedido',
  TICKET: 'Ticket',
  CP: 'Comprobante de pago',
  RH: 'Recibo por honorarios',
};

/** "2026-12-15" válido, o undefined. */
const fechaValida = (v?: string | null): string | undefined =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim())
    ? v.trim()
    : undefined;

/** Rango de fechas de Lima (días completos) → filtro de `fechaEmision`. */
export function rangoLima(
  fechaInicio?: string | null,
  fechaFin?: string | null,
) {
  const ini = fechaValida(fechaInicio);
  const fin = fechaValida(fechaFin);
  if (!ini && !fin) return undefined;
  return {
    ...(ini ? { gte: new Date(`${ini}T00:00:00.000-05:00`) } : {}),
    ...(fin ? { lte: new Date(`${fin}T23:59:59.999-05:00`) } : {}),
  };
}

/** Un formal que sigue valiendo (no anulado ni rechazado). */
const FORMAL_VIGENTE = { estadoEnvioSunat: { notIn: ESTADOS_FUERA as any } };

/**
 * La nota ya está contada en un formal vigente que lleva este producto.
 * Va dentro de un NOT.
 */
export const notaContadaEnFormal = (productoIds: number[]) => ({
  tipoDoc: { in: TIPOS_NOTA },
  OR: [
    {
      comprobantesDerivados: {
        some: {
          ...FORMAL_VIGENTE,
          detalles: { some: { productoId: { in: productoIds } } },
        },
      },
    },
    // Facturada junto con otras: va completa al formal.
    { consolidadoEn: { is: { formal: FORMAL_VIGENTE } } },
  ],
});

/**
 * Lo que un vendedor sin permiso de ver las ventas de todos puede ver: lo
 * suyo (emitido o a su nombre) y lo que salió de una nota suya. Mismo
 * criterio que `comprobantesDelAsesor` (alcance-lectura.ts): la boleta que
 * administración emite desde la nota del vendedor sigue siendo su venta.
 */
export const ventasVisiblesPara = (usuarioId: number) => ({
  OR: [
    { usuarioId },
    { vendedorCampoId: usuarioId },
    { comprobanteOrigen: { usuarioId } },
    { comprobanteOrigen: { vendedorCampoId: usuarioId } },
  ],
});

export interface FiltrosHistorial {
  empresaId: number;
  productoIds: number[];
  clienteId?: number;
  /** Sede elegida (ya pasada por el alcance del usuario). */
  sedeId?: number;
  /** La sede elegida es la principal: incluye lo viejo sin sede (sedeId null). */
  sedeEsPrincipal?: boolean;
  /** Usuario al que se limita (quien no ve las ventas de todos). */
  usuarioId?: number;
  fechaInicio?: string;
  fechaFin?: string;
}

/** El `where` de DetalleComprobante con las ventas del producto. */
export function whereVentasDelProducto(f: FiltrosHistorial) {
  const y: any[] = [];
  if (f.sedeId) {
    y.push(
      f.sedeEsPrincipal
        ? { OR: [{ sedeId: f.sedeId }, { sedeId: null }] }
        : { sedeId: f.sedeId },
    );
  }
  if (f.usuarioId) y.push(ventasVisiblesPara(f.usuarioId));
  const fechaEmision = rangoLima(f.fechaInicio, f.fechaFin);
  return {
    productoId: { in: f.productoIds },
    cantidad: { gt: 0 },
    comprobante: {
      empresaId: f.empresaId,
      tipoDoc: { in: TIPOS_VENTA },
      estadoEnvioSunat: { notIn: ESTADOS_FUERA as any },
      ...(f.clienteId ? { clienteId: f.clienteId } : {}),
      ...(fechaEmision ? { fechaEmision } : {}),
      NOT: notaContadaEnFormal(f.productoIds),
      ...(y.length ? { AND: y } : {}),
    },
  };
}

/** Select de cada línea para armar la fila. Nada de costos. */
export const SELECT_VENTA = {
  id: true,
  productoId: true,
  descripcion: true,
  unidad: true,
  cantidad: true,
  mtoPrecioUnitario: true,
  mtoValorVenta: true,
  igv: true,
  tipAfeIgv: true,
  mtoDescuento: true,
  comboId: true,
  unidadesPorPaquete: true,
  producto: { select: { id: true, descripcion: true } },
  comprobante: {
    select: {
      id: true,
      tipoDoc: true,
      serie: true,
      correlativo: true,
      fechaEmision: true,
      tipoMoneda: true,
      vendedorCampoNombre: true,
      usuario: { select: { nombre: true } },
      cliente: { select: { id: true, nombre: true, nroDoc: true } },
      sede: { select: { id: true, nombre: true } },
    },
  },
} as const;

export interface VentaDelProducto {
  detalleId: number;
  comprobanteId: number;
  tipoDoc: string;
  tipoDocLabel: string;
  documento: string;
  fecha: Date;
  cliente: { id: number; nombre: string; nroDoc: string | null } | null;
  sede: { id: number; nombre: string } | null;
  vendedor: string | null;
  cantidad: number;
  unidad: string;
  /** Unidades por paquete si la línea es un paquete (cantidad = paquetes). */
  unidadesPorPaquete: number | null;
  moneda: 'PEN' | 'USD';
  /** Lo que se cobró por unidad, con IGV, ya con el descuento de la línea. 0 si fue gratuito. */
  precioUnitario: number;
  /** Precio de lista por unidad cuando la línea tuvo descuento; null si no tuvo. */
  precioLista: number | null;
  /** Total de la línea (lo cobrado). */
  importe: number;
  gratuito: boolean;
  /** La línea es un componente de un kit/combo vendido desarmado. */
  enCombo: boolean;
  /** Nombre de la variante vendida, si no es el producto pedido. */
  variante: string | null;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const r4 = (n: number) => Math.round((n + Number.EPSILON) * 1e4) / 1e4;

/** Afectaciones gratuitas (retiro, bonificación, obsequio): mismo criterio que ComprobanteService. */
export const CODIGOS_GRATUITOS = [
  11, 12, 13, 14, 15, 16, 21, 31, 32, 33, 34, 35, 36, 37,
];

export const esGratuita = (tipAfeIgv: unknown) =>
  CODIGOS_GRATUITOS.includes(Number(tipAfeIgv));

/** Número del comprobante como lo muestra la lista: B0A1-00000012. */
export const numeroDocumento = (serie: string, correlativo: number) =>
  `${serie}-${String(correlativo).padStart(8, '0')}`;

/**
 * La línea vendida → fila del historial. Pura.
 *
 * El precio por unidad es `mtoPrecioUnitario`: lo cobrado con IGV y con el
 * descuento de la línea ya plegado (el POS manda el precio rebajado y el de
 * lista aparte, ver cargarProductosYDetalles). En las gratuitas ese campo
 * guarda el valor referencial, pero no se cobró nada: precio 0.
 * El descuento global de la cabecera no se reparte en las líneas.
 */
export interface LineaVendida {
  id: number;
  productoId: number | null;
  descripcion: string;
  unidad: string;
  cantidad: unknown;
  mtoPrecioUnitario: unknown;
  mtoValorVenta: unknown;
  igv: unknown;
  tipAfeIgv: unknown;
  mtoDescuento?: unknown;
  comboId?: number | null;
  unidadesPorPaquete?: number | null;
  producto?: { id: number; descripcion: string } | null;
  comprobante: {
    id: number;
    tipoDoc: string;
    serie: string;
    correlativo: number;
    fechaEmision: Date;
    tipoMoneda?: string | null;
    vendedorCampoNombre?: string | null;
    usuario?: { nombre: string } | null;
    cliente?: { id: number; nombre: string; nroDoc: string | null } | null;
    sede?: { id: number; nombre: string } | null;
  };
}

export function ventaDelProducto(
  d: LineaVendida,
  productoPedidoId: number,
): VentaDelProducto {
  const c = d.comprobante;
  const cantidad = Number(d.cantidad) || 0;
  const gratuito = esGratuita(d.tipAfeIgv);
  const precio = gratuito ? 0 : Number(d.mtoPrecioUnitario) || 0;
  const descuento = gratuito ? 0 : Number(d.mtoDescuento) || 0;
  const importe = gratuito
    ? 0
    : (Number(d.mtoValorVenta) || 0) + (Number(d.igv) || 0);
  const variante =
    d.productoId != null && Number(d.productoId) !== Number(productoPedidoId)
      ? String(d.producto?.descripcion || d.descripcion || '').trim() || null
      : null;
  return {
    detalleId: d.id,
    comprobanteId: c.id,
    tipoDoc: c.tipoDoc,
    tipoDocLabel: ETIQUETA_TIPO[c.tipoDoc] ?? c.tipoDoc,
    documento: numeroDocumento(c.serie, c.correlativo),
    fecha: c.fechaEmision,
    cliente: c.cliente
      ? {
          id: c.cliente.id,
          nombre: c.cliente.nombre,
          nroDoc: c.cliente.nroDoc || null,
        }
      : null,
    sede: c.sede ? { id: c.sede.id, nombre: c.sede.nombre } : null,
    vendedor: c.vendedorCampoNombre || c.usuario?.nombre || null,
    cantidad,
    unidad: d.unidad,
    unidadesPorPaquete:
      Number(d.unidadesPorPaquete) > 1 ? Number(d.unidadesPorPaquete) : null,
    moneda:
      String(c.tipoMoneda || 'PEN').toUpperCase() === 'USD' ? 'USD' : 'PEN',
    precioUnitario: r4(precio),
    precioLista:
      descuento > 0 && cantidad > 0 ? r4(precio + descuento / cantidad) : null,
    importe: r2(importe || precio * cantidad),
    gratuito,
    enCombo: d.comboId != null,
    variante,
  };
}
