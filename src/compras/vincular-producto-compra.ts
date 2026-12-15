/**
 * Pistas para vincular una línea de factura (foto/IA) con un producto.
 *
 * PUNTO FERRETERO 19-11: la factura decía "CORTADORA DE PLASMA CUT-60P REDBO"
 * sin columna de código, y el producto se llamaba "CORTADORA DE PLASMA" con
 * código CUT-60P. No se vinculó (solo se buscaba el código en su columna y la
 * descripción de la factura DENTRO de la del producto, no al revés), la línea
 * quedó suelta y la compra no sumó stock.
 */

/**
 * Palabras de la descripción que parecen un código: llevan letras y números
 * (CUT-60P, IPC1012/220V, 7750885001234) o son números largos (código de barras).
 */
export function codigosEnDescripcion(descripcion: string): string[] {
  const vistos = new Set<string>();
  for (const crudo of String(descripcion ?? '').split(/[\s,;()]+/)) {
    const t = crudo.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
    if (t.length < 4) continue;
    const tieneLetra = /[A-Za-z]/.test(t);
    const tieneNumero = /\d/.test(t);
    const barras = /^\d{8,14}$/.test(t);
    if ((tieneLetra && tieneNumero) || barras) vistos.add(t.toUpperCase());
  }
  return [...vistos];
}

/** Largo mínimo para aceptar "la factura contiene la descripción del producto". */
export const MIN_DESCRIPCION_CONTENIDA = 10;
