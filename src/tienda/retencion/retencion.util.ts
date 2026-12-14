/**
 * Reglas puras de la retención de la tienda (sin Prisma ni Nest): normalizar
 * contactos, códigos de un solo uso, tokens firmados y el horario de Lima.
 * Todo lo que decide seguridad vive aquí para poder probarlo sin base.
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

// ── Contactos ───────────────────────────────────────────────────────────────

/**
 * Celular peruano: los últimos 9 dígitos y tienen que empezar en 9. Acepta
 * "+51 987 654 321", "51987654321", "0051…" o "987-654-321" (igual que el
 * checkout, utils/celularPeru.ts). Null si no es un celular.
 */
export function normalizarCelularPe(v: unknown): string | null {
  let d = String(v ?? '').replace(/\D/g, '');
  if (d.length === 13 && d.startsWith('0051')) d = d.slice(4);
  if (d.length !== 9 && !(d.length === 11 && d.startsWith('51'))) return null;
  const nueve = d.slice(-9);
  return /^9\d{8}$/.test(nueve) ? nueve : null;
}

/** Celular para WhatsApp (con código de país). */
export const celularWhatsapp = (nueve: string) => `51${nueve}`;

/** Formas en que el mismo celular puede estar guardado (LeadBajaAvisos usa el `from` de WhatsApp). */
export const variantesCelular = (nueve: string) => [nueve, `51${nueve}`, `+51${nueve}`];

const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

export function normalizarEmail(v: unknown): string | null {
  const e = String(v ?? '').trim().toLowerCase();
  if (e.length > 254 || !EMAIL.test(e)) return null;
  return e;
}

export type Canal = 'WHATSAPP' | 'EMAIL';

/** A qué canal va un destino escrito por el comprador (celular o correo). */
export function destinoDe(v: unknown): { canal: Canal; destino: string } | null {
  const texto = String(v ?? '').trim();
  if (texto.includes('@')) {
    const email = normalizarEmail(texto);
    return email ? { canal: 'EMAIL', destino: email } : null;
  }
  const cel = normalizarCelularPe(texto);
  return cel ? { canal: 'WHATSAPP', destino: cel } : null;
}

/** "diego@gmail.com" → "di***@gmail.com"; "987654321" → "*** *** 321". */
export function enmascararDestino(canal: Canal, destino: string): string {
  if (canal === 'EMAIL') {
    const [u, d] = destino.split('@');
    return `${u.slice(0, 2)}***@${d}`;
  }
  return `*** *** ${destino.slice(-3)}`;
}

// ── Secretos y firmas ───────────────────────────────────────────────────────

/**
 * Clave propia de cada uso, derivada del JWT_SECRET con HMAC. El token del
 * comprador NO se firma con la clave del personal: aunque alguien lo pegara
 * en `Authorization`, la estrategia del personal no lo validaría.
 */
export function claveDerivada(proposito: string, env: NodeJS.ProcessEnv = process.env): Buffer {
  const base = env.JWT_SECRET || 'dev-only-falconext-jwt-secret-change-me';
  return createHmac('sha256', base).update(`falconext:retencion:${proposito}:v1`).digest();
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

function firmar(proposito: string, texto: string, env?: NodeJS.ProcessEnv): string {
  return createHmac('sha256', claveDerivada(proposito, env)).update(texto).digest('base64url');
}

function igualSeguro(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export const hashSha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/** Hash de la IP para el límite: no se guarda la IP del comprador. */
export const hashIp = (ip: string, env?: NodeJS.ProcessEnv) =>
  createHmac('sha256', claveDerivada('ip', env)).update(ip).digest('hex').slice(0, 32);

/** Token opaco (el navegador lo guarda; en la base va su hash). */
export const tokenAleatorio = () => randomBytes(24).toString('base64url');

// ── Código de un solo uso ───────────────────────────────────────────────────

export const OTP_MINUTOS = 10;
export const OTP_INTENTOS = 5;
/** Códigos por destino: 3 cada 15 min y 8 por día. */
export const OTP_POR_DESTINO_15MIN = 3;
export const OTP_POR_DESTINO_DIA = 8;
/** Códigos pedidos desde una IP (todas las tiendas): 10 cada 15 min. */
export const OTP_POR_IP_15MIN = 10;

/** 6 dígitos con el generador criptográfico (nunca Math.random). */
export const generarCodigo = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** El hash ata el código a su fila: el mismo código en otra fila no sirve. */
export const hashCodigo = (codigoId: number, codigo: string, env?: NodeJS.ProcessEnv) =>
  firmar('otp', `${codigoId}:${codigo}`, env);

export type MotivoCodigo = 'VALIDO' | 'INCORRECTO' | 'VENCIDO' | 'AGOTADO' | 'USADO';

export interface CodigoGuardado {
  id: number;
  codigoHash: string;
  intentos: number;
  expiraEn: Date;
  usadoEn: Date | null;
}

/**
 * ¿El código escrito abre esta fila? El orden importa: uno usado, vencido o
 * agotado no se compara (no se le da al atacante un oráculo) y el intento
 * fallido lo suma quien llama.
 */
export function evaluarCodigo(
  fila: CodigoGuardado,
  escrito: unknown,
  ahora: Date,
  env?: NodeJS.ProcessEnv,
): MotivoCodigo {
  if (fila.usadoEn) return 'USADO';
  if (fila.expiraEn.getTime() <= ahora.getTime()) return 'VENCIDO';
  if (fila.intentos >= OTP_INTENTOS) return 'AGOTADO';
  const limpio = String(escrito ?? '').replace(/\D/g, '');
  if (limpio.length !== 6) return 'INCORRECTO';
  return igualSeguro(hashCodigo(fila.id, limpio, env), fila.codigoHash) ? 'VALIDO' : 'INCORRECTO';
}

// ── Sesión del comprador ────────────────────────────────────────────────────

export const SESION_DIAS = 30;
const TIPO_SESION = 'cliente_tienda';

export interface SesionCliente {
  typ: typeof TIPO_SESION;
  /** empresa (tienda) */
  e: number;
  /** ClienteTienda.id */
  c: number;
  /** sesionVersion al emitir */
  v: number;
  /** vence (segundos epoch) */
  exp: number;
}

export function emitirSesion(
  empresaId: number,
  clienteId: number,
  version: number,
  ahora = new Date(),
  env?: NodeJS.ProcessEnv,
): string {
  const payload: SesionCliente = {
    typ: TIPO_SESION,
    e: empresaId,
    c: clienteId,
    v: version,
    exp: Math.floor(ahora.getTime() / 1000) + SESION_DIAS * 86400,
  };
  const cuerpo = b64url(JSON.stringify(payload));
  return `ct1.${cuerpo}.${firmar('sesion', cuerpo, env)}`;
}

/** Null si la firma no cuadra, venció o no es un token de comprador. */
export function leerSesion(token: unknown, ahora = new Date(), env?: NodeJS.ProcessEnv): SesionCliente | null {
  if (typeof token !== 'string' || token.length > 600) return null;
  const partes = token.split('.');
  if (partes.length !== 3 || partes[0] !== 'ct1') return null;
  const [, cuerpo, firma] = partes;
  if (!igualSeguro(firmar('sesion', cuerpo, env), firma)) return null;
  try {
    const p = JSON.parse(Buffer.from(cuerpo, 'base64url').toString('utf8')) as Partial<SesionCliente>;
    if (p.typ !== TIPO_SESION) return null;
    if (![p.e, p.c, p.v, p.exp].every((n) => Number.isInteger(n))) return null;
    if ((p.exp as number) * 1000 <= ahora.getTime()) return null;
    return p as SesionCliente;
  } catch {
    return null;
  }
}

// ── Enlaces firmados (recuperar carrito, darse de baja) ─────────────────────

export type PropositoEnlace = 'recuperar' | 'baja';
/** Los enlaces del recordatorio sirven 14 días. */
export const ENLACE_DIAS = 14;

export function firmarEnlace(proposito: PropositoEnlace, carritoId: number, empresaId: number, creado: Date, env?: NodeJS.ProcessEnv): string {
  const exp = Math.floor(creado.getTime() / 1000) + ENLACE_DIAS * 86400;
  const cuerpo = `${carritoId.toString(36)}-${exp.toString(36)}`;
  const firma = firmar(`enlace:${proposito}`, `${cuerpo}:${empresaId}`, env).slice(0, 27);
  return `${cuerpo}.${firma}`;
}

/** Id del carrito si el enlace es de esa tienda, ese propósito y no venció. */
export function leerEnlace(
  proposito: PropositoEnlace,
  token: unknown,
  empresaId: number,
  ahora = new Date(),
  env?: NodeJS.ProcessEnv,
): number | null {
  if (typeof token !== 'string' || token.length > 80) return null;
  const m = /^([0-9a-z]{1,12})-([0-9a-z]{1,10})\.([A-Za-z0-9_-]{27})$/.exec(token);
  if (!m) return null;
  const [, idB36, expB36, firma] = m;
  const esperada = firmar(`enlace:${proposito}`, `${idB36}-${expB36}:${empresaId}`, env).slice(0, 27);
  if (!igualSeguro(esperada, firma)) return null;
  if (parseInt(expB36, 36) * 1000 <= ahora.getTime()) return null;
  const id = parseInt(idB36, 36);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// ── Horario de Lima ─────────────────────────────────────────────────────────

/** Perú no tiene horario de verano: Lima es UTC−5 todo el año. */
const OFFSET_LIMA_MS = -5 * 3600_000;
/** Se escribe a clientes de 9:00 a 20:59 (hora de Lima). */
export const HORA_INICIO_ENVIO = 9;
export const HORA_FIN_ENVIO = 21;

export const horaLima = (d: Date) => new Date(d.getTime() + OFFSET_LIMA_MS).getUTCHours();

export const enHorarioDeEnvio = (d: Date) => {
  const h = horaLima(d);
  return h >= HORA_INICIO_ENVIO && h < HORA_FIN_ENVIO;
};

// ── Recordatorios de carrito ────────────────────────────────────────────────

export const HORAS_MIN = 1;
export const HORAS_MAX = 48;
export const HORAS_DEFECTO = 2;
export const HORAS_SEGUNDO = 24;
/** Sin compra en 7 días el carrito vence. */
export const DIAS_VENCE = 7;

export interface CarritoParaJob {
  estado: 'PENDIENTE' | 'RECORDADO';
  recordatorios: number;
  actividadEn: Date;
  ultimoRecordatorioEn: Date | null;
}

export interface ConfigCarrito {
  carritoHoras: number;
  carritoSegundo: boolean;
}

export type AccionCarrito = 'ESPERAR' | 'RECORDAR' | 'VENCER';

/**
 * Qué toca con un carrito ahora. Máximo 2 recordatorios: el primero a las X
 * horas sin actividad y, si la tienda lo activó, otro a las 24 h (y al menos
 * 12 h después del primero). Fuera del horario de envío se espera: el
 * recordatorio sale al abrir la ventana del día siguiente.
 */
export function accionCarrito(c: CarritoParaJob, cfg: ConfigCarrito, ahora: Date): AccionCarrito {
  const sinActividadMs = ahora.getTime() - c.actividadEn.getTime();
  if (sinActividadMs >= DIAS_VENCE * 86400_000) return 'VENCER';
  const horas = Math.min(HORAS_MAX, Math.max(HORAS_MIN, Math.floor(cfg.carritoHoras || HORAS_DEFECTO)));
  let toca = false;
  if (c.recordatorios === 0) toca = sinActividadMs >= horas * 3600_000;
  else if (c.recordatorios === 1 && cfg.carritoSegundo) {
    const desdeUltimo = c.ultimoRecordatorioEn ? ahora.getTime() - c.ultimoRecordatorioEn.getTime() : Infinity;
    toca = sinActividadMs >= HORAS_SEGUNDO * 3600_000 && desdeUltimo >= 12 * 3600_000;
  }
  if (!toca) return 'ESPERAR';
  return enHorarioDeEnvio(ahora) ? 'RECORDAR' : 'ESPERAR';
}

// ── Líneas del carrito ──────────────────────────────────────────────────────

export const MAX_LINEAS = 50;

export interface LineaGuardada {
  productoId: number;
  cantidad: number;
  varianteId?: number;
  presentacionCodigo?: string;
  descripcion: string;
  precioUnitario: number;
  imagenUrl?: string;
}

const enteroPositivo = (v: unknown, max: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= max ? n : null;
};

/**
 * Lo que manda el navegador, reducido a lo necesario para volver a armar el
 * carrito. Lo demás (modificadores, campos de la plantilla) se descarta: el
 * precio y el stock los vuelve a decidir el servidor al comprar.
 */
export function sanearLineas(crudas: unknown): LineaGuardada[] {
  if (!Array.isArray(crudas)) return [];
  const salida: LineaGuardada[] = [];
  for (const l of crudas.slice(0, MAX_LINEAS)) {
    if (!l || typeof l !== 'object') continue;
    const r = l as Record<string, unknown>;
    const productoId = enteroPositivo(r.productoId ?? r.id, 2_147_483_647);
    const cantidad = enteroPositivo(r.cantidad ?? 1, 999);
    if (!productoId || !cantidad) continue;
    const varianteId = enteroPositivo(r.varianteId, 2_147_483_647) ?? undefined;
    const presentacion = typeof r.presentacionCodigo === 'string' ? r.presentacionCodigo.trim().slice(0, 40) : '';
    const img = typeof r.imagenUrl === 'string' && /^https?:\/\//i.test(r.imagenUrl) ? r.imagenUrl.slice(0, 500) : undefined;
    const precio = Number(r.precioUnitario);
    salida.push({
      productoId,
      cantidad,
      ...(varianteId ? { varianteId } : {}),
      ...(presentacion ? { presentacionCodigo: presentacion } : {}),
      descripcion: String(r.descripcion ?? 'Producto').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 160) || 'Producto',
      precioUnitario: Number.isFinite(precio) && precio >= 0 ? Math.round(precio * 100) / 100 : 0,
      ...(img ? { imagenUrl: img } : {}),
    });
  }
  return salida;
}

/** Texto del aviso. Va en primera persona de la tienda y siempre con la baja. */
export function mensajeRecordatorio(p: {
  tienda: string;
  nombre?: string | null;
  productos: string[];
  enlace: string;
  enlaceBaja: string;
  cupon?: { codigo: string; texto: string } | null;
  canal: Canal;
  segundo: boolean;
}): string {
  const hola = p.nombre?.trim() ? `Hola ${p.nombre.trim().split(/\s+/)[0]}` : 'Hola';
  const lista = p.productos.slice(0, 3).join(', ') + (p.productos.length > 3 ? ` y ${p.productos.length - 3} más` : '');
  const lineas = [
    p.segundo
      ? `${hola}, tu carrito en ${p.tienda} sigue guardado (${lista}).`
      : `${hola}, dejaste productos en tu carrito de ${p.tienda}: ${lista}.`,
    `Termina tu compra aquí: ${p.enlace}`,
  ];
  if (p.cupon) lineas.push(`Usa el código ${p.cupon.codigo} (${p.cupon.texto}).`);
  lineas.push(
    p.canal === 'WHATSAPP'
      ? `Si no quieres más avisos, responde BAJA o entra a ${p.enlaceBaja}`
      : `Si no quieres más avisos, entra a ${p.enlaceBaja}`,
  );
  return lineas.join('\n');
}
