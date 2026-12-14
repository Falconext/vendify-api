/**
 * Cupón de la tienda → comprobante: tiene que cuadrar al céntimo.
 *
 * El pedido guarda subtotal (bruto), descuentoCupon y total. "Generar nota"
 * arma las líneas con lineasDeNotaVenta (reparte el descuento en el valor
 * unitario de cada producto, el envío aparte) y el comprobante recalcula base
 * e IGV desde esas líneas (cargarProductosYDetalles, el mismo cálculo de
 * boleta/factura). Aquí se pasa por el cálculo real y se exige:
 *   gravadas + IGV + exoneradas + inafectas = total del pedido, exacto;
 *   el IGV es el 18 % de lo gravado YA descontado;
 *   lo exonerado/inafecto baja en su proporción y no lleva IGV.
 */
import { ComprobanteService } from '../comprobante/comprobante.service';
import { aplicarDescuentoGlobal } from '../comprobante/descuento-global';
import { lineasDeNotaVenta, textoCuponDelPedido } from './pedido-nota-venta';
import { redondear2, totalesConCupon, calcularDescuento } from './cupones/cupon-tienda';

type Afectacion = '10' | '20' | '30';
const PRODUCTOS: Record<number, { precio: number; afectacion: Afectacion }> = {
  1: { precio: 50, afectacion: '10' },
  2: { precio: 33.33, afectacion: '10' },
  3: { precio: 20.01, afectacion: '20' },
  4: { precio: 7.5, afectacion: '30' },
  5: { precio: 9.99, afectacion: '10' },
  6: { precio: 1.13, afectacion: '10' },
  7: { precio: 0.77, afectacion: '20' },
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

/** Pedido como lo deja crearPedido: subtotal bruto, descuento y total. */
function pedido(items: Array<[number, number]>, opts: { pct?: number; fijo?: number; envio?: number; envioGratis?: boolean } = {}) {
  const lineas = items.map(([productoId, cantidad]) => ({
    productoId,
    cantidad,
    precioUnit: PRODUCTOS[productoId].precio,
    subtotal: PRODUCTOS[productoId].precio * cantidad,
  }));
  const subtotal = lineas.reduce((s, l) => s + l.subtotal, 0);
  const descuento =
    opts.pct != null
      ? calcularDescuento({ id: 1, codigo: 'X', tipo: 'PORCENTAJE', valor: opts.pct, activo: true, alcance: 'TODO' }, subtotal)
      : opts.fijo != null
        ? calcularDescuento({ id: 1, codigo: 'X', tipo: 'MONTO_FIJO', valor: opts.fijo, activo: true, alcance: 'TODO' }, subtotal)
        : 0;
  const t = totalesConCupon(subtotal, opts.envio ?? 0, opts.pct != null || opts.fijo != null || opts.envioGratis ? { descuento, envioGratis: !!opts.envioGratis } : null);
  return {
    items: lineas,
    subtotal,
    total: t.total,
    costoEnvio: t.costoEnvio,
    descuentoCupon: t.descuentoCupon,
    tipoEntrega: (opts.envio ?? 0) > 0 ? 'ENVIO' : 'RECOJO',
  };
}

async function desglose(detalles: any[]) {
  const r = await servicio().cargarProductosYDetalles(detalles, 1);
  const total = redondear2(r.mtoOperGravadas + r.totalIGV + r.mtoOpExoneradas + r.mtoOpInafectas);
  return { ...r, total };
}

describe('Cupón → nota de venta / boleta: cuadra al céntimo', () => {
  it('sin cupón: el comprobante es el pedido de siempre', async () => {
    const p = pedido([[1, 2]], { envio: 10 });
    const d = await desglose(lineasDeNotaVenta(p));
    expect(d.total).toBe(110);
    expect(d.mtoOperGravadas).toBe(93.22);
    expect(redondear2(d.totalIGV)).toBe(16.78);
  });

  it('10 % sobre gravado + envío: la base y el IGV bajan, el envío no', async () => {
    const p = pedido([[1, 2]], { pct: 10, envio: 10 });
    expect(p.total).toBe(100);
    const d = await desglose(lineasDeNotaVenta(p));
    expect(d.total).toBe(100);
    // Productos 90 → base 76.27 + IGV 13.73; envío 10 → 8.47 + 1.53.
    expect(d.mtoOperGravadas).toBe(redondear2(76.27 + 8.47));
    expect(redondear2(d.totalIGV)).toBe(redondear2(13.73 + 1.53));
  });

  it('mezcla gravado + exonerado + inafecto: cada afectación baja en su proporción', async () => {
    const p = pedido([[2, 3], [3, 1], [4, 2]], { pct: 15, envio: 12 });
    // bruto 99.99 + 20.01 + 15 = 135; 15 % = 20.25.
    expect(p.descuentoCupon).toBe(20.25);
    expect(p.total).toBe(126.75);
    const d = await desglose(lineasDeNotaVenta(p));
    expect(d.total).toBe(126.75);
    const factor = (135 - 20.25) / 135;
    expect(d.mtoOpExoneradas).toBeCloseTo(20.01 * factor, 1);
    expect(d.mtoOpInafectas).toBeCloseTo(15 * factor, 1);
    // IGV solo sobre lo gravado (productos rebajados + envío).
    expect(redondear2(d.totalIGV)).toBeCloseTo(redondear2(d.mtoOperGravadas * 0.18), 1);
  });

  it.each([
    ['montos con céntimos raros', [[5, 1], [6, 7], [7, 13]] as Array<[number, number]>, { fijo: 3.33 }],
    ['porcentaje que deja tercios', [[5, 3], [6, 3]] as Array<[number, number]>, { pct: 33 }],
    ['monto fijo que se come casi todo', [[6, 1], [7, 1]] as Array<[number, number]>, { fijo: 1.89 }],
    ['muchas unidades', [[6, 97], [5, 11]] as Array<[number, number]>, { pct: 7, envio: 8.5 }],
  ])('%s: suma exacta al total del pedido', async (_n, items, opts) => {
    const p = pedido(items, opts);
    const d = await desglose(lineasDeNotaVenta(p));
    expect(d.total).toBe(redondear2(p.total));
  });

  it('monto fijo = todo el bruto: los productos quedan en 0 y solo se cobra el envío', async () => {
    const p = pedido([[1, 1]], { fijo: 80, envio: 10 });
    expect(p.total).toBe(10);
    const lineas = lineasDeNotaVenta(p);
    expect(lineas[0].nuevoValorUnitario).toBe(0);
    expect((await desglose(lineas)).total).toBe(10);
  });

  it('envío gratis: no hay línea de envío ni descuento en productos', async () => {
    const p = pedido([[1, 2]], { envio: 10, envioGratis: true });
    expect(p).toMatchObject({ total: 100, costoEnvio: 0, descuentoCupon: 0 });
    const lineas = lineasDeNotaVenta(p);
    expect(lineas).toHaveLength(1);
    expect(lineas[0].nuevoValorUnitario).toBe(50);
    expect((await desglose(lineas)).total).toBe(100);
  });

  it('punto de venta (descuento global prorrateado del comprobante formal) también cuadra con el pedido', async () => {
    // El POS carga el pedido a precio de lista y el cupón como descuento global
    // en soles; crearFormal lo reparte con aplicarDescuentoGlobal.
    const p = pedido([[2, 3], [3, 1], [4, 2]], { pct: 15 });
    const listas = p.items.map((i) => ({ productoId: i.productoId, cantidad: i.cantidad, nuevoValorUnitario: i.precioUnit }));
    const d = await desglose(aplicarDescuentoGlobal(listas, p.descuentoCupon));
    expect(Math.abs(d.total - p.total)).toBeLessThanOrEqual(0.01 * listas.length);
  });

  it('la nota deja dicho el cupón en observaciones', () => {
    expect(textoCuponDelPedido({ cuponCodigo: 'BIENVENIDA', descuentoCupon: '10.00' })).toBe('Cupón BIENVENIDA: −S/ 10.00');
    expect(textoCuponDelPedido({ cuponCodigo: 'ENVIOGRATIS', descuentoCupon: 0 })).toBe('Cupón ENVIOGRATIS: envío gratis');
    expect(textoCuponDelPedido({ cuponCodigo: null, descuentoCupon: 0 })).toBe('');
  });
});
