/**
 * Pedido con adelanto que al convertirse en venta sale por MENOS de lo que el
 * cliente ya pagó (se quitó un producto, se rebajó el precio): la venta queda
 * pagada y sobra plata del cliente. El sistema no devuelve dinero solo; lo que
 * hace es avisarlo para que no se pierda (PUNTO FERRETERO, 28-11).
 */

const r2 = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100;

/** Lo que sobra del adelanto; 0 si no sobra nada (tolera 1 céntimo de redondeo). */
export function excedenteDeAdelanto(cobrado: unknown, total: unknown): number {
  const sobra = r2(r2(cobrado) - r2(total));
  return sobra > 0.01 ? sobra : 0;
}

export function avisoExcedenteDeAdelanto(d: {
  venta: string;
  origen: string;
  cliente?: string | null;
  cobrado: number;
  total: number;
  moneda?: string | null;
}): { titulo: string; mensaje: string } {
  const simbolo = String(d.moneda ?? 'PEN').toUpperCase() === 'USD' ? '$' : 'S/';
  const m = (n: number) => `${simbolo} ${r2(n).toFixed(2)}`;
  const sobra = excedenteDeAdelanto(d.cobrado, d.total);
  const cliente = String(d.cliente ?? '').trim() || 'el cliente';
  return {
    titulo: `Hay ${m(sobra)} por devolver · ${d.venta}`,
    mensaje:
      `${cliente} ya había pagado ${m(d.cobrado)} en ${d.origen} y la venta ${d.venta} salió por ${m(d.total)}. ` +
      `Sobran ${m(sobra)}: devuélveselos o déjalos a cuenta de su próxima compra.`,
  };
}
