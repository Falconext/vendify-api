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
 * Descuento que NO puso el cajero y que puede ir en la venta: el del pedido de
 * la tienda que se está documentando (ComprobanteService.descuentoAutorizadoDelPedido).
 *  - `total`: promociones + cupón del pedido.
 *  - `enLineas`: la parte que va por línea (promociones: 2x1, 2do al 50 %…);
 *    el POS la precarga como descuento % de esas líneas.
 *  - `productos`: las únicas líneas que pueden llevar ese descuento %.
 * Un número suelto es el cupón de antes (todo global, nada por línea).
 */
export interface DescuentoAutorizado {
  total: number;
  enLineas?: number;
  productos?: number[];
}

const comoAutorizado = (d: number | DescuentoAutorizado | undefined): DescuentoAutorizado =>
  typeof d === 'number' || d == null ? { total: Number(d ?? 0) || 0, enLineas: 0, productos: [] } : d;

/**
 * Pasa si la venta no rebaja más que lo autorizado. El descuento que de
 * verdad se aplica es la rebaja de las líneas (lista − precio cobrado) más
 * los globales que el backend resta aparte; el campo `descuento` del POS ya
 * es ese total. Se mira el mayor de los dos para que mover descuento de un
 * lado a otro no sirva para dar más.
 */
export function verificarSinDescuentos(
  user: { rol?: string; bloquearDescuentos?: boolean } | undefined,
  dto: any,
  autorizado: number | DescuentoAutorizado = 0,
) {
  if (user?.rol !== 'USUARIO_EMPRESA' || !user.bloquearDescuentos) return;
  const detalles: any[] = Array.isArray(dto?.detalles) ? dto.detalles : [];
  const global = CAMPOS_GLOBALES.some((c) => Number(dto?.[c] ?? 0) > 0);
  const conPorcentaje = detalles.filter((d) => Number(d?.descuento ?? 0) > 0);
  const lineaRebajada = detalles.some(
    (d: any) =>
      d?.precioUnitarioOriginal != null &&
      d?.nuevoValorUnitario != null &&
      Number(d.nuevoValorUnitario) < Number(d.precioUnitarioOriginal) - TOLERANCIA_LINEA,
  );
  if (!global && !conPorcentaje.length && !lineaRebajada) return;

  const { total, enLineas = 0, productos = [] } = comoAutorizado(autorizado);
  if (total > 0 && !(Number(dto?.descuentoPorcOT ?? 0) > 0)) {
    // Descuento % por línea solo el de las promos del pedido, en sus productos,
    // y medible (con precio de lista).
    const permitidos = new Set(productos.map(Number));
    const porcentajeValido = conPorcentaje.every(
      (d) =>
        enLineas > 0 &&
        permitidos.has(Number(d?.productoId)) &&
        d?.precioUnitarioOriginal != null &&
        d?.nuevoValorUnitario != null,
    );
    const rebajaPorcentaje = conPorcentaje.reduce(
      (s: number, d: any) =>
        s + Number(d.precioUnitarioOriginal) * (Number(d.cantidad) || 0) * (Number(d.descuento) / 100),
      0,
    );
    const rebajaLineas = detalles.reduce((suma: number, d: any) => {
      if (d?.precioUnitarioOriginal == null || d?.nuevoValorUnitario == null) return suma;
      const rebaja = Number(d.precioUnitarioOriginal) - Number(d.nuevoValorUnitario);
      return rebaja > 0 ? suma + rebaja * (Number(d.cantidad) || 0) : suma;
    }, 0);
    const globalesAplicados = ['montoDescuentoGlobal', 'cotizDescuento', 'descuentoOT'].reduce(
      (s, c) => s + Math.max(0, Number(dto?.[c] ?? 0) || 0),
      0,
    );
    const declarado = Math.max(0, Number(dto?.descuento ?? 0) || 0);
    const aplicado = Math.max(rebajaLineas + globalesAplicados, declarado);
    const tope = total + TOLERANCIA_AUTORIZADO;
    if (
      porcentajeValido &&
      rebajaPorcentaje <= enLineas + TOLERANCIA_AUTORIZADO &&
      aplicado <= tope
    ) {
      return;
    }
  }
  throw new ForbiddenException(
    'No tienes permiso para dar descuentos. Pídele a tu administrador que lo aplique o que te lo habilite en Usuarios.',
  );
}
