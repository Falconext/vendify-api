/**
 * Página pública de rastreo de cada courier, para cuando nuestro rastreo
 * (vía intermediario) no responde: el cliente lo ve igual en la web del courier.
 * - Olva acepta el número en la URL (?tracking=), verificado 19-11.
 * - Shalom no: su página /rastrea pide N° de orden y código, se los damos.
 */
const SHALOM = new Set(['SHALOM_PRO', 'SHALOM_COD', 'SHALOM']);

export function rastreoPublico(
  transportista: string | null | undefined,
  nroOrden: string | null | undefined,
  claveOrden?: string | null,
): { url: string; texto: string } | null {
  const t = String(transportista ?? '').toUpperCase();
  const nro = String(nroOrden ?? '').trim();
  if (!nro) return null;
  if (t === 'OLVA') {
    const url = `https://tracking.olvacourier.com/?tracking=${encodeURIComponent(nro)}`;
    return { url, texto: `🔎 Sigue tu envío en Olva: ${url}` };
  }
  if (SHALOM.has(t)) {
    const url = 'https://shalom.com.pe/rastrea';
    const clave = String(claveOrden ?? '').trim();
    return { url, texto: `🔎 Sigue tu envío en ${url} con el N° de orden ${nro}${clave ? ` y el código ${clave}` : ''}.` };
  }
  return null;
}
