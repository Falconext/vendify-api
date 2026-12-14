import { ForbiddenException } from '@nestjs/common';

/**
 * Cajero con `bloquearDescuentos`: no rebaja la venta ni la cotización.
 *
 * El POS pliega el descuento por línea (y el global de boleta/factura) dentro
 * de `nuevoValorUnitario` y manda aparte el precio de lista en
 * `precioUnitarioOriginal`; por eso una línea más barata que su precio de
 * lista cuenta como descuento. El global viaja en `descuento` /
 * `montoDescuentoGlobal`, el de cotización en `cotizDescuento` y el de OT en
 * `descuentoOT` / `descuentoPorcOT`.
 *
 * Bajar el precio a mano lo cubre `bloquearEdicionPrecioVenta`, no esto.
 * ADMIN_EMPRESA no se restringe nunca.
 */
const CAMPOS_GLOBALES = [
  'descuento',
  'montoDescuentoGlobal',
  'cotizDescuento',
  'descuentoOT',
  'descuentoPorcOT',
] as const;

/** Precio de lista no puede ser menor que esto sin contar como rebaja. */
const TOLERANCIA_LINEA = 0.005;

/**
 * Tolerancia para el descuento ya autorizado: el POS reparte el descuento
 * global en el valor unitario de cada línea y el redondeo puede mover unos
 * céntimos.
 */
const TOLERANCIA_AUTORIZADO = 0.05;

/**
 * @param descuentoAutorizado descuento que NO puso el cajero y que puede ir
 *   en la venta (el cupón de la tienda de un pedido, ver
 *   ComprobanteService.descuentoCuponDelPedido). Pasa si la venta no rebaja
 *   más que eso ni trae descuento por línea propio.
 */
export function verificarSinDescuentos(
  user: { rol?: string; bloquearDescuentos?: boolean } | undefined,
  dto: any,
  descuentoAutorizado = 0,
) {
  if (user?.rol !== 'USUARIO_EMPRESA' || !user.bloquearDescuentos) return;
  const detalles: any[] = Array.isArray(dto?.detalles) ? dto.detalles : [];
  const global = CAMPOS_GLOBALES.some((c) => Number(dto?.[c] ?? 0) > 0);
  const porcentajeEnLinea = detalles.some((d) => Number(d?.descuento ?? 0) > 0);
  const lineaRebajada = detalles.some(
    (d: any) =>
      d?.precioUnitarioOriginal != null &&
      d?.nuevoValorUnitario != null &&
      Number(d.nuevoValorUnitario) < Number(d.precioUnitarioOriginal) - TOLERANCIA_LINEA,
  );
  if (!global && !porcentajeEnLinea && !lineaRebajada) return;

  if (descuentoAutorizado > 0 && !porcentajeEnLinea) {
    const maxGlobal = Math.max(0, ...CAMPOS_GLOBALES.map((c) => Number(dto?.[c] ?? 0) || 0));
    const rebajaLineas = detalles.reduce((suma: number, d: any) => {
      if (d?.precioUnitarioOriginal == null || d?.nuevoValorUnitario == null) return suma;
      const rebaja = Number(d.precioUnitarioOriginal) - Number(d.nuevoValorUnitario);
      return rebaja > 0 ? suma + rebaja * (Number(d.cantidad) || 0) : suma;
    }, 0);
    const tope = descuentoAutorizado + TOLERANCIA_AUTORIZADO;
    if (maxGlobal <= tope && rebajaLineas <= tope) return;
  }
  throw new ForbiddenException(
    'No tienes permiso para dar descuentos. Pídele a tu administrador que lo aplique o que te lo habilite en Usuarios.',
  );
}
