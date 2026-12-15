/**
 * Credenciales de la empresa que NUNCA viajan al navegador ni a la app: llaves
 * de facturación, de pasarelas, tokens de redes y claves de terceros. En su
 * lugar la respuesta lleva `tiene<Campo>` (p. ej. `tieneSunatClientSecret`)
 * para que la pantalla muestre "Guardado — escribe para cambiarlo".
 *
 * Los nombres son exclusivos del modelo Empresa (ningún otro modelo los usa),
 * así que se pueden buscar en cualquier respuesta sin falsos positivos.
 */
import { esSecretoCifrado, leerSecreto } from '../utils/secreto.util';

export const SECRETOS_EMPRESA = [
  'providerToken',
  'billingApiToken',
  'billingApiPassword',
  'contrasenaPse',
  'sunatClientSecret',
  'sireClientSecret',
  'sireClaveSol',
  'whatsappApiToken',
  'whatsappPin',
  'takiyAppKey',
  'takiyAuthKey',
  'instagramToken',
  'tiktokToken',
  'tiktokRefreshToken',
  'facebookPageToken',
  'shalomPassword',
  'shalomSecurityCode',
  'culqiSecretKey',
  'niubizPassword',
  'mpAccessToken',
  'mpRefreshToken',
] as const;

export type SecretoEmpresa = (typeof SECRETOS_EMPRESA)[number];

const ES_SECRETO: ReadonlySet<string> = new Set(SECRETOS_EMPRESA);

/**
 * Valor de relleno para los secretos que versiones ya publicadas leen por su
 * valor (la app móvil decide "guardado" con `!!empresa.sunatClientSecret`). No
 * contiene nada del secreto real y, si vuelve en un guardado, se ignora.
 */
export const MARCADOR_SECRETO = '••••••••';

const CON_MARCADOR: ReadonlySet<string> = new Set<SecretoEmpresa>([
  'sunatClientSecret',
]);

/** `sunatClientSecret` → `tieneSunatClientSecret`. */
export function campoTiene(secreto: string): string {
  return `tiene${secreto.charAt(0).toUpperCase()}${secreto.slice(1)}`;
}

/**
 * ¿El valor que llega en un guardado significa "dejar el secreto como está"?
 * Vacío (el formulario lo muestra en blanco) o el marcador que devolvimos.
 */
export function secretoSinCambio(valor: unknown): boolean {
  if (valor === undefined) return true;
  if (typeof valor !== 'string') return false;
  const limpio = valor.trim();
  return limpio === '' || limpio === MARCADOR_SECRETO;
}

/**
 * ¿El valor es (o contiene) el marcador? Un formulario que recibió "••••••••"
 * y lo reenvía —entero o con algo tecleado encima— no trae una credencial real.
 */
export function esMarcadorSecreto(valor: unknown): boolean {
  return typeof valor === 'string' && valor.includes('••••');
}

/**
 * La empresa para la pantalla de edición del sistema (GET /empresa/:id): cada
 * credencial sale como el marcador si está guardada (null si no) más su
 * `tiene<Campo>`. El formulario la muestra como puntos y, al guardar, reenvía
 * el marcador: `EmpresaService.actualizar` lo toma como "sin cambio".
 */
export function enmascararSecretosEmpresa<T extends Record<string, any>>(
  empresa: T,
): T {
  if (!empresa || typeof empresa !== 'object') return empresa;
  const copia: Record<string, any> = { ...empresa };
  for (const clave of SECRETOS_EMPRESA) {
    if (!(clave in copia)) continue;
    const tiene = Boolean(
      typeof copia[clave] === 'string' ? copia[clave].trim() : copia[clave],
    );
    copia[campoTiene(clave)] = tiene;
    copia[clave] = tiene ? MARCADOR_SECRETO : null;
  }
  return copia as T;
}

function esObjetoPlano(valor: unknown): valor is Record<string, unknown> {
  if (valor === null || typeof valor !== 'object') return false;
  const proto = Object.getPrototypeOf(valor);
  return proto === Object.prototype || proto === null;
}

/**
 * Quita los secretos de UN objeto (no recorre hijos) y agrega los booleanos.
 * Devuelve el mismo objeto si no traía ninguno.
 */
export function ocultarSecretosEmpresa<T extends Record<string, any>>(
  objeto: T,
): T {
  let copia: Record<string, any> | null = null;
  for (const clave of Object.keys(objeto)) {
    if (!ES_SECRETO.has(clave)) continue;
    copia ??= { ...objeto };
    const tiene = Boolean(
      typeof copia[clave] === 'string' ? copia[clave].trim() : copia[clave],
    );
    copia[campoTiene(clave)] = tiene;
    if (CON_MARCADOR.has(clave)) copia[clave] = tiene ? MARCADOR_SECRETO : null;
    else delete copia[clave];
  }
  return (copia ?? objeto) as T;
}

// Las respuestas reales no pasan de ~8 niveles; el tope solo evita un ciclo.
const PROFUNDIDAD_MAXIMA = 64;

/**
 * Recorre una respuesta completa (objetos planos y arreglos) y oculta los
 * secretos de empresa donde aparezcan: `include: { empresa: true }` en una
 * guía, una venta, etc. No muta: copia solo las ramas que cambian, así que
 * objetos compartidos (cachés) quedan intactos. Fechas, Decimal, Buffer y
 * demás instancias se dejan tal cual.
 */
export function limpiarSecretosRespuesta<T>(valor: T, profundidad = 0): T {
  if (profundidad > PROFUNDIDAD_MAXIMA) return valor;
  if (Array.isArray(valor)) {
    let copia: unknown[] | null = null;
    for (let i = 0; i < valor.length; i++) {
      const limpio = limpiarSecretosRespuesta(valor[i], profundidad + 1);
      if (limpio !== valor[i]) {
        copia ??= valor.slice();
        copia[i] = limpio;
      }
    }
    return (copia ?? valor) as T;
  }
  if (!esObjetoPlano(valor)) return valor;

  let copia: Record<string, unknown> | null = null;
  for (const clave of Object.keys(valor)) {
    if (ES_SECRETO.has(clave)) continue;
    const hijo = valor[clave];
    if (hijo === null || typeof hijo !== 'object') continue;
    const limpio = limpiarSecretosRespuesta(hijo, profundidad + 1);
    if (limpio !== hijo) {
      copia ??= { ...valor };
      copia[clave] = limpio;
    }
  }
  return ocultarSecretosEmpresa(copia ?? valor) as T;
}

/**
 * Credenciales que se guardan cifradas o en texto plano según el momento
 * (`leerSecreto` en secreto.util.ts). A quien SÍ las ve (sistema y reseller)
 * se le entregan legibles, como antes de cifrarlas: sus formularios las
 * muestran y las reenvían al guardar.
 */
const SECRETOS_LEGIBLES: ReadonlySet<string> = new Set<SecretoEmpresa>([
  'contrasenaPse',
  'providerToken',
  'billingApiPassword',
  'whatsappApiToken',
  'shalomPassword',
  'mpAccessToken',
  'mpRefreshToken',
]);

/** Igual que `limpiarSecretosRespuesta`, pero descifra en vez de ocultar. */
export function descifrarSecretosRespuesta<T>(valor: T, profundidad = 0): T {
  if (profundidad > PROFUNDIDAD_MAXIMA) return valor;
  if (Array.isArray(valor)) {
    let copia: unknown[] | null = null;
    for (let i = 0; i < valor.length; i++) {
      const hijo = descifrarSecretosRespuesta(valor[i], profundidad + 1);
      if (hijo !== valor[i]) {
        copia ??= valor.slice();
        copia[i] = hijo;
      }
    }
    return (copia ?? valor) as T;
  }
  if (!esObjetoPlano(valor)) return valor;

  let copia: Record<string, unknown> | null = null;
  for (const clave of Object.keys(valor)) {
    const actual = valor[clave];
    let nuevo: unknown = actual;
    if (SECRETOS_LEGIBLES.has(clave)) {
      if (esSecretoCifrado(actual)) nuevo = leerSecreto(actual as string);
    } else if (actual !== null && typeof actual === 'object') {
      nuevo = descifrarSecretosRespuesta(actual, profundidad + 1);
    }
    if (nuevo !== actual) {
      copia ??= { ...valor };
      copia[clave] = nuevo;
    }
  }
  return (copia ?? valor) as T;
}

/**
 * Solo el personal de Krezka (ADMIN_SISTEMA) y el reseller, que dan de alta la
 * facturación de sus clientes, siguen viendo las credenciales de facturación.
 */
export function rolVeSecretos(rol: unknown): boolean {
  return rol === 'ADMIN_SISTEMA' || rol === 'RESELLER';
}
