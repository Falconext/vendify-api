import { BadRequestException } from '@nestjs/common';

/**
 * Fecha de un pago a proveedor.
 *
 * Pedido de un cliente (02-12): el pago se hace por transferencia y se anota
 * días después; quedaba con la fecha en que se anotó y no cuadraba con el
 * estado de cuenta del banco. El usuario puede elegir el día (YYYY-MM-DD, día
 * de Lima): no futuro ni anterior a la emisión de la compra. Sin fecha, o con
 * la de hoy, es "ahora", como siempre.
 */

/** Día de Lima (YYYY-MM-DD) de un instante. */
export function diaLima(fecha: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(fecha);
}

export function resolverFechaPago(
  valor: unknown,
  fechaEmisionCompra: Date | null | undefined,
  ahora: Date = new Date(),
  // También lo usa el cobro de comprobantes (pago/): "de la compra" o "del comprobante".
  documento = 'de la compra',
): { fecha: Date; esHoy: boolean } {
  const texto = String(valor ?? '').trim();
  if (!texto) return { fecha: ahora, esHoy: true };
  const dia = /^(\d{4}-\d{2}-\d{2})/.exec(texto)?.[1];
  // Mediodía de Lima: ningún cambio de zona horaria lo pasa a otro día.
  const fecha = dia ? new Date(`${dia}T12:00:00-05:00`) : new Date(NaN);
  if (!dia || Number.isNaN(fecha.getTime()) || diaLima(fecha) !== dia) {
    throw new BadRequestException('La fecha de pago no es válida.');
  }
  const hoy = diaLima(ahora);
  if (dia > hoy) {
    throw new BadRequestException('La fecha de pago no puede ser posterior a hoy.');
  }
  if (fechaEmisionCompra && dia < diaLima(fechaEmisionCompra)) {
    throw new BadRequestException(
      `La fecha de pago no puede ser anterior a la emisión ${documento} (${diaLima(fechaEmisionCompra)}).`,
    );
  }
  return dia === hoy ? { fecha: ahora, esHoy: true } : { fecha, esHoy: false };
}
