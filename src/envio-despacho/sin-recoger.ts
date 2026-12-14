/**
 * Paquetes que esperan en la agencia y el cliente no recoge (pedido 02-12:
 * "si un cliente lleva 10, 15 días o un mes sin recoger, ¿cómo veo cuántos
 * son y pido el retorno?").
 *
 * Shalom no deja pedir el retorno ni cambiar el destino desde otro sistema
 * (Mathyu solo crea guías, rastrea e imprime), así que el sistema arma la lista
 * con lo que hace falta para pedirlo en la agencia o en pro.shalom.pe, y
 * después se marca como devuelto.
 *
 * Todo lo que decide va acá, puro, para probarlo sin base.
 */

/** Fecha (yyyy-mm-dd) en Lima. */
const diaLima = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(d);

/**
 * Lo que falta pagar para retirarlo. El saldo del comprobante manda; si no
 * hay, el monto contra entrega del despacho.
 */
function saldoParaRetirar(saldo: unknown, montoCOD: unknown): number {
  const s = Number(saldo ?? 0);
  if (Number.isFinite(s) && s > 0.009) return Math.round(s * 100) / 100;
  const m = Number(montoCOD ?? 0);
  return Number.isFinite(m) && m > 0.009 ? Math.round(m * 100) / 100 : 0;
}

/** Amarillo desde 7 días en la agencia, rojo desde 15 (pedido 02-12). */
export const DIAS_AVISO = 7;
export const DIAS_LIMITE = 15;

export type NivelSinRecoger = 'reciente' | 'aviso' | 'vencido';

/** Estados en que el paquete ya está en la agencia esperando al cliente. */
export const ESTADOS_EN_AGENCIA = ['EN_AGENCIA', 'EN_DESTINO'] as const;

/**
 * Cuándo llegó: la última vez que el historial pasó a EN_AGENCIA o EN_DESTINO
 * (el rastreo marca uno u otro según el courier; a mano también se usa
 * "Llegó a destino"). Sin historial, la última actualización del despacho.
 */
export function llegadaAlDestino(historial: unknown, respaldo: Date): Date {
  const filas = Array.isArray(historial) ? (historial as { estado?: string; fecha?: string }[]) : [];
  for (let i = filas.length - 1; i >= 0; i--) {
    const f = filas[i];
    if ((ESTADOS_EN_AGENCIA as readonly string[]).includes(String(f?.estado)) && f?.fecha) {
      const d = new Date(f.fecha);
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  return respaldo;
}

/** Días de calendario en Lima entre la llegada y hoy (llegó hoy = 0). */
export function diasEnAgencia(llegada: Date, ahora: Date): number {
  const a = Date.parse(diaLima(llegada));
  const b = Date.parse(diaLima(ahora));
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

export function nivelSinRecoger(dias: number): NivelSinRecoger {
  if (dias >= DIAS_LIMITE) return 'vencido';
  if (dias >= DIAS_AVISO) return 'aviso';
  return 'reciente';
}

/** Nombre del courier para la lista (el transportista se guarda en clave). */
export function courierDe(transportista: string | null | undefined): string {
  const t = String(transportista ?? '').toUpperCase();
  if (t.includes('SHALOM')) return 'Shalom';
  if (t.includes('OLVA')) return 'Olva';
  return 'Otra agencia';
}

export interface DespachoEnAgencia {
  comprobanteId: number;
  transportista: string | null;
  agenciaTransporte: string | null;
  agenciaDestino: string | null;
  nroOrden: string | null;
  claveOrden: string | null;
  codigoGuia: string | null;
  celularDest: string | null;
  montoCOD: unknown;
  historial: unknown;
  actualizadoEn: Date;
  comprobante: {
    serie: string;
    correlativo: number;
    saldo: unknown;
    cliente: { nombre: string | null; nroDoc?: string | null; telefono: string | null } | null;
  };
}

export interface PaqueteSinRecoger {
  comprobanteId: number;
  documento: string;
  cliente: string;
  documentoCliente: string | null;
  celular: string | null;
  courier: string;
  agencia: string | null;
  nroOrden: string | null;
  clave: string | null;
  saldo: number;
  llegadaEn: string;
  dias: number;
  nivel: NivelSinRecoger;
}

export function aPaquete(d: DespachoEnAgencia, ahora: Date): PaqueteSinRecoger {
  const llegada = llegadaAlDestino(d.historial, d.actualizadoEn);
  const dias = diasEnAgencia(llegada, ahora);
  const c = d.comprobante;
  return {
    comprobanteId: d.comprobanteId,
    documento: `${c.serie}-${String(c.correlativo).padStart(8, '0')}`,
    cliente: c.cliente?.nombre?.trim() || 'Cliente',
    documentoCliente: c.cliente?.nroDoc ?? null,
    celular: d.celularDest || c.cliente?.telefono || null,
    courier: d.agenciaTransporte?.trim() || courierDe(d.transportista),
    agencia: d.agenciaDestino,
    nroOrden: d.nroOrden || d.codigoGuia,
    clave: d.claveOrden,
    saldo: saldoParaRetirar(c.saldo, d.montoCOD),
    llegadaEn: llegada.toISOString(),
    dias,
    nivel: nivelSinRecoger(dias),
  };
}

/** Los que más esperan, primero. */
export function ordenarSinRecoger(lista: PaqueteSinRecoger[]): PaqueteSinRecoger[] {
  return [...lista].sort((a, b) => b.dias - a.dias || a.documento.localeCompare(b.documento));
}

export function resumenSinRecoger(lista: PaqueteSinRecoger[]) {
  return {
    total: lista.length,
    aviso: lista.filter((p) => p.nivel === 'aviso').length,
    vencidos: lista.filter((p) => p.nivel === 'vencido').length,
    diasAviso: DIAS_AVISO,
    diasLimite: DIAS_LIMITE,
  };
}
