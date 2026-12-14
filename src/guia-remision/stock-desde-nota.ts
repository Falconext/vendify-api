import { BadRequestException } from '@nestjs/common';

/**
 * Reglas del stock de una guía hecha desde un documento (PUNTO FERRETERO
 * 19-11). Al cliente que no pide boleta se le despacha con la guía desde su
 * nota de pedido: ahí sale el stock. El stock baja UNA sola vez por pedido: con
 * la nota (si el administrador marcó descontar), con la guía, o con la boleta.
 */
export function debeDescontarDesdeOrigen(
  origen: { tipoDoc?: string | null; estadoEnvioSunat?: string | null } | null | undefined,
  /** Unidades que la nota ya tiene fuera (salidas − devoluciones). */
  stockFueraDeNota: number,
): boolean {
  if (!origen) return false;
  // Factura, boleta y nota de venta ya descontaron al emitirse; la cotización
  // no es una venta.
  if (String(origen.tipoDoc).toUpperCase() !== 'NP') return false;
  if (String(origen.estadoEnvioSunat ?? '').toUpperCase() === 'ANULADO') return false;
  // La nota ya descontó (casilla del administrador u otra guía anterior).
  return !(stockFueraDeNota > 0);
}

/** El motivo es obligatorio: queda en el historial y en el kardex. */
export function motivoDeBaja(motivo: unknown): string {
  const texto = String(motivo ?? '').replace(/\s+/g, ' ').trim();
  if (texto.length < 3) {
    throw new BadRequestException('Escribe el motivo de la baja (por ejemplo: "Retorno de mercadería").');
  }
  return texto.slice(0, 300);
}
