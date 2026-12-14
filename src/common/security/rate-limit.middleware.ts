import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import { alertaDeBloqueo, avisarAlEquipo } from '../../alertas/alertas';

type Bucket = {
  count: number;
  resetAt: number;
};

const buckets = new Map<string, Bucket>();

const WINDOW_MS = 15 * 60 * 1000;
const CLEANUP_MS = 5 * 60 * 1000;
let lastCleanup = 0;

// Solo se protegen los endpoints de adivinación de credenciales.
// IMPORTANTE: /api/auth/refresh y /api/auth/select-sede NO se limitan a
// propósito: no son vectores de fuerza bruta y el auto-refresh del token en el
// frontend generaba falsos positivos que terminaban bloqueando a usuarios
// legítimos (y, si compartían IP/proxy, a varios a la vez).
const SENSITIVE_PATHS = [
  '/api/auth/login',
  '/api/auth/forgot-password',
  '/api/auth/reset-password',
];

// Libro de Reclamaciones público: cada hoja registra datos y dispara correos.
// Se cuentan todos los envíos (no solo los fallidos): 5 hojas por IP cada 15 min.
const LIBRO_RECLAMACIONES_RE =
  /^\/api\/public\/store\/[^/]+\/libro-reclamaciones\/?$/;
const LIBRO_RECLAMACIONES_REGLA = { limit: 5, onlyFailed: false };

// Pedir una devolución exige el celular del pedido: los intentos fallidos
// (celular que no coincide, pedido que no existe) se cuentan por IP.
const DEVOLUCION_RE = /^\/api\/public\/store\/[^/]+\/devoluciones\/?$/;
const DEVOLUCION_REGLA = { limit: 10, onlyFailed: true };

// Captura del pago en el checkout (pago-tienda.ts): cada una es una foto en
// S3; se cuentan todas las subidas por IP.
const VOUCHER_RE = /^\/api\/public\/store\/[^/]+\/voucher\/?$/;
const VOUCHER_REGLA = { limit: 10, onlyFailed: false };

// "Avísame cuando llegue": cada aviso es un WhatsApp futuro a un número que
// escribe cualquiera; se cuentan todos los envíos por IP.
const AVISAME_RE = /^\/api\/public\/store\/[^/]+\/products\/\d+\/avisame\/?$/;
const AVISAME_REGLA = { limit: 10, onlyFailed: false };

// Eventos de analítica: una sesión manda pocos lotes; esto frena a quien
// quiera inflar las métricas de una tienda desde una IP.
const EVENTOS_RE = /^\/api\/public\/store\/[^/]+\/eventos\/?$/;
const EVENTOS_REGLA = { limit: 120, onlyFailed: false };

// Compras recurrentes del comprador (suscribirse, cambiarla, pausar…): pide
// sesión, pero igual se frena a quien martillee desde una IP.
const RECURRENTES_RE = /^\/api\/public\/store\/[^/]+\/cuenta\/recurrentes(?:\/\d+(?:\/accion)?)?\/?$/;
const RECURRENTES_REGLA = { limit: 40, onlyFailed: false };

// Comprar gift cards en la tienda: cada compra avisa al negocio.
const COMPRA_GIFT_RE = /^\/api\/public\/store\/[^/]+\/gift-cards\/comprar\/?$/;
const COMPRA_GIFT_REGLA = { limit: 5, onlyFailed: false };

// Cupones de la tienda: contra la fuerza bruta de códigos. Solo cuentan los
// intentos con un código que no sirvió (validar responde 200 con
// `valido: false` y lo marca en `res.locals.cuponRechazado`; un pedido con
// cupón que falla responde >= 400). Por IP y para todas las tiendas juntas.
const CUPON_VALIDAR_RE = /^\/api\/public\/store\/[^/]+\/cupon\/validar\/?$/;
// Las gift cards comparten el límite: probar códigos de tarjeta es lo mismo.
const GIFT_CARD_CONSULTAR_RE = /^\/api\/public\/store\/[^/]+\/gift-card\/consultar\/?$/;
const PEDIDO_TIENDA_RE = /^\/api\/public\/store\/[^/]+\/orders\/?$/;
const CUPON_REGLA = { limit: 20, onlyFailed: true };

// Cotizar el carrito (promociones) acepta un cupón: con código, cuenta igual.
const COTIZAR_CARRITO_RE = /^\/api\/public\/store\/[^/]+\/carrito\/cotizar\/?$/;

function esIntentoDeCupon(req: Request, path: string): boolean {
  if (req.method !== 'POST') return false;
  if (CUPON_VALIDAR_RE.test(path) || GIFT_CARD_CONSULTAR_RE.test(path)) return true;
  if (!PEDIDO_TIENDA_RE.test(path) && !COTIZAR_CARRITO_RE.test(path)) return false;
  const body = req.body as { cuponCodigo?: unknown; cuponCodigos?: unknown; giftCardCodigos?: unknown } | undefined;
  if (Array.isArray(body?.giftCardCodigos) && body.giftCardCodigos.some((c) => typeof c === 'string' && c.trim().length > 0)) return true;
  const codigo = body?.cuponCodigo;
  if (typeof codigo === 'string' && codigo.trim().length > 0) return true;
  // Hasta dos cupones por pedido: con cualquiera, cuenta como intento.
  return Array.isArray(body?.cuponCodigos) && body.cuponCodigos.some((c) => typeof c === 'string' && c.trim().length > 0);
}

// Regla por ruta.
//  - onlyFailed=true  → SOLO cuentan los intentos FALLIDOS (status >= 400).
//    Un inicio de sesión correcto jamás incrementa el contador, así que un
//    usuario que funciona bien NUNCA se bloquea, por más veces que entre.
//  - onlyFailed=false → cuenta todos los intentos (p. ej. forgot-password,
//    que dispara envío de correos y conviene acotar aunque respondan 200).
function ruleFor(path: string): { limit: number; onlyFailed: boolean } {
  if (path.startsWith('/api/auth/login'))
    return { limit: 15, onlyFailed: true };
  if (path.startsWith('/api/auth/reset-password'))
    return { limit: 15, onlyFailed: true };
  // forgot-password
  return { limit: 15, onlyFailed: false };
}

// Tope por cuenta, además del de IP: frena probar claves de un mismo correo desde
// muchas IP. Alto a propósito y solo con 401: un usuario que se equivoca no llega,
// y aun bajo ataque solo se detiene esa cuenta, nunca a los demás.
const LOGIN_POR_CUENTA_LIMITE = 30;

function claveDeCuenta(req: Request): string | null {
  if (req.method !== 'POST' || !(req.path || '').startsWith('/api/auth/login'))
    return null;
  const email = (req.body as { email?: unknown } | undefined)?.email;
  if (typeof email !== 'string' || !email.trim()) return null;
  return `cuenta:${email.trim().toLowerCase()}`;
}

/**
 * ¿Corre detrás del edge de Railway? Railway inyecta estas variables en cada
 * servicio (https://docs.railway.com/reference/variables#railway-provided-variables).
 */
export function detrasDeRailway(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!(
    env.RAILWAY_ENVIRONMENT_NAME ||
    env.RAILWAY_ENVIRONMENT ||
    env.RAILWAY_PROJECT_ID
  );
}

/**
 * Saltos de proxy en los que confía Express (`app.set('trust proxy', N)`).
 * `TRUST_PROXY_HOPS` lo fija a mano; si no, 1 detrás de Railway (su edge) y 0
 * sin proxy: así en local `req.ip` es la conexión real y un `X-Forwarded-For`
 * inventado no cambia nada.
 */
export function saltosDeProxy(env: NodeJS.ProcessEnv = process.env): number {
  const manual = Number.parseInt(String(env.TRUST_PROXY_HOPS ?? ''), 10);
  if (Number.isInteger(manual) && manual >= 0) return manual;
  return detrasDeRailway(env) ? 1 : 0;
}

function cabecera(req: Request, nombre: string): string | null {
  const v = req.headers[nombre];
  const s = (Array.isArray(v) ? v[0] : v)?.trim();
  return s || null;
}

/**
 * IP del cliente para los límites anti fuerza bruta (login, cupones, libro).
 *
 * Antes se tomaba el PRIMER valor de `X-Forwarded-For` en cualquier entorno:
 * si un proxy agrega la IP al final (lo normal), el primer valor lo escribe el
 * cliente y bastaba cambiarlo en cada intento para no llegar nunca al límite.
 *
 * Detrás de Railway la fuente es `X-Real-IP`: la documentación pública de
 * Railway la nombra como la cabecera "for identifying client's remote IP"
 * (https://docs.railway.com/networking/public-networking/specs-and-limits) y
 * su equipo confirma que el edge la sobrescribe en cada pedido HTTP, igual que
 * `X-Forwarded-For`, aunque no lo garantiza como contrato
 * (https://station.railway.com/questions/need-authoritative-client-ip-proxy-tru-090eac86,
 * respuesta de staff del 05-10-2026; y "X-Real-IP ... single source of truth
 * for the connecting IP" en
 * https://station.railway.com/questions/security-critical-questions-on-edge-prox-8fddd775).
 * Se prefiere a contar saltos de `X-Forwarded-For` porque Railway avisa que
 * puede sumar un salto interno: con `trust proxy` mal contado todos los
 * usuarios caerían en una sola IP y se bloquearían a la vez. Si faltara
 * `X-Real-IP`, se usa el primer `X-Forwarded-For`, que ese mismo edge reescribe.
 *
 * Fuera de Railway se usa `req.ip`, que Express calcula con `trust proxy`
 * (ver `saltosDeProxy`): toma el valor que agregó el último proxy confiable,
 * nunca uno que mandó el cliente.
 */
export function clientIp(req: Request, env: NodeJS.ProcessEnv = process.env): string {
  if (detrasDeRailway(env)) {
    const real = cabecera(req, 'x-real-ip');
    if (real && isIP(real)) return real;
    const primero = cabecera(req, 'x-forwarded-for')?.split(',')[0]?.trim();
    if (primero && isIP(primero)) return primero;
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

// En desarrollo local (loopback) no aplicamos el límite. Se mira la conexión real,
// no la cabecera: quien mande `x-forwarded-for: 127.0.0.1` no se salta el límite.
function isLoopback(ip: string): boolean {
  return (
    ip === '127.0.0.1' ||
    ip === '::1' ||
    ip === '::ffff:127.0.0.1' ||
    ip === 'localhost'
  );
}

// Interruptor de emergencia: RATE_LIMIT_DISABLED=true desactiva el límite por
// completo (útil si algo sale mal en producción y hay que restablecer acceso ya).
const RATE_LIMIT_DISABLED =
  String(process.env.RATE_LIMIT_DISABLED || '').toLowerCase() === 'true';

function cleanup(now: number) {
  if (now - lastCleanup < CLEANUP_MS) return;
  lastCleanup = now;
  for (const [key, bucket] of buckets.entries()) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

/** Suma un intento y devuelve cuántos van en la ventana. */
function bump(key: string, now: number): number {
  const b = buckets.get(key);
  if (b && b.resetAt > now) {
    b.count += 1;
    return b.count;
  }
  buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
  return 1;
}

export function authRateLimit() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'OPTIONS') return next();

    const path = req.path || req.originalUrl || '';
    const esLibro = req.method === 'POST' && LIBRO_RECLAMACIONES_RE.test(path);
    const esDevolucion = req.method === 'POST' && DEVOLUCION_RE.test(path);
    const esAvisame = req.method === 'POST' && AVISAME_RE.test(path);
    const esVoucher = req.method === 'POST' && VOUCHER_RE.test(path);
    const esEventos = req.method === 'POST' && EVENTOS_RE.test(path);
    const esRecurrentes = (req.method === 'POST' || req.method === 'PATCH') && RECURRENTES_RE.test(path);
    const esCompraGift = req.method === 'POST' && COMPRA_GIFT_RE.test(path);
    const esCupon = esIntentoDeCupon(req, path);
    const isSensitive =
      esLibro || esCupon || esDevolucion || esAvisame || esVoucher || esEventos || esCompraGift || esRecurrentes || SENSITIVE_PATHS.some((item) => path.startsWith(item));
    if (!isSensitive) return next();

    const ip = clientIp(req);
    if (RATE_LIMIT_DISABLED || isLoopback(req.socket?.remoteAddress ?? ''))
      return next();

    const now = Date.now();
    cleanup(now);

    // El libro se cuenta por IP para todas las tiendas juntas: cambiar de slug
    // no abre una cuota nueva.
    const key = esLibro
      ? `${ip}:libro-reclamaciones`
      : esCupon
        ? `${ip}:cupon-tienda`
        : esDevolucion
          ? `${ip}:devolucion-tienda`
          : esVoucher
            ? `${ip}:voucher-tienda`
          : esAvisame
            ? `${ip}:avisame-tienda`
            : esEventos
              ? `${ip}:eventos-tienda`
              : esCompraGift
                ? `${ip}:compra-gift-card`
                : esRecurrentes
                  ? `${ip}:recurrentes-tienda`
                  : `${ip}:${path}`;
    const { limit, onlyFailed } = esLibro
      ? LIBRO_RECLAMACIONES_REGLA
      : esCupon
        ? CUPON_REGLA
        : esDevolucion
          ? DEVOLUCION_REGLA
          : esVoucher
            ? VOUCHER_REGLA
          : esAvisame
            ? AVISAME_REGLA
            : esEventos
              ? EVENTOS_REGLA
              : esCompraGift
                ? COMPRA_GIFT_REGLA
                : esRecurrentes
                  ? RECURRENTES_REGLA
                  : ruleFor(path);

    const current = buckets.get(key);
    const count = current && current.resetAt > now ? current.count : 0;
    const resetAt =
      current && current.resetAt > now ? current.resetAt : now + WINDOW_MS;

    // Bloquear solo cuando ya se acumularon demasiados intentos (fallidos) en la
    // ventana. No se incrementa aquí: el conteo ocurre al finalizar la respuesta.
    if (count >= limit) {
      res.setHeader('Retry-After', Math.ceil((resetAt - now) / 1000));
      return res.status(429).json({
        code: 0,
        message: esLibro
          ? 'Registraste varias hojas seguidas. Intenta nuevamente en unos minutos.'
          : esCupon
            ? 'Probaste varios códigos seguidos. Intenta nuevamente en unos minutos.'
            : 'Demasiados intentos fallidos. Intenta nuevamente en unos minutos.',
        error: 'TooManyRequests',
      });
    }

    const cuenta = claveDeCuenta(req);
    if (cuenta) {
      const previo = buckets.get(cuenta);
      if (
        previo &&
        previo.resetAt > now &&
        previo.count >= LOGIN_POR_CUENTA_LIMITE
      ) {
        res.setHeader('Retry-After', Math.ceil((previo.resetAt - now) / 1000));
        return res.status(429).json({
          code: 0,
          message:
            'Demasiados intentos fallidos. Intenta nuevamente en unos minutos.',
          error: 'TooManyRequests',
        });
      }
    }

    // Contar el intento al terminar la respuesta:
    //  - onlyFailed → solo si la respuesta fue un error (>= 400).
    //  - si no → siempre.
    res.on('finish', () => {
      const failed =
        res.statusCode >= 400 || (esCupon && res.locals?.cuponRechazado === true);
      if (!onlyFailed || failed) {
        const n = bump(key, Date.now());
        // Justo al quedar bloqueado, una vez: aviso al equipo (solo login).
        if (n === limit && path.startsWith('/api/auth/login'))
          avisarAlEquipo(
            alertaDeBloqueo({ tipo: 'ip', valor: ip, intentos: n }),
          );
      }
      if (cuenta && res.statusCode === 401) {
        const n = bump(cuenta, Date.now());
        if (n === LOGIN_POR_CUENTA_LIMITE)
          avisarAlEquipo(
            alertaDeBloqueo({
              tipo: 'cuenta',
              valor: cuenta.slice(7),
              intentos: n,
            }),
          );
      }
    });

    next();
  };
}
