import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/**
 * Un modelo con tallas o colores no tiene stock propio: el de cada sede es la
 * suma de sus variantes, y se recalcula cada vez que una de ellas se mueve
 * (`sincronizarStockPadre`). Si un traslado o un ajuste mueve el stock del
 * modelo, la próxima venta de una talla lo vuelve a calcular y lo movido
 * desaparece.
 *
 * Mascootas (06-12): trasladaron 8 "Training Pads Pet + Carbón 8 Capas" del
 * Rímac a Santa Catalina sobre el modelo. Santa Catalina quedó en 9, la talla L
 * siguió en 1, y al vender una L en el Rímac el modelo volvió a 1 y 11. El POS
 * rechazaba la venta con "Disponible para venta: 1".
 */

/** Cuántas opciones se nombran en el mensaje antes de cortar con "…". */
const MAX_OPCIONES = 6;

interface VarianteDelModelo {
  descripcion: string | null;
  valoresAtributos: unknown;
}

/** "L", "Azul / M": los valores de la variante, o lo que agrega al nombre del modelo. */
export function nombreCorto(modelo: string, variante: VarianteDelModelo): string {
  const valores =
    variante.valoresAtributos && typeof variante.valoresAtributos === 'object'
      ? Object.values(variante.valoresAtributos as Record<string, unknown>)
          .map((v) => String(v ?? '').trim())
          .filter(Boolean)
      : [];
  if (valores.length > 0) return valores.join(' / ');
  const desc = String(variante.descripcion ?? '').trim();
  const resto = desc.startsWith(modelo) ? desc.slice(modelo.length) : desc;
  return resto.replace(/^[\s\-–—·:]+/, '').trim() || desc;
}

/** «X» tiene tallas/colores: elige cuál trasladas (L, XL…). */
export function mensajeModeloConVariantes(
  modelo: string,
  opciones: string[],
  verbo: string,
): string {
  const unicas = Array.from(new Set(opciones.filter(Boolean)));
  const lista = unicas.slice(0, MAX_OPCIONES).join(', ');
  const mas = unicas.length > MAX_OPCIONES ? '…' : '';
  return `«${modelo}» tiene tallas/colores: elige cuál ${verbo}${lista ? ` (${lista}${mas})` : ''}.`;
}

/**
 * Rechaza mover stock de un modelo con variantes ACTIVAS. Solo cuentan las
 * activas porque son las que suma el recálculo del modelo.
 */
export async function exigirSinVariantes(
  client: Pick<Prisma.TransactionClient, 'producto'>,
  empresaId: number,
  productoIds: number[],
  verbo: string,
): Promise<void> {
  const ids = Array.from(new Set(productoIds.map(Number))).filter((id) => id > 0);
  if (ids.length === 0) return;
  const modelos = await client.producto.findMany({
    where: {
      id: { in: ids },
      empresaId,
      variantes: { some: { estado: 'ACTIVO' } },
    },
    select: {
      descripcion: true,
      variantes: {
        where: { estado: 'ACTIVO' },
        select: { descripcion: true, valoresAtributos: true },
        orderBy: { id: 'asc' },
      },
    },
  });
  const modelo = modelos[0];
  if (!modelo) return;
  const nombre = String(modelo.descripcion ?? '').trim();
  throw new BadRequestException(
    mensajeModeloConVariantes(
      nombre,
      modelo.variantes.map((v) => nombreCorto(nombre, v)),
      verbo,
    ),
  );
}
