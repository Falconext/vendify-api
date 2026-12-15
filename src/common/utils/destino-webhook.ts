import { lookup } from 'dns/promises';
import { isIP } from 'net';

/**
 * Las URLs de webhook las escribe el cliente de la API, y el servidor les hace
 * POST. Sin este filtro, una URL a la red interna (la base, Redis, la metadata
 * de la nube) convierte al backend en un mensajero hacia adentro.
 */

const NOMBRES_INTERNOS =
  /(^|\.)(localhost|local|internal|localdomain|lan|home|intranet)$/i;

/** IPv4 o IPv6 que no es de internet público. */
export function ipPrivada(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) || // link-local / metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224 // multicast y reservadas
    );
  }
  if (v === 6) {
    const s = ip.toLowerCase().replace(/^\[|\]$/g, '');
    const mapeada = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapeada) return ipPrivada(mapeada[1]);
    return (
      s === '::' ||
      s === '::1' ||
      s.startsWith('fc') ||
      s.startsWith('fd') || // unique local
      /^fe[89ab]/.test(s) || // link-local
      s.startsWith('ff') // multicast
    );
  }
  return true; // no es IP: el que llama la resuelve antes
}

/**
 * Devuelve el motivo por el que la URL no sirve como destino, o null si sirve.
 * Resuelve el nombre: un dominio público que apunta a 10.x también se rechaza.
 */
export async function motivoDestinoInvalido(
  url: string,
  resolver: (host: string) => Promise<string[]> = async (h) =>
    (await lookup(h, { all: true })).map((r) => r.address),
): Promise<string | null> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'no es una URL válida';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:')
    return 'debe ser http(s)';
  if (u.username || u.password) return 'no puede llevar usuario ni clave';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host) return 'no tiene dominio';
  if (isIP(host)) {
    return ipPrivada(host) ? 'apunta a una red privada' : null;
  }
  if (NOMBRES_INTERNOS.test(host) || !host.includes('.'))
    return 'apunta a una red privada';
  let ips: string[];
  try {
    ips = await resolver(host);
  } catch {
    return 'el dominio no existe';
  }
  if (!ips.length) return 'el dominio no existe';
  if (ips.some(ipPrivada)) return 'apunta a una red privada';
  return null;
}
