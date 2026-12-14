/**
 * Nota de pedido → Nota de venta (PUNTO FERRETERO, 27-11).
 *
 * El asesor levanta el pedido, que no toca el inventario, y coordina el envío.
 * Administración lo convierte en Nota de venta: ahí baja el stock. La
 * conversión reutiliza el camino de la Orden de Trabajo (`crearInformal` con
 * `comprobanteOrigenId`); aquí vive lo propio del pedido: a nombre de quién
 * queda la venta y qué pasa con el envío que ya estaba coordinado.
 */

interface PedidoDeOrigen {
  tipoDoc: string;
  usuarioId: number | null;
  vendedorCampoId: number | null;
  vendedorCampoNombre: string | null;
  usuario?: { nombre: string | null } | null;
}

/**
 * El vendedor al que queda atribuida la nota que sale de un pedido, o null si
 * no hay nada que heredar.
 *
 * - El POS mandó un vendedor (cobranza en campo): manda ese, no se hereda.
 * - El pedido ya tenía vendedor de campo: sigue siendo de él.
 * - Lo convierte otra persona (administración): queda a nombre de quien lo
 *   levantó. Si lo convierte el mismo que lo creó no hace falta marcar nada.
 */
export function vendedorHeredadoDelPedido(
  origen: PedidoDeOrigen | null | undefined,
  quien: { vendedorCampoId?: number | null; usuarioId?: number | null },
): { id: number; nombre: string | null } | null {
  if (!origen || origen.tipoDoc !== 'NP') return null;
  if (quien.vendedorCampoId != null) return null;
  if (origen.vendedorCampoId != null) {
    return { id: origen.vendedorCampoId, nombre: origen.vendedorCampoNombre ?? null };
  }
  if (origen.usuarioId != null && origen.usuarioId !== quien.usuarioId) {
    return { id: origen.usuarioId, nombre: origen.usuario?.nombre ?? null };
  }
  return null;
}

type PrismaConDespacho = {
  envioDespacho: {
    findUnique: (args: any) => Promise<any>;
    update: (args: any) => Promise<any>;
  };
  envioDespachoNota: {
    findUnique: (args: any) => Promise<any>;
    update: (args: any) => Promise<any>;
  };
};

/**
 * El envío coordinado en el pedido pasa a la nota de venta.
 *
 * Un despacho pertenece a un solo comprobante. Si se quedara en el pedido, la
 * venta aparecería "sin envío" en el Panel de Ventas y habría que coordinarlo
 * de nuevo: dos guías por un mismo paquete. Se muda el mismo despacho, con su
 * guía, sus fotos y su historial, en vez de copiarlo.
 *
 * También si el pedido viajaba dentro del envío de otra nota (varias notas, un
 * solo paquete): la que queda en ese paquete es la nota de venta.
 *
 * Devuelve qué movió, para el log.
 */
export async function mudarDespachoDelPedido(
  prisma: PrismaConDespacho,
  pedidoId: number,
  notaVentaId: number,
): Promise<'despacho' | 'agrupado' | null> {
  const propio = await prisma.envioDespacho.findUnique({
    where: { comprobanteId: pedidoId },
    select: { id: true },
  });
  if (propio) {
    await prisma.envioDespacho.update({
      where: { id: propio.id },
      data: { comprobanteId: notaVentaId },
    });
    return 'despacho';
  }
  const agrupado = await prisma.envioDespachoNota.findUnique({
    where: { comprobanteId: pedidoId },
    select: { comprobanteId: true },
  });
  if (agrupado) {
    await prisma.envioDespachoNota.update({
      where: { comprobanteId: pedidoId },
      data: { comprobanteId: notaVentaId },
    });
    return 'agrupado';
  }
  return null;
}
