/**
 * La boleta o factura que sale de una nota ya cobrada no es plata nueva.
 *
 * Al convertir una nota cobrada, los pagos se quedan en la nota (no se copian
 * al formal) y el formal queda "de contado sin pagos". Los arqueos que suman
 * los formales de contado sin pagos lo tomaban como una venta cobrada más: el
 * mismo dinero entraba dos veces, una por los pagos de la nota y otra por el
 * total del formal. En noviembre, en IRBA, el arqueo de Contabilidad sumaba
 * así más de S/ 43,000 que nunca entraron.
 *
 * Una nota cuenta como cobrada si tiene pagos o si figura COMPLETADO sin
 * filas de pago (las antiguas): en ese caso los arqueos ya la cuentan por su
 * total. Se mira la nota de origen y las que se facturaron junto con ella.
 */
const NOTA_COBRADA = {
  OR: [{ pagos: { some: {} } }, { estadoPago: 'COMPLETADO' as const }],
};

/** Filtro Prisma: formales cuya nota (o alguna de sus notas) ya se cobró. */
export const FORMAL_DE_NOTA_COBRADA = {
  OR: [
    { comprobanteOrigen: { is: NOTA_COBRADA } },
    { origenesExtra: { some: { origen: NOTA_COBRADA } } },
  ],
};

/** Select para saber, en memoria, si el formal viene de una nota cobrada. */
export const SELECT_NOTA_COBRADA = {
  comprobanteOrigen: {
    select: { serie: true, correlativo: true, estadoPago: true, _count: { select: { pagos: true } } },
  },
  origenesExtra: {
    select: { origen: { select: { estadoPago: true, _count: { select: { pagos: true } } } } },
  },
};

const notaCobrada = (n: any): boolean =>
  !!n && (Number(n._count?.pagos ?? 0) > 0 || String(n.estadoPago) === 'COMPLETADO');

/** ¿El formal (traído con SELECT_NOTA_COBRADA) viene de una nota ya cobrada? */
export const esFormalDeNotaCobrada = (c: any): boolean =>
  notaCobrada(c?.comprobanteOrigen) ||
  (c?.origenesExtra ?? []).some((x: any) => notaCobrada(x?.origen));
