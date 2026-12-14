/**
 * Fotos del despacho obligatorias (PUNTO FERRETERO 10-12, opción de la empresa
 * `fotosDespachoObligatorias`, apagada por defecto).
 *
 * El almacén lleva el paquete a la agencia y ahí mismo sube las fotos: sin al
 * menos una foto "antes del despacho", un envío por agencia (Shalom, Olva u
 * otra agencia) no pasa de Preparando/Confirmado a En camino, En agencia, En
 * destino ni Entregado. Solo frena el cambio que hace una persona: el rastreo
 * automático de Shalom/Olva no pasa por aquí. El reparto propio no se toca.
 *
 * Cuando el almacén sube las fotos, la vendedora de la venta recibe un aviso y
 * las ve en el detalle de su venta.
 *
 * Sin Prisma, para probarlo entero.
 */

const ESTADOS_DE_SALIDA = new Set(['EN_CAMINO', 'EN_AGENCIA', 'EN_DESTINO', 'ENTREGADO']);
const ANTES_DE_SALIR = new Set(['PREPARANDO', 'CONFIRMADO']);

export const AVISO_FALTAN_FOTOS =
  'Sube al menos una foto del paquete antes de marcarlo como enviado (Trazabilidad → Fotos antes del despacho).';

/** Shalom, Olva u otra agencia: lo que el almacén lleva a una agencia. */
export function esEnvioPorAgencia(transportista: string | null | undefined): boolean {
  return /SHALOM|OLVA|AGENCIA/i.test(String(transportista ?? ''));
}

export function faltanFotosParaDespachar(p: {
  activa: boolean;
  estadoActual: string | null | undefined;
  nuevo: string | null | undefined;
  transportista: string | null | undefined;
  fotos: number;
}): boolean {
  if (!p.activa || !p.nuevo) return false;
  if (!ESTADOS_DE_SALIDA.has(String(p.nuevo).toUpperCase())) return false;
  // Un despacho nuevo nace en Preparando.
  const actual = p.estadoActual ? String(p.estadoActual).toUpperCase() : 'PREPARANDO';
  if (!ANTES_DE_SALIR.has(actual)) return false;
  if (!esEnvioPorAgencia(p.transportista)) return false;
  return !(p.fotos > 0);
}

/** El aviso a la vendedora cuando el almacén sube las fotos del paquete. */
export function avisoFotosParaVendedora(p: {
  documento: string;
  cliente?: string | null;
  fotos: number;
  quien?: string | null;
}): { titulo: string; mensaje: string } {
  const cliente = String(p.cliente ?? '').trim();
  const quien = String(p.quien ?? '').trim() || 'El almacén';
  const n = p.fotos === 1 ? '1 foto' : `${p.fotos} fotos`;
  return {
    titulo: `Fotos del despacho · ${p.documento}`,
    mensaje: `${quien} subió ${n} del paquete de ${p.documento}${cliente ? ` (${cliente})` : ''}. Míralas en el detalle de la venta.`,
  };
}
