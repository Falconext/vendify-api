import { ConflictException } from '@nestjs/common';

/**
 * Candado de conversión: un documento se convierte UNA sola vez a la vez.
 *
 * `validarOrigenDeConversion` rechaza convertir lo ya convertido, pero mira la
 * base antes de crear: dos pedidos de conversión que llegan juntos (doble clic,
 * dos administradoras con el mismo pedido abierto) pasaban los dos la revisión
 * y salían dos notas de venta, con el inventario descontado dos veces. El
 * anti-doble-submit no lo cubre porque también revisa antes de crear.
 *
 * El candado se toma en Postgres (`pg_try_advisory_xact_lock`) para que valga
 * entre instancias, sobre una conexión aparte que solo lo sostiene mientras
 * dura el trabajo. No espera: el segundo intento recibe el aviso de inmediato.
 * En el escritorio (SQLite) queda el candado en memoria, que ahí alcanza
 * porque hay un solo proceso.
 */
const CLASE_CANDADO = 7411;
const enCurso = new Set<number>();

const MENSAJE =
  'Este documento se está convirtiendo en este momento. Espera unos segundos y revisa el listado antes de intentarlo otra vez.';

interface PrismaConTransaccion {
  $transaction: (fn: (tx: any) => Promise<any>, opts?: any) => Promise<any>;
}

const esPostgres = () => /^postgres(ql)?:/i.test(String(process.env.DATABASE_URL ?? ''));

export function idsDeOrigen(...valores: unknown[]): number[] {
  const ids = valores
    .flat()
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n) && n > 0);
  return [...new Set(ids)].sort((a, b) => a - b);
}

export async function conCandadoDeConversion<T>(
  prisma: PrismaConTransaccion,
  origenIds: number[],
  trabajo: () => Promise<T>,
): Promise<T> {
  if (origenIds.length === 0) return trabajo();
  if (origenIds.some((id) => enCurso.has(id))) throw new ConflictException(MENSAJE);
  origenIds.forEach((id) => enCurso.add(id));
  try {
    if (!esPostgres()) return await trabajo();
    return await prisma.$transaction(
      async (tx) => {
        for (const id of origenIds) {
          const filas: Array<{ tomado: boolean }> = await tx.$queryRaw`
            SELECT pg_try_advisory_xact_lock(${CLASE_CANDADO}::int, ${id}::int) AS tomado`;
          if (!filas?.[0]?.tomado) throw new ConflictException(MENSAJE);
        }
        return trabajo();
      },
      // La conexión solo sostiene el candado; el trabajo usa las suyas.
      { maxWait: 10_000, timeout: 300_000 },
    );
  } finally {
    origenIds.forEach((id) => enCurso.delete(id));
  }
}
