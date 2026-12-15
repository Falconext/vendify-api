import { BadRequestException } from '@nestjs/common';

/**
 * Las URLs de imagen las manda el cliente en el cuerpo. Todo lo que apunta a
 * `amazonaws.com/` se firma después contra NUESTRO bucket (y en banners se
 * borra), sacando la key de la URL. Sin este filtro bastaba guardar la URL del
 * PDF, voucher o archivo de otra empresa como "imagen" para recibir su enlace
 * firmado.
 */

const MARCA_S3 = 'amazonaws.com/';

// Carpetas sin dueño: catálogo de plantillas que usan todas las empresas.
const CARPETAS_COMPARTIDAS = ['productos/empresa-0/', 'productos/plantillas/'];

const sinQuery = (url: string) => url.split('?')[0].split('#')[0];

/**
 * Key del bucket si la URL es de S3; null si es externa. Se corta igual que lo
 * hacen los que firman (desde el primer `amazonaws.com/`), para que lo que se
 * valida sea lo mismo que luego se firma.
 */
export function keyDeUrlS3(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const idx = url.indexOf(MARCA_S3);
  if (idx === -1) return null;
  return url.substring(idx + MARCA_S3.length);
}

/**
 * ¿La key cuelga de `<carpeta>/empresa-<id>/` de ESTA empresa? Con `carpeta`
 * exige además esa carpeta (p. ej. 'banners' antes de borrar).
 */
export function keyEsDeLaEmpresa(
  key: string | null | undefined,
  empresaId: number,
  carpeta?: string,
): boolean {
  const m = /^([a-z0-9-]+)\/empresa-(\d+)\//.exec(key || '');
  if (!m) return false;
  if (Number(m[2]) !== Number(empresaId) || Number(empresaId) <= 0) return false;
  return !carpeta || m[1] === carpeta;
}

/** Key propia o del catálogo compartido (plantillas globales). */
export function keyPermitidaParaLaEmpresa(
  key: string,
  empresaId: number,
): boolean {
  return (
    keyEsDeLaEmpresa(key, empresaId) ||
    CARPETAS_COMPARTIDAS.some((c) => key.startsWith(c))
  );
}

/**
 * Rechaza las URLs de S3 que no son de la empresa. Pasan sin revisar:
 *  - las externas (no S3) y los data-URI, que hoy se permiten;
 *  - las que el registro ya tenía guardadas (`yaGuardadas`): no se rompe lo
 *    que existe;
 *  - las del catálogo compartido y las que ya son imagen de un producto de la
 *    empresa o de una plantilla (los productos importados del catálogo
 *    conservan la URL de la plantilla, y un combo puede reusar esa foto).
 */
export async function exigirImagenDeLaEmpresa(
  prisma: any,
  urls: Array<string | null | undefined>,
  empresaId: number,
  yaGuardadas: Array<string | null | undefined> = [],
  mensaje = 'La imagen no pertenece a tu empresa. Súbela de nuevo desde tu equipo.',
): Promise<void> {
  const guardadas = new Set(
    yaGuardadas
      .filter((u): u is string => typeof u === 'string' && !!u)
      .map((u) => sinQuery(u.trim())),
  );
  for (const cruda of urls) {
    if (typeof cruda !== 'string' || !cruda.trim()) continue;
    const key = keyDeUrlS3(cruda);
    if (key === null) continue;
    const url = sinQuery(cruda.trim());
    if (guardadas.has(url)) continue;
    // La key se valida entera (con query incluida): es lo que ven los que firman.
    if (keyPermitidaParaLaEmpresa(key, empresaId)) continue;
    if (await yaEsImagenConocida(prisma, url, empresaId)) continue;
    throw new BadRequestException(mensaje);
  }
}

async function yaEsImagenConocida(
  prisma: any,
  url: string,
  empresaId: number,
): Promise<boolean> {
  const propio = await prisma.producto?.findFirst?.({
    where: { empresaId, imagenUrl: url },
    select: { id: true },
  });
  if (propio) return true;
  const plantilla = await prisma.productoPlantilla?.findFirst?.({
    where: { imagenUrl: url },
    select: { id: true },
  });
  return !!plantilla;
}
