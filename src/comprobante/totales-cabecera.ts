/**
 * IGV de la cabecera del comprobante.
 *
 * La base gravada y el IGV se redondeaban cada uno por su lado. Cuando ambos
 * caen en ",xx5" suben juntos y el comprobante cobra un céntimo más de lo que
 * suman sus precios: un pedido de la tienda de S/ 115.41 (cupón prorrateado en
 * líneas gravadas y exoneradas) salía del POS como S/ 115.42 con gravadas
 * 57.31 + IGV 10.32 (bruto gravado real 67.62).
 *
 * Lo que paga el cliente por lo gravado es el bruto con IGV redondeado una sola
 * vez; el IGV es lo que queda al quitarle la base ya redondeada. Así
 * gravadas + IGV = bruto gravado al céntimo, y el total cuadra con las líneas.
 * La diferencia con el IGV redondeado aparte nunca pasa de un céntimo (muy
 * dentro de la tolerancia de SUNAT entre cabecera y líneas).
 */
const redondear = (n: number): number => parseFloat((Number(n) || 0).toFixed(2));

export function igvCabecera(gravadasCrudas: number, igvCrudo: number): number {
  return redondear(redondear(gravadasCrudas + igvCrudo) - redondear(gravadasCrudas));
}
