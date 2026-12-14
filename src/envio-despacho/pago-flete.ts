/**
 * "Pago del flete" (PUNTO FERRETERO, 10-12): al registrar el pago final de una
 * venta con envío —o al confirmar el cobro del motorizado— el encargado anota
 * cuánto le pagó al motorizado o a la agencia por ese envío.
 *
 * Se guarda en `EnvioDespacho.costoCourier`, el mismo campo de "Pago al
 * courier" de Coordinar envío: lo que el negocio PAGA, distinto de
 * `costoEnvio`, que es lo que se le cobra al cliente. De ahí salen el reporte
 * de envíos (por repartidor / por courier) y los gastos de envío de Finanzas.
 *
 * El pago de la venta no se toca: esto solo escribe el despacho.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsNumber, Max, Min } from 'class-validator';

export const PAGO_FLETE_MAXIMO = 100000;

export class GuardarPagoFleteDto {
  @Type(() => Number)
  @IsNumber({}, { message: 'El pago del flete no es válido.' })
  @Min(0, { message: 'El pago del flete no puede ser negativo.' })
  @Max(PAGO_FLETE_MAXIMO, { message: 'El pago del flete es demasiado alto.' })
  costoCourier!: number;
}

const r2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Normaliza el monto que llega del formulario; lanza 400 si no sirve. */
export function montoDeFlete(valor: unknown): number {
  const n =
    typeof valor === 'string' ? Number(valor.replace(',', '.')) : Number(valor);
  if (valor === null || valor === '' || !Number.isFinite(n)) {
    throw new BadRequestException('El pago del flete no es válido.');
  }
  if (n < 0)
    throw new BadRequestException('El pago del flete no puede ser negativo.');
  if (n > PAGO_FLETE_MAXIMO)
    throw new BadRequestException('El pago del flete es demasiado alto.');
  return r2(n);
}

const referencia = (
  c?: { serie?: string | null; correlativo?: number | string | null } | null,
) =>
  c?.serie
    ? `${c.serie}-${String(c.correlativo ?? '').padStart(8, '0')}`
    : null;

export type DespachoDeFlete = {
  id: number;
  costoCourier: number | null;
  transportista: string | null;
  comprobanteId: number | null;
  /** El envío es de otra nota (esta viaja en su paquete): el pago es del paquete. */
  agrupadaEn: string | null;
};

/**
 * El despacho de la venta: el suyo, o el de la nota en cuyo paquete viaja.
 * `null` si la venta no tiene envío. La venta tiene que ser de la empresa.
 */
export async function despachoDeVenta(
  prisma: any,
  comprobanteId: number,
  empresaId: number,
): Promise<DespachoDeFlete | null> {
  const venta = await prisma.comprobante.findFirst({
    where: { id: comprobanteId, empresaId },
    select: { id: true },
  });
  if (!venta) throw new NotFoundException('Comprobante no encontrado.');

  const select = {
    id: true,
    costoCourier: true,
    transportista: true,
    comprobanteId: true,
    comprobante: { select: { serie: true, correlativo: true } },
  };
  const propio = await prisma.envioDespacho.findUnique({
    where: { comprobanteId },
    select,
  });
  if (propio) {
    return {
      id: propio.id,
      costoCourier: propio.costoCourier ?? null,
      transportista: propio.transportista ?? null,
      comprobanteId: propio.comprobanteId ?? null,
      agrupadaEn: null,
    };
  }
  const nota = await prisma.envioDespachoNota.findUnique({
    where: { comprobanteId },
    select: { despacho: { select } },
  });
  const d = nota?.despacho;
  if (!d) return null;
  return {
    id: d.id,
    costoCourier: d.costoCourier ?? null,
    transportista: d.transportista ?? null,
    comprobanteId: d.comprobanteId ?? null,
    agrupadaEn: referencia(d.comprobante),
  };
}

/** Lo que el formulario necesita para mostrar (o no) el campo. */
export async function leerPagoFlete(
  prisma: any,
  comprobanteId: number,
  empresaId: number,
) {
  const d = await despachoDeVenta(prisma, comprobanteId, empresaId);
  if (!d) return { tieneDespacho: false as const };
  return {
    tieneDespacho: true as const,
    costoCourier: d.costoCourier,
    transportista: d.transportista,
    agrupadaEn: d.agrupadaEn,
  };
}

/** Escribe el pago del flete del envío de la venta. 404 si no tiene envío. */
export async function guardarPagoFlete(
  prisma: any,
  comprobanteId: number,
  empresaId: number,
  valor: unknown,
) {
  const monto = montoDeFlete(valor);
  const d = await despachoDeVenta(prisma, comprobanteId, empresaId);
  if (!d)
    throw new NotFoundException(
      'Esta venta no tiene envío: no hay flete que anotar.',
    );
  await prisma.envioDespacho.update({
    where: { id: d.id },
    data: { costoCourier: monto },
  });
  return {
    tieneDespacho: true as const,
    costoCourier: monto,
    anterior: d.costoCourier,
    transportista: d.transportista,
    agrupadaEn: d.agrupadaEn,
  };
}
