/**
 * Promociones de la tienda → comprobante: cuadra al céntimo con IGV correcto.
 *
 * El pedido guarda en cada línea lo que la promo le descontó
 * (`descuentoPromocion`) y el total. "Generar nota" (lineasDeNotaVenta) baja
 * el precio SOLO de esas líneas y reparte el cupón aparte; el punto de venta
 * precarga la promo como descuento % de la línea y el cupón como global. Aquí
 * se pasa por el cálculo real del comprobante (cargarProductosYDetalles) y se
 * exige: gravadas + IGV + exoneradas + inafectas = total del pedido; el IGV es
 * el 18 % de lo gravado ya rebajado; un exonerado gratis no toca el IGV.
 */
import { ComprobanteService } from '../comprobante/comprobante.service';
import { aplicarDescuentoGlobal } from '../comprobante/descuento-global';
import { lineasDeNotaVenta, textoPromocionesDelPedido } from './pedido-nota-venta';
import { redondear2, type CuponParaEvaluar } from './cupones/cupon-tienda';
import { cotizarCarrito } from './promociones/cotizacion-tienda';
import type { PromocionParaEvaluar } from './promociones/promocion-tienda';
import { verificarSinDescuentos } from '../usuarios/sin-descuentos.util';

type Afectacion = '10' | '20' | '30';
const PRODUCTOS: Record<number, { precio: number; afectacion: Afectacion }> = {
  1: { precio: 20, afectacion: '10' },
  2: { precio: 39.9, afectacion: '10' },
  3: { precio: 12.5, afectacion: '20' },
  4: { precio: 7.33, afectacion: '30' },
  5: { precio: 9.99, afectacion: '10' },
};

function servicio() {
  const prisma = {
    empresa: { findUnique: jest.fn().mockResolvedValue({ leyAmazonia: false }) },
    producto: {
      findMany: jest.fn(async ({ where }: any) =>
        (where.id.in as number[]).map((id) => ({
          id,
          descripcion: `PRODUCTO ${id}`,
          precioUnitario: PRODUCTOS[id].precio,
          tipoAfectacionIGV: PRODUCTOS[id].afectacion,
          igvPorcentaje: PRODUCTOS[id].afectacion === '10' ? 18 : 0,
          unidadMedida: { codigo: 'NIU' },
          estado: 'ACTIVO',
          empresaId: 1,
        })),
      ),
    },
  };
  const deps = Array(7).fill({}) as [any, any, any, any, any, any, any];
  return new ComprobanteService(prisma as any, ...deps) as any;
}

const AHORA = new Date('2026-11-20T15:00:00Z');
const promo = (p: Partial<PromocionParaEvaluar>): PromocionParaEvaluar => ({
  id: p.id ?? 1,
  nombre: p.nombre ?? '2x1',
  tipo: 'COMPRA_X_LLEVA_Y',
  activo: true,
  alcance: 'TODO',
  cantidadCompra: 1,
  cantidadLleva: 1,
  beneficio: 'GRATIS',
  ...p,
});

/** Pedido como lo deja crearPedido (mismo motor que el servidor). */
function pedido(
  items: Array<[number, number]>,
  promos: PromocionParaEvaluar[],
  opts: { envio?: number; cupon?: CuponParaEvaluar } = {},
) {
  const lineas = items.map(([productoId, cantidad]) => ({
    productoId,
    unidades: cantidad,
    precioUnidad: PRODUCTOS[productoId].precio,
    subtotal: PRODUCTOS[productoId].precio * cantidad,
  }));
  const c = cotizarCarrito({
    lineas,
    promociones: promos,
    ahora: AHORA,
    costoEnvio: opts.envio ?? 0,
    cupon: opts.cupon
      ? { cupon: opts.cupon, usos: { usosTotales: 0, usosDelCliente: 0, pedidosPreviosCliente: 0, clienteIdentificado: false } }
      : null,
  });
  return {
    items: lineas.map((l, i) => ({
      productoId: l.productoId,
      cantidad: l.unidades,
      precioUnit: l.precioUnidad,
      subtotal: l.subtotal,
      descuentoPromocion: c.promociones.descuentoPorLinea[i],
      producto: { tipoAfectacionIGV: PRODUCTOS[l.productoId].afectacion },
    })),
    subtotal: c.subtotal,
    total: c.total,
    costoEnvio: c.costoEnvio,
    descuentoCupon: c.descuentoCupon,
    descuentoPromociones: c.descuentoPromociones,
    tipoEntrega: (opts.envio ?? 0) > 0 ? 'ENVIO' : 'RECOJO',
    cotizacion: c,
  };
}

async function desglose(detalles: any[]) {
  const r = await servicio().cargarProductosYDetalles(detalles, 1);
  const total = redondear2(r.mtoOperGravadas + r.totalIGV + r.mtoOpExoneradas + r.mtoOpInafectas);
  return { ...r, total };
}

describe('Promociones → nota de venta: descuento por línea, cuadra al céntimo', () => {
  it('2x1 gravado: la línea baja a la mitad y el IGV es el de la mitad', async () => {
    const p = pedido([[1, 2]], [promo({})]);
    expect(p.total).toBe(20);
    const lineas = lineasDeNotaVenta(p);
    expect(lineas[0]).toMatchObject({ nuevoValorUnitario: 10, precioUnitarioOriginal: 20 });
    const d = await desglose(lineas);
    expect(d.total).toBe(20);
    expect(d.mtoOperGravadas).toBe(16.95);
    expect(redondear2(d.totalIGV)).toBe(3.05);
    // El ticket muestra el ahorro de la línea.
    expect(d.detalleFinal[0].mtoDescuento).toBe(20);
  });

  it('3x2 con impares (5 unidades) y envío: el envío no se toca', async () => {
    const p = pedido([[2, 5]], [promo({ cantidadCompra: 2 })], { envio: 10 });
    expect(p.descuentoPromociones).toBe(39.9);
    const d = await desglose(lineasDeNotaVenta(p));
    expect(d.total).toBe(redondear2(p.total));
  });

  it('carrito mixto: el regalo exonerado no baja el IGV de lo gravado', async () => {
    // Compra el gravado (1), lleva gratis el exonerado (3).
    const regalo = promo({ nombre: 'Regalo', alcance: 'PRODUCTOS', productoIds: [1], llevaIgualCompra: false, llevaAlcance: 'PRODUCTOS', llevaProductoIds: [3] });
    const p = pedido([[1, 1], [3, 1], [4, 2]], [regalo]);
    expect(p.descuentoPromociones).toBe(12.5);
    const lineas = lineasDeNotaVenta(p);
    // El regalo entero sale como bonificación (exonerado → 21), no a S/ 0 gravado.
    expect(lineas[1]).toEqual({ productoId: 3, cantidad: 1, nuevoValorUnitario: 12.5, tipoAfectacionIGV: '21' });
    const d = await desglose(lineas);
    expect(d.total).toBe(redondear2(p.total));
    expect(d.mtoOpExoneradas).toBe(0);
    expect(d.mtoOperGravadas).toBe(16.95); // 20 / 1.18, intacto
    expect(d.mtoOpInafectas).toBe(14.66);
  });

  it('automático por línea en mixto + cupón combinable repartido: suma exacta', async () => {
    const auto = promo({ id: 2, nombre: '-15% gravados', tipo: 'AUTOMATICO_PORCENTAJE', valor: 15, alcance: 'PRODUCTOS', productoIds: [2, 5], combinableConCupon: true });
    const cupon: CuponParaEvaluar = { id: 9, codigo: 'X', tipo: 'PORCENTAJE', valor: 10, activo: true, alcance: 'TODO' };
    const p = pedido([[2, 3], [3, 2], [4, 3], [5, 7]], [auto], { envio: 8.5, cupon });
    expect(p.cotizacion.cuponAplicado).toBe(true);
    const d = await desglose(lineasDeNotaVenta(p));
    expect(d.total).toBe(redondear2(p.total));
    expect(redondear2(d.totalIGV)).toBeCloseTo(redondear2(d.mtoOperGravadas * 0.18), 1);
  });

  it('regalo gravado al final con cupón: bonificación 15 y el cupón cae en las líneas que valen', async () => {
    const regalo = promo({ nombre: 'Regalo', alcance: 'PRODUCTOS', productoIds: [2], llevaIgualCompra: false, llevaAlcance: 'PRODUCTOS', llevaProductoIds: [5], combinableConCupon: true });
    const cupon: CuponParaEvaluar = { id: 9, codigo: 'X', tipo: 'MONTO_FIJO', valor: 3.33, activo: true, alcance: 'TODO' };
    const p = pedido([[2, 1], [3, 1], [5, 1]], [regalo], { cupon });
    const lineas = lineasDeNotaVenta(p);
    expect(lineas[2]).toMatchObject({ tipoAfectacionIGV: '15', nuevoValorUnitario: 9.99 });
    const d = await desglose(lineas);
    expect(d.total).toBe(redondear2(p.total));
  });

  it.each([
    ['2x1 con céntimos raros', [[5, 3], [1, 1]] as Array<[number, number]>, [promo({})]],
    ['2do al 50 %', [[2, 2], [5, 2]] as Array<[number, number]>, [promo({ beneficio: 'PORCENTAJE', valor: 50 })]],
    ['muchas unidades', [[5, 97], [4, 11]] as Array<[number, number]>, [promo({ cantidadCompra: 2 })]],
    ['todo gratis menos una', [[5, 2]] as Array<[number, number]>, [promo({})]],
  ])('%s: suma exacta al total del pedido', async (_n, items, promos) => {
    const p = pedido(items, promos);
    const d = await desglose(lineasDeNotaVenta(p));
    expect(d.total).toBe(redondear2(p.total));
  });

  it('sin promociones la nota es idéntica a la de siempre (sin precio de lista)', () => {
    const p = pedido([[1, 2]], []);
    expect(lineasDeNotaVenta(p)).toEqual([{ productoId: 1, cantidad: 2, nuevoValorUnitario: 20 }]);
  });

  it('observaciones: una línea por promoción', () => {
    expect(
      textoPromocionesDelPedido({ promocionesAplicadas: [{ nombre: '2x1 polos', descuento: 20 }, { nombre: 'Taza', descuento: 0 }] }),
    ).toBe('Promo 2x1 polos: −S/ 20.00');
    expect(textoPromocionesDelPedido({ promocionesAplicadas: null })).toBe('');
  });
});

describe('Promociones → punto de venta (precarga) y cajero con candado', () => {
  const cajero = { rol: 'USUARIO_EMPRESA', bloquearDescuentos: true };

  /** Lo que arma el POS: promo como % de la línea, cupón global (prorrateado en boleta). */
  function ventaPos(p: ReturnType<typeof pedido>, formal: boolean) {
    const conPct = p.items.map((i) => ({
      productoId: i.productoId,
      cantidad: i.cantidad,
      precio: i.precioUnit,
      pct: i.descuentoPromocion > 0 ? (i.descuentoPromocion / i.subtotal) * 100 : 0,
    }));
    const neto = conPct.reduce((s, l) => s + l.precio * l.cantidad * (1 - l.pct / 100), 0);
    const factor = formal && p.descuentoCupon > 0 ? (neto - p.descuentoCupon) / neto : 1;
    const detalles = conPct.map((l) => ({
      productoId: l.productoId,
      cantidad: l.cantidad,
      nuevoValorUnitario: l.precio * (1 - l.pct / 100) * factor,
      descuento: l.pct,
      precioUnitarioOriginal: l.precio,
    }));
    return {
      detalles,
      descuento: p.descuentoPromociones + p.descuentoCupon,
      ...(!formal && p.descuentoCupon > 0 ? { montoDescuentoGlobal: p.descuentoCupon } : {}),
    };
  }
  const autorizado = (p: ReturnType<typeof pedido>) => ({
    total: redondear2(p.descuentoPromociones + p.descuentoCupon),
    enLineas: p.descuentoPromociones,
    productos: p.items.filter((i) => i.descuentoPromocion > 0).map((i) => i.productoId),
  });

  const cupon: CuponParaEvaluar = { id: 9, codigo: 'X', tipo: 'MONTO_FIJO', valor: 5, activo: true, alcance: 'TODO' };
  const p = pedido([[2, 2], [3, 1], [5, 3]], [promo({ alcance: 'PRODUCTOS', productoIds: [2], combinableConCupon: true })], { cupon });

  it('boleta y nota del POS cuadran con el pedido (gravado + exonerado)', async () => {
    const boleta = ventaPos(p, true);
    expect(Math.abs((await desglose(boleta.detalles)).total - p.total)).toBeLessThanOrEqual(0.02);
    const nota = ventaPos(p, false);
    const d = await desglose(aplicarDescuentoGlobal(nota.detalles, nota.montoDescuentoGlobal));
    expect(Math.abs(d.total - p.total)).toBeLessThanOrEqual(0.02);
  });

  it('el cajero con bloquearDescuentos documenta exactamente promos + cupón', () => {
    expect(() => verificarSinDescuentos(cajero, ventaPos(p, true), autorizado(p))).not.toThrow();
    expect(() => verificarSinDescuentos(cajero, ventaPos(p, false), autorizado(p))).not.toThrow();
  });

  it('…y nada más: un % extra, en otra línea o un global mayor se rechaza', () => {
    const extra = ventaPos(p, false);
    extra.detalles[1] = { ...extra.detalles[1], descuento: 5, nuevoValorUnitario: extra.detalles[1].precioUnitarioOriginal * 0.95 };
    expect(() => verificarSinDescuentos(cajero, extra, autorizado(p))).toThrow();
    const masGlobal = { ...ventaPos(p, false), montoDescuentoGlobal: p.descuentoCupon + 3 };
    expect(() => verificarSinDescuentos(cajero, masGlobal, autorizado(p))).toThrow();
    const masPct = ventaPos(p, false);
    masPct.detalles[0] = { ...masPct.detalles[0], descuento: 80, nuevoValorUnitario: masPct.detalles[0].precioUnitarioOriginal * 0.2 };
    expect(() => verificarSinDescuentos(cajero, masPct, autorizado(p))).toThrow();
  });

  it('pedido solo con cupón: un % por línea sigue sin permitirse', () => {
    const venta = ventaPos(p, false);
    expect(() => verificarSinDescuentos(cajero, venta, { total: 50 })).toThrow();
  });
});
