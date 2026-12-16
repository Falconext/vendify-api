import { BadRequestException } from '@nestjs/common';

/**
 * Kits con tallas/colores: el kit lleva la talla concreta (la variante, que es
 * un producto real con su stock y su costo), no el producto padre. Con el padre
 * el kit descontaba un stock que nadie mira y costeaba con el costo del padre.
 *
 * Los kits que ya existían con el padre siguen funcionando y se pueden editar;
 * lo que no se permite es AGREGAR un padre con variantes activas.
 */

/** Campos extra del producto de cada ítem para resolver variantes. */
export const PRODUCTO_DE_KIT_EXTRA = {
  productoPadreId: true,
  productoPadre: { select: { imagenUrl: true } },
  _count: { select: { variantes: { where: { estado: 'ACTIVO' as const } } } },
};

/**
 * Lo que el editor de kits del panel muestra de cada producto (código, marca y
 * costo para "Te cuesta armarlo"). Sin esto, el producto que no estaba entre
 * los primeros 500 del catálogo salía "Sin costo cargado" aunque lo tuviera.
 * Solo para el panel: la tienda pública no debe recibir el costo.
 */
export const PRODUCTO_DE_KIT_PANEL = {
  codigo: true,
  costoPromedio: true,
  marca: { select: { nombre: true } },
};

/** Quita el costo de los ítems para el usuario que tiene "ocultar costos". */
export function sinCostoParaUsuario<T>(
  data: T,
  user?: { rol?: string; ocultarPrecioCosto?: boolean },
): T {
  if (user?.rol !== 'USUARIO_EMPRESA' || !user?.ocultarPrecioCosto) return data;
  const limpiar = (combo: any) => {
    for (const item of combo?.items ?? []) {
      if (item?.producto) delete item.producto.costoPromedio;
    }
    return combo;
  };
  return (Array.isArray(data) ? data.map(limpiar) : limpiar(data)) as T;
}

type ItemConProducto = { producto?: any };

/**
 * La variante sin foto propia muestra la del padre (las tiendas pintan
 * `producto.imagenUrl`), y `requiereVariante` marca el ítem que todavía apunta
 * a un padre con tallas/colores, para avisar al empresario.
 */
export function resolverItemsDeKit<C extends { items?: ItemConProducto[] }>(combo: C): C {
  if (!combo || !Array.isArray(combo.items)) return combo;
  return {
    ...combo,
    items: combo.items.map((item) => {
      const p = item.producto;
      if (!p) return item;
      const { productoPadre, _count, ...resto } = p;
      return {
        ...item,
        producto: {
          ...resto,
          imagenUrl: resto.imagenUrl || productoPadre?.imagenUrl || null,
          requiereVariante: Number(_count?.variantes ?? 0) > 0,
        },
      };
    }),
  };
}

/**
 * Rechaza los productos padre con variantes activas que no estaban ya en el
 * kit (`permitidos`): hay que elegir la talla/color.
 */
export function validarSinPadresConVariantes(
  productos: Array<{ id: number; descripcion?: string | null; _count?: { variantes?: number } }>,
  permitidos: Set<number> = new Set(),
) {
  const padres = productos.filter(
    (p) => Number(p._count?.variantes ?? 0) > 0 && !permitidos.has(p.id),
  );
  if (padres.length) {
    const nombres = padres.map((p) => String(p.descripcion || `#${p.id}`)).join(', ');
    throw new BadRequestException(
      `Elige la talla o color de: ${nombres}. Un kit lleva la variante, no el producto general.`,
    );
  }
}
