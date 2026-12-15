import * as crypto from 'crypto';

/**
 * Cifrado simétrico para secretos que el sistema necesita PODER LEER de vuelta
 * (no sirve un hash): hoy, la clave SOL que exige la API del SIRE para pedir el
 * token. Se guarda cifrada para que un volcado de la base no la exponga.
 *
 * AES-256-GCM: además de cifrar, la etiqueta de autenticación detecta si el
 * texto fue alterado. Formato guardado: `v1:<iv>:<tag>:<datos>` en base64.
 *
 * La llave sale de `CREDENCIALES_SECRET`; si no está definida se deriva del
 * `JWT_SECRET` (que siempre existe) para no bloquear entornos ya desplegados.
 * Si algún día se rota esa llave, lo cifrado con la anterior deja de poder
 * descifrarse: hay que volver a pedir la clave SOL en Configuración.
 */
const PREFIJO = 'v1';

// scrypt es lento a propósito (~70 ms): se deriva una vez por secreto, no en
// cada lectura (las credenciales de emisión y WhatsApp se leen en cada envío).
let llaveDerivada: { base: string; llave: Buffer } | null = null;

function llave(): Buffer {
  const base =
    process.env.CREDENCIALES_SECRET ||
    process.env.JWT_SECRET ||
    // Último recurso para entornos de desarrollo sin .env completo. No protege
    // nada: si se llega acá es porque tampoco hay JWT_SECRET.
    'falconext-dev-secret';
  if (llaveDerivada?.base === base) return llaveDerivada.llave;
  // scrypt deja una llave de 32 bytes estable para el mismo secreto.
  const derivada = crypto.scryptSync(base, 'falconext.secreto.util', 32);
  llaveDerivada = { base, llave: derivada };
  return derivada;
}

/** Cifra un texto. Devuelve null si viene vacío (para guardar null en la BD). */
export function cifrarSecreto(texto?: string | null): string | null {
  const plano = String(texto ?? '').trim();
  if (!plano) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', llave(), iv);
  const datos = Buffer.concat([cipher.update(plano, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    PREFIJO,
    iv.toString('base64'),
    tag.toString('base64'),
    datos.toString('base64'),
  ].join(':');
}

/**
 * Descifra lo guardado por `cifrarSecreto`. Devuelve null si no hay valor o si
 * el texto no se puede descifrar (llave rotada, dato corrupto): el llamador
 * debe tratarlo como "no configurado" y pedir la credencial de nuevo.
 */
export function descifrarSecreto(guardado?: string | null): string | null {
  const valor = String(guardado ?? '').trim();
  if (!valor) return null;
  const partes = valor.split(':');
  if (partes.length !== 4 || partes[0] !== PREFIJO) return null;
  try {
    const [, ivB64, tagB64, datosB64] = partes;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      llave(),
      Buffer.from(ivB64, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const plano = Buffer.concat([
      decipher.update(Buffer.from(datosB64, 'base64')),
      decipher.final(),
    ]);
    return plano.toString('utf8');
  } catch {
    return null;
  }
}

/** ¿Hay un secreto guardado? (sin descifrarlo, para exponerlo al frontend.) */
export function tieneSecreto(guardado?: string | null): boolean {
  return Boolean(String(guardado ?? '').trim());
}

/**
 * ¿El valor tiene el formato que deja `cifrarSecreto`? Se mira estricto (prefijo,
 * iv de 12 bytes, etiqueta de 16) para no confundir una clave en texto plano
 * que casualmente tenga dos puntos.
 */
export function esSecretoCifrado(valor?: unknown): boolean {
  if (typeof valor !== 'string') return false;
  const partes = valor.trim().split(':');
  if (partes.length !== 4 || partes[0] !== PREFIJO) return false;
  const base64 = /^[A-Za-z0-9+/]+={0,2}$/;
  if (!partes.slice(1).every((p) => base64.test(p))) return false;
  return (
    Buffer.from(partes[1], 'base64').length === 12 &&
    Buffer.from(partes[2], 'base64').length === 16
  );
}

/**
 * Lectura TOLERANTE de una credencial de la empresa que puede estar guardada
 * cifrada o todavía en texto plano (contrasenaPse, tokens de Mercado Pago,
 * token de WhatsApp, clave de Shalom, credenciales del proveedor de
 * facturación). Cifrada → la descifra; texto plano → la devuelve tal cual.
 * Así el código nuevo lee bien antes y después de cifrar los datos existentes.
 *
 * Si tiene formato cifrado pero no se puede descifrar (llave rotada) devuelve
 * null: se trata como "no configurada", igual que `descifrarSecreto`.
 */
export function leerSecreto<T extends string | null | undefined>(
  valor: T,
): T | string | null {
  if (!esSecretoCifrado(valor)) return valor;
  return descifrarSecreto(valor);
}

/**
 * ¿Se cifran al GUARDAR esas credenciales? Apagado por defecto, a propósito:
 * el despliegue es sin corte (la versión anterior sigue atendiendo unos minutos
 * y no sabe leer lo cifrado) y un rollback dejaría empresas sin poder emitir.
 * Se prende con `CIFRAR_SECRETOS_EMPRESA=true` cuando TODAS las instancias ya
 * corren el código que lee con `leerSecreto`.
 */
export function cifradoDeEmpresaActivo(): boolean {
  return String(process.env.CIFRAR_SECRETOS_EMPRESA ?? '').trim() === 'true';
}

/**
 * Valor a guardar para una de esas credenciales. Con el cifrado apagado, o si
 * viene vacío/null/undefined, devuelve lo mismo que recibió (el significado de
 * "borrar" o "sin cambio" lo decide quien llama, como hasta ahora). No cifra
 * dos veces lo que ya está cifrado.
 */
export function guardarSecreto<T extends string | null | undefined>(
  valor: T,
): T | string {
  if (typeof valor !== 'string' || !valor.trim()) return valor;
  if (!cifradoDeEmpresaActivo() || esSecretoCifrado(valor)) return valor;
  return cifrarSecreto(valor) ?? valor;
}
