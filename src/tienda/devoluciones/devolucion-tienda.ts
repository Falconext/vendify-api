/**
 * Reglas puras de las devoluciones y cambios que pide el comprador
 * (tienda/devoluciones). Sin base de datos.
 *
 * Se pide sobre un pedido ENTREGADO, dentro de los días de la política, por
 * productos y cantidades que todavía no se pidieron. Lo que vale cada unidad
 * es lo que el comprador pagó por ella: precio de la línea menos sus promos y
 * su parte de los descuentos globales (cupón, puntos), sin envío.
 */

export const MOTIVOS_DEVOLUCION = {
  TALLA: 'La talla o medida no me queda',
  DEFECTUOSO: 'Llegó dañado o con fallas',
  NO_ES_LO_PEDIDO: 'No es lo que pedí',
  NO_ME_GUSTO: 'No me gustó o cambié de opinión',
  OTRO: 'Otro motivo',
} as const;
export type MotivoDevolucion = keyof typeof MOTIVOS_DEVOLUCION;

export const MAX_FOTOS_DEVOLUCION = 4;

export interface PoliticaDevoluciones {
  activo: boolean;
  diasParaPedir: number;
  permiteCambio: boolean;
  permiteReembolso: boolean;
  permiteSaldo: boolean;
  instrucciones: string | null;
}

export const POLITICA_POR_DEFECTO: Readonly<PoliticaDevoluciones> = Object.freeze({
  activo: false,
  diasParaPedir: 7,
  permiteCambio: true,
  permiteReembolso: true,
  permiteSaldo: true,
  instrucciones: null,
});

export function politicaDe(fila: Partial<PoliticaDevoluciones> | null | undefined): PoliticaDevoluciones {
  if (!fila) return { ...POLITICA_POR_DEFECTO };
  return {
    activo: fila.activo === true,
    diasParaPedir: Math.min(365, Math.max(1, Math.trunc(Number(fila.diasParaPedir ?? 7)) || 7)),
    permiteCambio: fila.permiteCambio !== false,
    permiteReembolso: fila.permiteReembolso !== false,
    permiteSaldo: fila.permiteSaldo !== false,
    instrucciones: fila.instrucciones?.trim() || null,
  };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const DIA_MS = 86_400_000;

/**
 * Días que le quedan para pedirla, contando el día en curso (recién
 * entregado con 7 días de política: 7). Negativo = ya venció.
 */
export function diasRestantes(entregadoEn: Date, dias: number, ahora: Date): number {
  const ms = entregadoEn.getTime() + dias * DIA_MS - ahora.getTime();
  return ms < 0 ? -1 : Math.ceil(ms / DIA_MS);
}

export interface ItemDelPedido {
  id: number;
  productoId: number;
  cantidad: number;
  subtotal: unknown;
  descuentoPromocion?: unknown;
  descripcion: string;
}

export interface ItemDevuelto {
  itemPedidoId: number;
  productoId: number;
  descripcion: string;
  cantidad: number;
  montoUnitario: number;
}

export interface Devolvible extends Omit<ItemDevuelto, 'cantidad'> {
  /** Cuántas unidades todavía se pueden pedir. */
  disponible: number;
  comprado: number;
}

/**
 * Lo que se puede devolver de cada línea: lo comprado menos lo que ya está
 * en otras solicitudes (las rechazadas no cuentan), a lo que pagó por unidad.
 */
export function devolvibles(
  pedido: { total: unknown; costoEnvio?: unknown; items: ItemDelPedido[] },
  previas: Array<{ estado: string; items: unknown }>,
): Devolvible[] {
  const netas = pedido.items.map((i) => Math.max(0, num(i.subtotal) - num(i.descuentoPromocion)));
  const bruto = netas.reduce((a, n) => a + n, 0);
  const pagado = Math.max(0, num(pedido.total) - num(pedido.costoEnvio));
  // Cupón y puntos se reparten en proporción a lo que vale cada línea.
  const factor = bruto > 0 ? Math.min(1, pagado / bruto) : 0;
  const pedidas = new Map<number, number>();
  for (const d of previas) {
    if (d.estado === 'RECHAZADA') continue;
    for (const it of itemsDe(d.items)) pedidas.set(it.itemPedidoId, (pedidas.get(it.itemPedidoId) ?? 0) + it.cantidad);
  }
  return pedido.items.map((i, idx) => {
    const cantidad = Math.max(1, Math.trunc(num(i.cantidad)));
    return {
      itemPedidoId: i.id,
      productoId: i.productoId,
      descripcion: i.descripcion,
      comprado: cantidad,
      disponible: Math.max(0, cantidad - (pedidas.get(i.id) ?? 0)),
      montoUnitario: r2((netas[idx] / cantidad) * factor),
    };
  });
}

/** `items` guardado en la solicitud (JSON) → lista tipada; lo que no cuadre se descarta. */
export function itemsDe(v: unknown): ItemDevuelto[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    const it = (x ?? {}) as Record<string, unknown>;
    const itemPedidoId = Math.trunc(num(it.itemPedidoId));
    const cantidad = Math.trunc(num(it.cantidad));
    if (itemPedidoId <= 0 || cantidad <= 0) return [];
    return [
      {
        itemPedidoId,
        productoId: Math.trunc(num(it.productoId)),
        descripcion: String(it.descripcion ?? ''),
        cantidad,
        montoUnitario: r2(num(it.montoUnitario)),
      },
    ];
  });
}

export const montoDe = (items: ItemDevuelto[]) => r2(items.reduce((s, i) => s + i.cantidad * i.montoUnitario, 0));

/**
 * Arma los ítems de una solicitud a partir de lo que eligió el comprador.
 * Devuelve el motivo si pide algo que no está o más de lo que puede.
 */
export function armarItems(
  pedidos: Array<{ itemPedidoId: number; cantidad: number }>,
  disponibles: Devolvible[],
): { ok: true; items: ItemDevuelto[] } | { ok: false; motivo: string } {
  const porId = new Map(disponibles.map((d) => [d.itemPedidoId, d]));
  const juntos = new Map<number, number>();
  for (const p of pedidos ?? []) {
    const c = Math.trunc(num(p?.cantidad));
    if (c > 0) juntos.set(Math.trunc(num(p.itemPedidoId)), (juntos.get(Math.trunc(num(p.itemPedidoId))) ?? 0) + c);
  }
  if (!juntos.size) return { ok: false, motivo: 'Elige qué productos quieres devolver o cambiar.' };
  const items: ItemDevuelto[] = [];
  for (const [id, cantidad] of juntos) {
    const d = porId.get(id);
    if (!d) return { ok: false, motivo: 'Ese producto no está en tu pedido.' };
    if (cantidad > d.disponible) {
      return {
        ok: false,
        motivo: d.disponible > 0
          ? `De «${d.descripcion}» puedes pedir hasta ${d.disponible}.`
          : `«${d.descripcion}» ya tiene una solicitud.`,
      };
    }
    items.push({ itemPedidoId: id, productoId: d.productoId, descripcion: d.descripcion, cantidad, montoUnitario: d.montoUnitario });
  }
  return { ok: true, items };
}

export type EstadoDevolucion = 'SOLICITADA' | 'APROBADA' | 'RECHAZADA' | 'RECIBIDA' | 'RESUELTA';

/** A qué estados puede pasar una solicitud. Rechazada y resuelta son finales. */
export const SIGUIENTES: Record<EstadoDevolucion, EstadoDevolucion[]> = {
  SOLICITADA: ['APROBADA', 'RECHAZADA'],
  APROBADA: ['RECIBIDA', 'RESUELTA', 'RECHAZADA'],
  RECIBIDA: ['RESUELTA'],
  RECHAZADA: [],
  RESUELTA: [],
};

export const puedePasar = (de: EstadoDevolucion, a: EstadoDevolucion) => SIGUIENTES[de]?.includes(a) ?? false;

/** DV- + 6 caracteres sin los que se confunden (0/O, 1/I/L). */
export function generarCodigoDevolucion(aleatorio: (max: number) => number): string {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += A[aleatorio(A.length)];
  return `DV-${s}`;
}

/** Últimos 9 dígitos de un celular (lo que guarda el pedido puede traer +51). */
export const ultimos9 = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(-9);
