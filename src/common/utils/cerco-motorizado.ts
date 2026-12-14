/**
 * El cerco del motorizado (PUNTO FERRETERO, fase 3).
 *
 * Un USUARIO_EMPRESA ligado a un repartidor (`repartidorId`) es un motorizado:
 * entra al sistema para ver SUS entregas y nada más. No alcanza con esconderle
 * el menú: con su token podría pedir por la API las ventas del día, los
 * clientes o los costos. Acá se decide, en un solo lugar, qué rutas puede
 * tocar; el resto responde 403.
 *
 * Se aplica en `JwtAuthGuard` (el único guard de sesión del backend), después
 * de resolver el usuario. No toca a nadie que no tenga `repartidorId`, ni al
 * motorizado que además es jefe de reparto (ese usa el panel del jefe y lo
 * que sus permisos le den), ni a los administradores.
 *
 * La lista es BLANCA: una ruta nueva queda cerrada para el motorizado hasta
 * que alguien la agregue acá a propósito.
 */

export const MENSAJE_CERCO_MOTORIZADO =
  'Tu usuario es de reparto: solo puedes ver tus entregas.';

export interface UsuarioParaCerco {
  rol?: string | null;
  jefeReparto?: boolean | null;
  repartidorId?: number | null;
}

/** ¿Es un motorizado al que hay que cercar? */
export function esMotorizadoCercado(user?: UsuarioParaCerco | null): boolean {
  return (
    String(user?.rol ?? '').toUpperCase() === 'USUARIO_EMPRESA' &&
    Number(user?.repartidorId) > 0 &&
    !user?.jefeReparto
  );
}

interface RutaPermitida {
  /** Métodos HTTP, o '*' para todos. */
  metodos: readonly string[] | '*';
  /** Ruta sin `/api`, sin query y sin barras al inicio ni al final. */
  ruta: RegExp;
}

/**
 * Lo único que un motorizado puede pedir.
 *
 *  - `auth/*`: sesión (me, perfil, select-sede, refresh, logout).
 *  - `reparto/mis-entregas*`: su panel.
 *  - `branding/*`: nombre, logo y colores de la marca.
 *  - Notificaciones: su campana (leer y marcar leídas) y el registro del
 *    dispositivo para el push. No la configuración de alertas de stock.
 *  - Su propio perfil y su contraseña.
 */
export const RUTAS_DEL_MOTORIZADO: readonly RutaPermitida[] = [
  { metodos: '*', ruta: /^auth(\/.*)?$/ },
  { metodos: '*', ruta: /^reparto\/mis-entregas(\/.*)?$/ },
  { metodos: ['GET'], ruta: /^branding(\/.*)?$/ },
  { metodos: ['GET'], ruta: /^notificaciones$/ },
  { metodos: ['PATCH'], ruta: /^notificaciones\/leer-todas$/ },
  { metodos: ['PATCH'], ruta: /^notificaciones\/\d+\/leer$/ },
  { metodos: '*', ruta: /^notificaciones\/push(\/.*)?$/ },
  { metodos: ['GET', 'PATCH'], ruta: /^usuario\/me$/ },
  { metodos: ['PATCH'], ruta: /^usuario\/password$/ },
];

/**
 * Deja la URL comparable: sin query, sin el prefijo global `/api` y sin barras
 * sobrantes. Devuelve null si trae algo raro (`..`, barras o puntos
 * codificados, barras dobles): ante la duda, la ruta no pasa.
 */
export function normalizarRuta(url: string | null | undefined): string | null {
  const cruda = String(url ?? '').split(/[?#]/)[0];
  if (!cruda) return null;
  if (/%2e|%2f|%5c|\\|\.\./i.test(cruda)) return null;
  if (/\/\//.test(cruda.replace(/^\/+/, '/'))) return null;
  const sinBarras = cruda.replace(/^\/+|\/+$/g, '');
  const sinPrefijo = sinBarras.replace(/^api(\/|$)/i, '');
  return sinPrefijo.toLowerCase();
}

/** ¿Esta ruta está en la lista blanca del motorizado? */
export function rutaPermitidaAlMotorizado(
  metodo: string | null | undefined,
  url: string | null | undefined,
): boolean {
  const ruta = normalizarRuta(url);
  if (ruta === null) return false;
  const verbo = String(metodo ?? 'GET').toUpperCase();
  // El preflight no lleva sesión; si llegara hasta acá no hay nada que proteger.
  if (verbo === 'OPTIONS') return true;
  return RUTAS_DEL_MOTORIZADO.some(
    (r) =>
      (r.metodos === '*' || r.metodos.includes(verbo)) && r.ruta.test(ruta),
  );
}

/**
 * La decisión completa: ¿se bloquea este request?
 *
 * Quien no es un motorizado cercado nunca se bloquea por acá.
 */
export function bloqueaElCerco(
  user: UsuarioParaCerco | null | undefined,
  metodo: string | null | undefined,
  url: string | null | undefined,
): boolean {
  if (!esMotorizadoCercado(user)) return false;
  return !rutaPermitidaAlMotorizado(metodo, url);
}
