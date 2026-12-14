/**
 * Reporte de Métodos de pago: qué cobros se listan y de dónde sale cada dato.
 *
 * Un cobro es plata que entró, aunque la nota en que se registró se haya
 * convertido después en boleta o factura. Antes el reporte escondía los cobros
 * de las notas convertidas y en su lugar mostraba el formal "sin pago" con la
 * copia que guardó la conversión (`paymentDetails`): cuenta, N° de operación y
 * fecha no eran los reales. IRBA (23-11) cobró S/ 1,372.90 a la CUENTA LIBRE y
 * el reporte decía BCP PRINCIPAL con la referencia "1372.9".
 */
import { formalDeNota } from '../comprobante/convertidos';

interface DocumentoRef {
  tipoDoc: string;
  serie: string;
  correlativo: number;
}

/** "01 F0A1-00000017", como sale en los reportes. */
export const etiquetaDocumento = (c: DocumentoRef): string =>
  `${c.tipoDoc} ${c.serie}-${String(c.correlativo).padStart(8, '0')}`;

/** Formal en que terminó la nota del cobro ("01 F0A1-00000017"), o null. */
export const convertidoEnEtiqueta = (nota: any): string | null => {
  const formal = formalDeNota(nota);
  return formal ? etiquetaDocumento(formal) : null;
};

/**
 * El formal que sale de convertir una nota cobrada no tiene cobros propios: la
 * plata entró con la nota y ya está en la lista. Solo cuenta como respaldo si
 * ni su nota de origen ni las que se facturaron con él tienen cobros.
 */
export const FORMAL_SIN_COBROS_EN_SUS_NOTAS = {
  NOT: {
    OR: [
      { comprobanteOrigen: { is: { pagos: { some: {} } } } },
      { origenesExtra: { some: { origen: { pagos: { some: {} } } } } },
    ],
  },
};
