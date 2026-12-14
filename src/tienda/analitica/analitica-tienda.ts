/**
 * Reglas puras de la analítica de la tienda (tienda/analitica).
 *
 * El navegador manda eventos anónimos del embudo (visita, ver producto,
 * agregar al carrito, iniciar checkout); la compra sale de los pedidos. Todo
 * se cuenta por visitante único (un id al azar del navegador), no por clics.
 */

export const TIPOS_EVENTO = ['VISITA', 'VER_PRODUCTO', 'AGREGAR_CARRITO', 'INICIAR_CHECKOUT'] as const;
export type TipoEvento = (typeof TIPOS_EVENTO)[number];

export const ORIGENES = ['facebook', 'instagram', 'google', 'tiktok', 'whatsapp', 'directo', 'otro'] as const;
export type Origen = (typeof ORIGENES)[number];

export const MAX_EVENTOS_POR_ENVIO = 25;
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export const normalizarOrigen = (v: unknown): Origen => {
  const s = String(v ?? '').trim().toLowerCase();
  return (ORIGENES as readonly string[]).includes(s) ? (s as Origen) : 'otro';
};

export interface EventoEntrante {
  tipo: TipoEvento;
  visitanteId: string;
  sesionId: string;
  productoId: number | null;
  origen: Origen;
  dispositivo: 'MOVIL' | 'ESCRITORIO';
  clave: string;
}

/**
 * Valida y normaliza lo que manda el navegador. Lo que no cuadra se
 * descarta (no se rechaza el lote: es analítica, no un pedido). Dentro del
 * lote, el mismo paso de la misma sesión va una sola vez.
 */
export function limpiarEventos(crudos: unknown): EventoEntrante[] {
  if (!Array.isArray(crudos)) return [];
  const vistos = new Set<string>();
  const salida: EventoEntrante[] = [];
  for (const x of crudos.slice(0, MAX_EVENTOS_POR_ENVIO)) {
    const e = (x ?? {}) as Record<string, unknown>;
    const tipo = String(e.tipo ?? '') as TipoEvento;
    if (!TIPOS_EVENTO.includes(tipo)) continue;
    const visitanteId = String(e.visitanteId ?? '');
    const sesionId = String(e.sesionId ?? '');
    if (!ID_RE.test(visitanteId) || !ID_RE.test(sesionId)) continue;
    const pid = Number(e.productoId);
    const productoId = tipo === 'VER_PRODUCTO' || tipo === 'AGREGAR_CARRITO' ? (Number.isInteger(pid) && pid > 0 ? pid : null) : null;
    if ((tipo === 'VER_PRODUCTO' || tipo === 'AGREGAR_CARRITO') && !productoId) continue;
    const clave = `${sesionId}:${tipo}:${productoId ?? ''}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    salida.push({
      tipo,
      visitanteId,
      sesionId,
      productoId,
      origen: normalizarOrigen(e.origen),
      dispositivo: e.dispositivo === 'MOVIL' ? 'MOVIL' : 'ESCRITORIO',
      clave,
    });
  }
  return salida;
}

const DIA_MS = 86_400_000;
const LIMA_MS = 5 * 3_600_000;

/** AAAA-MM-DD de Lima de un instante. */
export const diaLima = (d: Date) => new Date(d.getTime() - LIMA_MS).toISOString().slice(0, 10);

/**
 * Rango de fechas de Lima (inclusive) → instantes [desde, hasta). Sin fechas:
 * los últimos 30 días hasta hoy. Máximo un año.
 */
export function rangoLima(desde: string | undefined, hasta: string | undefined, ahora = new Date()): { desde: Date; hasta: Date; dias: number } {
  const ok = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  const fin = ok(hasta) ?? diaLima(ahora);
  const ini = ok(desde) ?? diaLima(new Date(new Date(`${fin}T12:00:00Z`).getTime() - 29 * DIA_MS));
  let d = new Date(`${ini}T05:00:00Z`);
  const h = new Date(new Date(`${fin}T05:00:00Z`).getTime() + DIA_MS);
  if (d >= h) d = new Date(h.getTime() - DIA_MS);
  if (h.getTime() - d.getTime() > 366 * DIA_MS) d = new Date(h.getTime() - 366 * DIA_MS);
  return { desde: d, hasta: h, dias: Math.round((h.getTime() - d.getTime()) / DIA_MS) };
}

/** El mes en curso de Lima → instantes [1.º del mes, 1.º del siguiente). */
export function rangoMesLima(ahora = new Date()): { desde: Date; hasta: Date } {
  const [a, m] = diaLima(ahora).split('-').map(Number);
  const desde = new Date(Date.UTC(a, m - 1, 1) + LIMA_MS);
  const hasta = new Date(Date.UTC(a, m, 1) + LIMA_MS);
  return { desde, hasta };
}

/** Los días del rango (Lima), para rellenar con ceros los que no tuvieron nada. */
export function diasDelRango(desde: Date, hasta: Date): string[] {
  const dias: string[] = [];
  for (let t = desde.getTime(); t < hasta.getTime(); t += DIA_MS) dias.push(diaLima(new Date(t)));
  return dias;
}

/** % con un decimal; 0 si no hay base. */
export const tasa = (parte: number, base: number) => (base > 0 ? Math.round((parte / base) * 1000) / 10 : 0);
