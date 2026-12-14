import type { PrismaService } from '../prisma/prisma.service';

type Db = Pick<PrismaService, 'producto' | 'categoria'>;

/**
 * Categorías de cada línea del carrito para cupones y promociones por
 * categoría o producto: la principal, las extra y sus madres; si la línea es
 * una variante, también las del producto padre (las variantes no suelen tener
 * categoría propia) y el id del padre (para "este producto" con tallas).
 */
export async function lineasConCategorias<T extends { productoId: number }>(
  db: Db,
  empresaId: number,
  lineas: T[],
): Promise<Array<T & { productoPadreId: number | null; categoriaIds: number[] }>> {
  const ids = [...new Set(lineas.map((l) => l.productoId))];
  const productos = ids.length
    ? await db.producto.findMany({
        where: { id: { in: ids }, empresaId },
        select: {
          id: true,
          productoPadreId: true,
          categoriaId: true,
          categoriasExtra: { select: { categoriaId: true } },
          productoPadre: { select: { categoriaId: true, categoriasExtra: { select: { categoriaId: true } } } },
        },
      })
    : [];
  const directas = new Map<number, { padre: number | null; categorias: number[] }>();
  const todas = new Set<number>();
  for (const p of productos) {
    const cats = [
      p.categoriaId,
      ...p.categoriasExtra.map((c) => c.categoriaId),
      p.productoPadre?.categoriaId,
      ...(p.productoPadre?.categoriasExtra ?? []).map((c) => c.categoriaId),
    ].filter((c): c is number => typeof c === 'number');
    cats.forEach((c) => todas.add(c));
    directas.set(p.id, { padre: p.productoPadreId, categorias: cats });
  }
  // Subcategoría → también cuenta como su categoría madre.
  const madres = todas.size
    ? await db.categoria.findMany({
        where: { id: { in: [...todas] }, padreId: { not: null } },
        select: { id: true, padreId: true },
      })
    : [];
  const madreDe = new Map(madres.map((m) => [m.id, m.padreId as number]));
  return lineas.map((l) => {
    const info = directas.get(l.productoId);
    const cats = info?.categorias ?? [];
    return {
      ...l,
      productoPadreId: info?.padre ?? null,
      categoriaIds: [...new Set([...cats, ...cats.map((c) => madreDe.get(c)).filter((c): c is number => c != null)])],
    };
  });
}
