/**
 * Lo que una Orden de Trabajo ya cobró, cuando la nota de venta nace de ella.
 *
 * La conversión OT → NV ya lo descontaba al emitir, pero los caminos que tocan
 * la nota DESPUÉS no: editar la nota (la pantalla trae el adelanto de la OT y se
 * registraba como cobro nuevo) y coordinar el envío con adelanto (miraba solo
 * los pagos de la nota). LINNA MODA (Pierre, 19-11): OT01-20 de S/155 con S/50
 * de adelanto → NV01-96 editada → otro Pago de S/50 → caja con S/205. Había 4
 * notas así, S/250 inflados.
 *
 * El cobro de la OT queda en la OT, con su fecha real; la nota solo registra lo
 * que entra de nuevo.
 */

type PrismaLike = {
  comprobante: { findUnique: (args: any) => Promise<any> };
  pago: { aggregate: (args: any) => Promise<any> };
};

const r2 = (n: number) => Math.round((Number(n) || 0) * 100 + Number.EPSILON) / 100;

/**
 * Documentos que se convierten en Nota de venta sin dejar de ser previos a la
 * venta: la Orden de Trabajo y, desde PUNTO FERRETERO (27-11), la Nota de
 * pedido. Lo que cobraron (el adelanto) se queda en ellos.
 */
export const ORIGENES_DE_NOTA_DE_VENTA = ['OT', 'NP'];

/**
 * Monto cobrado en la OT o la Nota de pedido de la que salió
 * `comprobanteOrigenId`. 0 si no hay origen o el origen es otra cosa (las
 * NV→boleta tienen su propia cuenta).
 * Misma regla que `validarOrigenDeConversion`: el mayor entre sus pagos y, si
 * figura COMPLETADO sin filas de pago, su total.
 */
export async function cobradoEnOrigenOT(
  prisma: PrismaLike,
  comprobanteOrigenId?: number | null,
): Promise<number> {
  if (!comprobanteOrigenId) return 0;
  const origen = await prisma.comprobante.findUnique({
    where: { id: Number(comprobanteOrigenId) },
    select: { tipoDoc: true, estadoPago: true, mtoImpVenta: true },
  });
  if (!origen || !ORIGENES_DE_NOTA_DE_VENTA.includes(origen.tipoDoc)) return 0;
  const { _sum } = await prisma.pago.aggregate({
    where: { comprobanteId: Number(comprobanteOrigenId) },
    _sum: { monto: true },
  });
  return Math.max(
    r2(Number(_sum?.monto || 0)),
    origen.estadoPago === 'COMPLETADO' ? r2(Number(origen.mtoImpVenta || 0)) : 0,
  );
}

/**
 * Quita `monto` de las líneas de pago, de la primera a la última. Las líneas
 * que quedan en 0 se descartan. Lo usa la edición: de lo que manda la pantalla,
 * la parte que ya cobró la OT no se vuelve a registrar.
 */
export function descontarDeLineas<T extends { amount: number }>(
  lineas: T[],
  monto: number,
): T[] {
  let resta = r2(monto);
  const out: T[] = [];
  for (const l of lineas) {
    const amount = r2(l.amount);
    const quita = Math.min(amount, Math.max(0, resta));
    resta = r2(resta - quita);
    const queda = r2(amount - quita);
    if (queda > 0) out.push({ ...l, amount: queda });
  }
  return out;
}
