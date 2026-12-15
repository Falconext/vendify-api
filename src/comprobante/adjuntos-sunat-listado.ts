import { Prisma } from '@prisma/client';

/**
 * Lo que el listado necesita saber del XML y del CDR, sin mandarlos.
 *
 * `sunatXml`, `sunatCdrResponse` y `sunatCdrZip` pesan ~8 KB cada uno por
 * comprobante (245 MB en la tabla) y el listado los devolvía en cada fila; la
 * pantalla solo mira si existen y el código con que respondió SUNAT. Los
 * archivos completos se bajan por `/comprobante/:id/xml` y `/cdr`.
 */
export interface AdjuntosSunat {
  tieneXml: boolean;
  tieneCdr: boolean;
  /** `code` de la respuesta de SUNAT/PSE ("0" aceptado, "98" en proceso…). */
  sunatCode: string | null;
  /** `state_label` (o `estado`) de la respuesta: aceptado, rechazado… */
  sunatCdrEstado: string | null;
}

/** Columnas que el listado deja de devolver cuando se pide sin adjuntos. */
export const SIN_ADJUNTOS_SUNAT = {
  sunatXml: true,
  sunatCdrResponse: true,
  sunatCdrZip: true,
} as const;

export const pideSinAdjuntos = (valor: unknown): boolean =>
  valor === true || ['true', '1'].includes(String(valor ?? '').toLowerCase());

const texto = (v: unknown): string | null =>
  v == null || typeof v === 'object' ? null : String(v);

/** Misma lectura que hacía la pantalla con el `sunatCdrResponse` completo. */
export function resumenAdjuntos(fila: {
  sunatXml?: string | null;
  sunatCdrZip?: string | null;
  sunatCdrResponse?: string | null;
}): AdjuntosSunat {
  let respuesta: any = null;
  try {
    respuesta = fila.sunatCdrResponse ? JSON.parse(fila.sunatCdrResponse) : null;
  } catch {
    respuesta = null;
  }
  const esObjeto = respuesta && typeof respuesta === 'object' && !Array.isArray(respuesta);
  return {
    tieneXml: !!fila.sunatXml,
    tieneCdr: !!fila.sunatCdrZip,
    sunatCode: esObjeto ? texto(respuesta.code) : null,
    sunatCdrEstado: esObjeto ? texto(respuesta.state_label ?? respuesta.estado) : null,
  };
}

const esPostgres = () => /^postgres(ql)?:/i.test(String(process.env.DATABASE_URL ?? ''));

// El valor de una clave de primer nivel, con o sin comillas (`"code":"0"`,
// `"estado":200`). Un `null` de JSON cuenta como ausente.
const campo = (clave: string) =>
  Prisma.raw(
    `NULLIF(substring("sunatCdrResponse" from '"${clave}"\\s*:\\s*"?([^",}]*)'), 'null')`,
  );

interface PrismaListado {
  $queryRaw: (...args: any[]) => Promise<any>;
  comprobante: { findMany: (args: any) => Promise<any[]> };
}

export async function leerAdjuntosSunat(
  prisma: PrismaListado,
  ids: number[],
): Promise<Map<number, AdjuntosSunat>> {
  const mapa = new Map<number, AdjuntosSunat>();
  if (ids.length === 0) return mapa;
  if (esPostgres()) {
    try {
      // Se resuelve en la base: de cada fila viajan dos booleanos y dos textos
      // cortos en vez de ~24 KB.
      const filas: Array<AdjuntosSunat & { id: number }> = await prisma.$queryRaw`
        SELECT id,
          ("sunatXml" IS NOT NULL AND "sunatXml" <> '') AS "tieneXml",
          ("sunatCdrZip" IS NOT NULL AND "sunatCdrZip" <> '') AS "tieneCdr",
          CASE WHEN left("sunatCdrResponse", 1) = '{' THEN ${campo('code')} END AS "sunatCode",
          CASE WHEN left("sunatCdrResponse", 1) = '{'
            THEN COALESCE(${campo('state_label')}, ${campo('estado')}) END AS "sunatCdrEstado"
        FROM "Comprobante"
        WHERE id IN (${Prisma.join(ids)})`;
      for (const { id, ...resto } of filas) mapa.set(Number(id), resto);
      return mapa;
    } catch {
      // Cae a la lectura por Prisma de abajo: más pesada, pero el listado sale.
      mapa.clear();
    }
  }
  // Escritorio (SQLite): la base es local, traer las columnas no cuesta red.
  const filas = await prisma.comprobante.findMany({
    where: { id: { in: ids } },
    select: { id: true, ...SIN_ADJUNTOS_SUNAT },
  });
  for (const f of filas) mapa.set(f.id, resumenAdjuntos(f));
  return mapa;
}
