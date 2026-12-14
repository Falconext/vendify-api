/**
 * Lo que ve el comprador en la página de seguimiento del pedido.
 *
 * El seguimiento es PÚBLICO: cualquiera con el código lo abre (y el botón
 * "Compartir" lo reparte). Por eso se arma con una lista blanca: estado,
 * líneas, totales, descuentos y cómo se entrega. Nunca el documento, el
 * celular, el correo ni la dirección del cliente; tampoco notas internas, ids
 * de pago ni la clave de retiro de la agencia (solo si existe: el negocio la
 * da por WhatsApp, donde el bot verifica el celular del destinatario).
 *
 * Antes la página inventaba "Entrega estimada 20-30 min" y "Delivery Gratis"
 * también en pedidos de recojo: ahora cada dato sale del pedido y de la
 * configuración de la tienda.
 */
import { NOMBRE_COURIER, esCourierTienda } from './envio-agencia';

export type TipoEntregaPublica = 'RECOJO' | 'DOMICILIO' | 'AGENCIA';

/**
 * Por qué un envío salió en S/ 0:
 *  - CUPON: un cupón de envío gratis;
 *  - UMBRAL: la compra alcanzó el "envío gratis desde S/ X";
 *  - A_COORDINAR: el negocio coordina el envío aparte (no es gratis);
 *  - SIN_COSTO: la tienda no cobra envío (costo fijo en 0).
 */
export type MotivoEnvioSinCosto = 'CUPON' | 'UMBRAL' | 'A_COORDINAR' | 'SIN_COSTO';

export interface EntregaPublica {
  tipo: TipoEntregaPublica;
  costo: number;
  motivoSinCosto: MotivoEnvioSinCosto | null;
  /** Umbral de envío gratis vigente, solo cuando el motivo es UMBRAL. */
  envioGratisDesde: number | null;
  /** Minutos de preparación configurados; null si el negocio no puso. */
  tiempoPreparacionMin: number | null;
  recojo: { lugar: string | null; direccion: string | null; horario: string | null } | null;
  agencia: {
    courier: string | null;
    agencia: string | null;
    numeroOrden: string | null;
    tieneClave: boolean;
    estado: string | null;
  } | null;
}

export interface PromocionPublica {
  nombre: string;
  descuento: number;
}

/** Datos que se leen de la base para armar el seguimiento. */
export interface PedidoParaSeguimiento {
  codigoSeguimiento: string;
  estado: string;
  estadoEntrega: string | null;
  estadoEnvio?: string | null;
  tipoEntrega: string;
  creadoEn: Date;
  actualizadoEn?: Date | null;
  clienteNombre?: string | null;
  subtotal: unknown;
  igv: unknown;
  total: unknown;
  costoEnvio: unknown;
  descuentoCupon?: unknown;
  cuponCodigo?: string | null;
  cupon?: { tipo: string } | null;
  descuentoPromociones?: unknown;
  promocionesAplicadas?: unknown;
  /** Lo pagado con gift card (medio de pago, no descuento). */
  montoGiftCard?: unknown;
  /** Puntos de fidelidad: canjeados (descuento) y ganados al entregarse. */
  puntosCanjeados?: number | null;
  descuentoPuntos?: unknown;
  puntosGanados?: number | null;
  /** Compra recurrente (tienda/recurrentes): descuento por suscribirse. */
  descuentoRecurrente?: unknown;
  compraRecurrenteId?: number | null;
  numeroTracking?: string | null;
  agenciaEnvio?: string | null;
  envioCourier?: string | null;
  envioAgenciaNombre?: string | null;
  items: Array<{
    id: number;
    productoId: number;
    cantidad: number;
    precioUnit: unknown;
    subtotal: unknown;
    descuentoPromocion?: unknown;
    esPreventa?: boolean | null;
    esCombo?: boolean | null;
    observacion?: string | null;
    producto: { descripcion: string; imagenUrl: string | null } | null;
  }>;
  empresa: {
    nombreComercial?: string | null;
    razonSocial?: string | null;
    whatsappTienda?: string | null;
    direccionRecojo?: string | null;
    horarioAtencion?: string | null;
    envioACoordinar?: boolean | null;
    costoEnvioFijo?: unknown;
    envioGratisDesdeSoles?: unknown;
    tiempoPreparacionMin?: number | null;
  } | null;
  sede?: { nombre: string; direccion: string | null } | null;
  historialEstados: Array<{
    estadoAnterior: string | null;
    estadoNuevo: string;
    creadoEn: Date;
    notas: string | null;
  }>;
}

/** Envío por agencia ya despachado (EnvioDespacho del comprobante). */
export interface DespachoParaSeguimiento {
  estado?: string | null;
  transportista?: string | null;
  agenciaDestino?: string | null;
  nroOrden?: string | null;
  codigoGuia?: string | null;
  claveEnvio?: string | null;
}

const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

const texto = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s || null;
};

function motivoSinCosto(p: PedidoParaSeguimiento): {
  motivo: MotivoEnvioSinCosto | null;
  umbral: number | null;
} {
  if (p.tipoEntrega !== 'ENVIO' || num(p.costoEnvio) > 0) {
    return { motivo: null, umbral: null };
  }
  if (p.cupon?.tipo === 'ENVIO_GRATIS') return { motivo: 'CUPON', umbral: null };
  const e = p.empresa;
  if (e?.envioACoordinar) return { motivo: 'A_COORDINAR', umbral: null };
  const umbral = num(e?.envioGratisDesdeSoles);
  if (umbral > 0 && num(p.subtotal) >= umbral) return { motivo: 'UMBRAL', umbral };
  return { motivo: 'SIN_COSTO', umbral: null };
}

/**
 * Las notas del historial son internas ("Pagado: S/ …", "Repartidor ID: …",
 * el id del pago de Mercado Pago, la serie del comprobante). La página solo
 * usa el tramo "Entrega: ESTADO" para fechar la línea de tiempo: es lo único
 * que sale.
 */
export function notaPublicaHistorial(notas: string | null | undefined): string | null {
  const m = /(?:^|·\s*)Entrega:\s*([A-Z_]+)/.exec(notas ?? '');
  return m ? `Entrega: ${m[1]}` : null;
}

function promociones(raw: unknown): PromocionPublica[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((a) => ({
      nombre: texto((a as { nombre?: unknown })?.nombre) ?? 'Promoción',
      descuento: num((a as { descuento?: unknown })?.descuento),
    }))
    .filter((a) => a.descuento > 0);
}

export function entregaPublica(
  p: PedidoParaSeguimiento,
  despacho: DespachoParaSeguimiento | null,
): EntregaPublica {
  const courier = esCourierTienda(p.envioCourier)
    ? NOMBRE_COURIER[p.envioCourier]
    : texto(despacho?.transportista);
  const esAgencia =
    p.tipoEntrega === 'ENVIO' && (!!p.envioCourier || !!texto(despacho?.agenciaDestino));
  const tipo: TipoEntregaPublica =
    p.tipoEntrega !== 'ENVIO' ? 'RECOJO' : esAgencia ? 'AGENCIA' : 'DOMICILIO';
  const { motivo, umbral } = motivoSinCosto(p);
  const minutos = Number(p.empresa?.tiempoPreparacionMin);
  return {
    tipo,
    costo: num(p.costoEnvio),
    motivoSinCosto: motivo,
    envioGratisDesde: umbral,
    tiempoPreparacionMin: Number.isInteger(minutos) && minutos > 0 ? minutos : null,
    recojo:
      tipo === 'RECOJO'
        ? {
            lugar: texto(p.sede?.nombre),
            // Dirección de la tienda (pública), nunca la del cliente.
            direccion: texto(p.sede?.direccion) ?? texto(p.empresa?.direccionRecojo),
            horario: texto(p.empresa?.horarioAtencion),
          }
        : null,
    agencia:
      tipo === 'AGENCIA'
        ? {
            courier,
            agencia: texto(p.envioAgenciaNombre) ?? texto(despacho?.agenciaDestino),
            numeroOrden: texto(despacho?.nroOrden) ?? texto(despacho?.codigoGuia) ?? texto(p.numeroTracking),
            tieneClave: !!texto(despacho?.claveEnvio),
            estado: texto(despacho?.estado),
          }
        : null,
  };
}

export function seguimientoPublico(
  p: PedidoParaSeguimiento,
  despacho: DespachoParaSeguimiento | null,
) {
  const e = p.empresa;
  return {
    codigoSeguimiento: p.codigoSeguimiento,
    estado: p.estado,
    estadoEntrega: p.estadoEntrega,
    estadoEnvio: p.estadoEnvio ?? null,
    tipoEntrega: p.tipoEntrega,
    creadoEn: p.creadoEn,
    actualizadoEn: p.actualizadoEn ?? null,
    // Solo el nombre de pila: basta para saludar y no identifica a nadie.
    clienteNombre: texto(p.clienteNombre)?.split(/\s+/)[0] ?? null,
    subtotal: num(p.subtotal),
    igv: num(p.igv),
    total: num(p.total),
    costoEnvio: num(p.costoEnvio),
    descuentoCupon: num(p.descuentoCupon),
    cuponCodigo: num(p.descuentoCupon) > 0 || p.cupon?.tipo === 'ENVIO_GRATIS' ? texto(p.cuponCodigo) : null,
    descuentoPromociones: num(p.descuentoPromociones),
    promociones: promociones(p.promocionesAplicadas),
    montoGiftCard: num(p.montoGiftCard),
    puntosCanjeados: num(p.puntosCanjeados),
    descuentoPuntos: num(p.descuentoPuntos),
    puntosGanados: num(p.puntosGanados),
    descuentoRecurrente: num(p.descuentoRecurrente),
    esRecurrente: p.compraRecurrenteId != null,
    numeroTracking: texto(p.numeroTracking),
    entrega: entregaPublica(p, despacho),
    items: p.items.map((i) => ({
      id: i.id,
      productoId: i.productoId,
      cantidad: i.cantidad,
      precioUnit: num(i.precioUnit),
      subtotal: num(i.subtotal),
      descuentoPromocion: num(i.descuentoPromocion),
      esPreventa: !!i.esPreventa,
      esCombo: !!i.esCombo,
      observacion: texto(i.observacion),
      producto: i.producto
        ? { descripcion: i.producto.descripcion, imagenUrl: i.producto.imagenUrl }
        : null,
    })),
    empresa: e
      ? {
          nombreComercial: e.nombreComercial ?? null,
          razonSocial: e.razonSocial ?? null,
          whatsappTienda: e.whatsappTienda ?? null,
          direccionRecojo: e.direccionRecojo ?? null,
          envioACoordinar: !!e.envioACoordinar,
        }
      : null,
    sede: p.sede ? { nombre: p.sede.nombre, direccion: p.sede.direccion } : null,
    historialEstados: p.historialEstados.map((h) => ({
      estadoAnterior: h.estadoAnterior,
      estadoNuevo: h.estadoNuevo,
      creadoEn: h.creadoEn,
      notas: notaPublicaHistorial(h.notas),
    })),
  };
}
