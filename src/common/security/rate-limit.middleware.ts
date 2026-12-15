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

// Encuesta de satisfacción (src/encuestas): la página es pública y el enlace
// se responde una sola vez, así que un cliente real manda 1 o 2. Se cuentan
// todos los envíos por IP, para todas las encuestas juntas: frena a quien
// martillee el POST probando tokens o cuerpos.
const ENCUESTA_RE = /^\/api\/encuesta\/[^/]+\/?$/;
const ENCUESTA_REGLA = { limit: 20, onlyFailed: false };
// Rastreo público por código (pedido de la tienda): solo cuentan los códigos
// que fallan, para que nadie los pruebe al azar. La página de seguimiento se
// refresca sola y eso (código bueno) no gasta cuota.
const RASTREO_TIENDA_RE = /^\/api\/public\/store\/track\/[^/]+\/?$/;
const RASTREO_REGLA = { limit: 30, onlyFailed: true };

// Cupones de la tienda: contra la fuerza bruta de códigos. Solo cuentan los
// intentos con un código que no sirvió (validar responde 200 con
// `valido: false` y lo marca en `res.locals.cuponRechazado`; un pedido con
// cupón que falla responde >= 400). Por IP y para todas las tiendas juntas.
const CUPON_VALIDAR_RE = /^\/api\/public\/store\/[^/]+\/cupon\/validar\/?$/;
const PEDIDO_TIENDA_RE = /^\/api\/public\/store\/[^/]+\/orders\/?$/;
const CUPON_REGLA = { limit: 20, onlyFailed: true };

function esIntentoDeCupon(req: Request, path: string): boolean {
  if (req.method !== 'POST') return false;
  if (CUPON_VALIDAR_RE.test(path)) return true;
  if (!PEDIDO_TIENDA_RE.test(path)) return false;
  const codigo = (req.body as { cuponCodigo?: unknown } | undefined)?.cuponCodigo;
  return typeof codigo === 'string' && codigo.trim().length > 0;
}

// Pedidos de la tienda pública: cada uno aparta stock y avisa al negocio, y
// antes solo se miraban si traían cupón. Se cuentan los pedidos CREADOS (los
// rechazados no apartan nada): 10 cada 15 min por IP y, aparte, por el correo
// y el celular del pedido, para que cambiar de IP no abra otra cuota.
const PEDIDO_TIENDA_LIMITE = 10;

function clavesDePedido(req: Request, ip: string): string[] {
  const claves = [`${ip}:pedido-tienda`];
  const body = req.body as
    | { clienteEmail?: unknown; clienteTelefono?: unknown }
    | undefined;
  const correo =
    typeof body?.clienteEmail === 'string'
      ? body.clienteEmail.trim().toLowerCase()
      : '';
  if (correo) claves.push(`pedido-correo:${correo}`);
  // Solo dígitos y los últimos 9: "+51 987 654 321" y "987654321" son el mismo.
  const celular = String(body?.clienteTelefono ?? '').replace(/\D/g, '');
  if (celular.length >= 7) claves.push(`pedido-celular:${celular.slice(-9)}`);
  return claves;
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

// La IP sale del primer x-forwarded-for. El proxy público de Railway reemplaza lo
// que manda el cliente, y `trust proxy` con otro salto podría juntar a todos los
// usuarios en una sola IP y bloquearlos a la vez: no cambiar sin probarlo en Railway.
export function clientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (Array.isArray(forwarded)) return forwarded[0] ?? req.ip ?? 'unknown';
  if (forwarded) return forwarded.split(',')[0]?.trim() || req.ip || 'unknown';
  return req.ip || req.socket.remoteAddress || 'unknown';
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
    const esEncuesta = req.method === 'POST' && ENCUESTA_RE.test(path);
    const esCupon = esIntentoDeCupon(req, path);
    const esRastreo = req.method === 'GET' && RASTREO_TIENDA_RE.test(path);
    const esPedido = req.method === 'POST' && PEDIDO_TIENDA_RE.test(path);
    // Pedido sin cupón: solo aplica el tope de pedidos, no la regla por ruta.
    const soloPedido = esPedido && !esCupon;
    const isSensitive =
      esPedido || esRastreo || esEncuesta || esLibro || esCupon || SENSITIVE_PATHS.some((item) => path.startsWith(item));
    if (!isSensitive) return next();

    const ip = clientIp(req);
    if (RATE_LIMIT_DISABLED || isLoopback(req.socket?.remoteAddress ?? ''))
      return next();

    const now = Date.now();
    cleanup(now);

    // El libro se cuenta por IP para todas las tiendas juntas: cambiar de slug
    // no abre una cuota nueva.
    const key = esRastreo
      ? `${ip}:rastreo-pedido`
      : esEncuesta
      ? `${ip}:encuesta-satisfaccion`
      : esLibro
      ? `${ip}:libro-reclamaciones`
      : esCupon
        ? `${ip}:cupon-tienda`
        : `${ip}:${path}`;
    const { limit, onlyFailed } = esRastreo
      ? RASTREO_REGLA
      : esEncuesta
      ? ENCUESTA_REGLA
      : esLibro
      ? LIBRO_RECLAMACIONES_REGLA
      : esCupon
        ? CUPON_REGLA
        : ruleFor(path);

    const current = buckets.get(key);
    const count = current && current.resetAt > now ? current.count : 0;
    const resetAt =
      current && current.resetAt > now ? current.resetAt : now + WINDOW_MS;

    // Bloquear solo cuando ya se acumularon demasiados intentos (fallidos) en la
    // ventana. No se incrementa aquí: el conteo ocurre al finalizar la respuesta.
    if (!soloPedido && count >= limit) {
      res.setHeader('Retry-After', Math.ceil((resetAt - now) / 1000));
      return res.status(429).json({
        code: 0,
        message: esLibro
          ? 'Registraste varias hojas seguidas. Intenta nuevamente en unos minutos.'
          : esCupon
            ? 'Probaste varios cupones seguidos. Intenta nuevamente en unos minutos.'
            : 'Demasiados intentos fallidos. Intenta nuevamente en unos minutos.',
        error: 'TooManyRequests',
      });
    }

    const pedido = esPedido ? clavesDePedido(req, ip) : [];
    for (const clave of pedido) {
      const previo = buckets.get(clave);
      if (previo && previo.resetAt > now && previo.count >= PEDIDO_TIENDA_LIMITE) {
        res.setHeader('Retry-After', Math.ceil((previo.resetAt - now) / 1000));
        return res.status(429).json({
          code: 0,
          message:
            'Hiciste varios pedidos seguidos. Intenta nuevamente en unos minutos.',
          error: 'TooManyRequests',
        });
      }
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
      if (res.statusCode < 400) for (const clave of pedido) bump(clave, Date.now());
      if (!soloPedido && (!onlyFailed || failed)) {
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
