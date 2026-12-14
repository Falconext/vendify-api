/**
 * Dos cupones y "monto fijo por pedido" → comprobante: cuadra al céntimo.
 *
 * El pedido sale de la cotización real (cotizarCarrito) y "Generar nota" lo
 * pasa por lineasDeNotaVenta: las promos de línea bajan su línea; el monto
 * por pedido y los cupones (la suma de los dos) son un descuento global que
 * se reparte en el valor unitario. El comprobante recalcula base e IGV con
 * el cálculo real de boleta/factura y se exige:
 *   gravadas + IGV + exoneradas + inafectas = total del pedido, exacto.
 * El cajero con `bloquearDescuentos` puede documentar exactamente eso: lo
 * que va por línea son solo las promos de línea.
 */
import { ComprobanteService } from '../comprobante/comprobante.service';
import { aplicarDescuentoGlobal } from '../comprobante/descuento-global';
import { verificarSinDescuentos } from '../usuarios/sin-descuentos.util';
import { lineasDeNotaVenta, textoCuponDelPedido } from './pedido-nota-venta';
import { redondear2, type CuponParaEvaluar } from './cupones/cupon-tienda';
import { cotizarCarrito, type LineaCotizacion } from './promociones/cotizacion-tienda';
import type { PromocionParaEvaluar } from './promociones/promocion-tienda';

type Afectacion = '10' | '20' | '30';
const PRODUCTOS: Record<number, { precio: number; afectacion: Afectacion }> = {
  1: { precio: 50, afectacion: '10' },
  2: { precio: 33.33, afectacion: '10' },
  3: { precio: 20.01, afectacion: '20' },
  4: { precio: 7.5, afectacion: '30' },
  5: { precio: 9.99, afectacion: '10' },
  6: { precio: 1.13, afectacion: '10' },
};

function servicio(pedidoDb?: unknown) {
  const prisma = {
    empresa: { findUnique: jest.fn().mockResolvedValue({ leyAmazonia: false }) },
    pedidoTienda: { findFirst: jest.fn().mockResolvedValue(pedidoDb ?? null) },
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

const AHORA = new Date('2026-11-12T15:00:00Z');
const sinUsos = { usosTotales: 0, usosDelCliente: 0, pedidosPreviosCliente: 0, clienteIdentificado: false };
const pct = (valor: number, extra: Partial<CuponParaEvaluar> = {}): CuponParaEvaluar => ({
  id: 1, codigo: 'PCT', tipo: 'PORCENTAJE', valor, activo: true, alcance: 'TODO', combinaConCupones: true, ...extra,
});
const fijo = (valor: number): CuponParaEvaluar => ({
  id: 2, codigo: 'FIJO', tipo: 'MONTO_FIJO', valor, activo: true, alcance: 'TODO', combinaConCupones: true,
});
const envioGratis: CuponParaEvaluar = {
  id: 3, codigo: 'ENVIO', tipo: 'ENVIO_GRATIS', valor: 0, activo: true, alcance: 'TODO', combinaConCupones: true,
};
const porPedido = (valor: number, montoMinimo = 0): PromocionParaEvaluar => ({
  id: 50, nombre: 'Monto por pedido', tipo: 'AUTOMATICO_MONTO_PEDIDO', activo: true, valor, montoMinimo, alcance: 'TODO', combinableConCupon: true,
});
const linea15: PromocionParaEvaluar = {
  id: 51, nombre: '-15 % gravados', tipo: 'AUTOMATICO_PORCENTAJE', activo: true, valor: 15, alcance: 'PRODUCTOS', productoIds: [1, 2], combinableConCupon: true,
};

/** Pedido como lo deja crearPedido, desde la cotización real. */
function pedido(
  items: Array<[number, number]>,
  o: { cupones?: CuponParaEvaluar[]; promos?: PromocionParaEvaluar[]; envio?: number } = {},
) {
  const lineas: LineaCotizacion[] = items.map(([productoId, unidades]) => ({
    productoId,
    unidades,
    precioUnidad: PRODUCTOS[productoId].precio,
    subtotal: redondear2(PRODUCTOS[productoId].precio * unidades),
  }));
  const c = cotizarCarrito({
    lineas,
    promociones: o.promos ?? [],
    ahora: AHORA,
    costoEnvio: o.envio ?? 0,
    cupones: (o.cupones ?? []).map((cupon) => ({ cupon, usos: sinUsos, tipoEntrega: 'ENVIO' as const })),
  });
  return {
    cotizacion: c,
    items: lineas.map((l, i) => ({
      productoId: l.productoId,
      cantidad: l.unidades,
      precioUnit: l.precioUnidad,
      subtotal: l.subtotal,
      descuentoPromocion: c.promociones.descuentoPorLinea[i] ?? 0,
      producto: { tipoAfectacionIGV: PRODUCTOS[l.productoId].afectacion },
    })),
    subtotal: c.subtotal,
    total: c.total,
    costoEnvio: c.costoEnvio,
    descuentoCupon: c.descuentoCupon,
    descuentoPromociones: c.descuentoPromociones,
    tipoEntrega: c.costoEnvio > 0 ? 'ENVIO' : 'RECOJO',
  };
}

async function desglose(detalles: any[]) {
  const r = await servicio().cargarProductosYDetalles(detalles, 1);
  return { ...r, total: redondear2(r.mtoOperGravadas + r.totalIGV + r.mtoOpExoneradas + r.mtoOpInafectas) };
}

describe('Dos cupones / monto por pedido → nota de venta: cuadra al céntimo', () => {
  it('porcentaje + monto fijo sobre gravados con envío', async () => {
    const p = pedido([[1, 2], [2, 3]], { cupones: [pct(10), fijo(7.77)], envio: 12 });
    // bruto 199.99; 10 % = 20; fijo 7.77 → 172.22 + 12.
    expect(p).toMatchObject({ descuentoCupon: 27.77, total: 184.22 });
    expect((await desglose(lineasDeNotaVenta(p))).total).toBe(184.22);
  });

  it('descuento + envío gratis: no hay línea de envío y cuadra', async () => {
    const p = pedido([[1, 1], [3, 2]], { cupones: [pct(15), envioGratis], envio: 15 });
    expect(p.costoEnvio).toBe(0);
    const lineas = lineasDeNotaVenta(p);
    expect(lineas).toHaveLength(2);
    expect((await desglose(lineas)).total).toBe(p.total);
  });

  it('monto por pedido sobre gravado + exonerado + inafecto: global, cada afectación en su proporción', async () => {
    const p = pedido([[2, 3], [3, 1], [4, 2]], { promos: [porPedido(20)], envio: 9.9 });
    expect(p).toMatchObject({ descuentoPromociones: 20, total: redondear2(135 - 20 + 9.9) });
    expect(p.items.every((i) => i.descuentoPromocion === 0)).toBe(true);
    const d = await desglose(lineasDeNotaVenta(p));
    expect(d.total).toBe(p.total);
    const factor = (135 - 20) / 135;
    expect(d.mtoOpExoneradas).toBeCloseTo(20.01 * factor, 1);
    expect(d.mtoOpInafectas).toBeCloseTo(15 * factor, 1);
  });

  it('todo junto: promo de línea + monto por pedido + dos cupones + envío gratis', async () => {
    const p = pedido([[1, 2], [2, 1], [3, 1], [5, 3], [6, 7]], {
      promos: [linea15, porPedido(10, 100)],
      cupones: [pct(5), envioGratis],
      envio: 20,
    });
    expect(p.costoEnvio).toBe(0);
    expect(p.descuentoPromociones).toBeGreaterThan(10);
    expect((await desglose(lineasDeNotaVenta(p))).total).toBe(p.total);
  });

  it.each([
    ['céntimos raros', [[5, 1], [6, 7]] as Array<[number, number]>, { cupones: [pct(33), fijo(1.11)] }],
    ['cupones que se comen todo', [[6, 2]] as Array<[number, number]>, { cupones: [fijo(5), pct(50)], envio: 7 }],
    ['monto por pedido más grande que lo que queda', [[6, 3]] as Array<[number, number]>, { promos: [porPedido(50)] }],
    ['muchas unidades', [[6, 97], [5, 11]] as Array<[number, number]>, { promos: [porPedido(12.34, 50)], cupones: [pct(7)], envio: 8.5 }],
  ])('%s: suma exacta al total del pedido y nunca negativo', async (_n, items, opts) => {
    const p = pedido(items, opts as any);
    expect(p.total).toBeGreaterThanOrEqual(0);
    const lineas = lineasDeNotaVenta(p);
    expect(lineas.every((l) => Number(l.nuevoValorUnitario) >= 0)).toBe(true);
    expect((await desglose(lineas)).total).toBe(redondear2(p.total));
  });

  it('punto de venta: promos de línea como % de su línea y el resto (monto por pedido + cupones) como global', async () => {
    const p = pedido([[1, 2], [2, 3], [3, 1]], { promos: [linea15, porPedido(20, 100)], cupones: [pct(10)] });
    const enLineas = redondear2(p.items.reduce((s, i) => s + i.descuentoPromocion, 0));
    const global = redondear2(p.descuentoCupon + p.descuentoPromociones - enLineas);
    const listas = p.items.map((i) => ({
      productoId: i.productoId,
      cantidad: i.cantidad,
      nuevoValorUnitario: redondear2((i.subtotal - i.descuentoPromocion) / i.cantidad),
    }));
    const d = await desglose(aplicarDescuentoGlobal(listas, global));
    expect(Math.abs(d.total - p.total)).toBeLessThanOrEqual(0.01 * listas.length);
  });
});

describe('Cajero con bloquearDescuentos', () => {
  it('lo autorizado por línea son solo las promos de línea; el monto por pedido va con el global', async () => {
    const svc = servicio({
      descuentoCupon: 10,
      descuentoPromociones: 35,
      items: [{ productoId: 1, descuentoPromocion: 15 }],
    });
    expect(await svc.descuentoAutorizadoDelPedido(1, 9)).toEqual({ total: 45, enLineas: 15, productos: [1] });
  });

  it('documentar el pedido con el global (monto por pedido + cupón) pasa; dar más, no', () => {
    const cajero = { rol: 'USUARIO_EMPRESA', bloquearDescuentos: true };
    const autorizado = { total: 45, enLineas: 15, productos: [1] };
    const linea = { productoId: 1, cantidad: 2, descuento: 15, precioUnitarioOriginal: 50, nuevoValorUnitario: 42.5 };
    expect(() =>
      verificarSinDescuentos(cajero, { detalles: [linea], montoDescuentoGlobal: 30, descuento: 45 }, autorizado),
    ).not.toThrow();
    expect(() =>
      verificarSinDescuentos(cajero, { detalles: [linea], montoDescuentoGlobal: 40, descuento: 55 }, autorizado),
    ).toThrow(/permiso/);
  });
});

describe('Observaciones de la nota', () => {
  it('una línea por cupón con dos cupones; el texto de siempre con uno', () => {
    expect(
      textoCuponDelPedido({
        cuponCodigo: 'PCT + ENVIO',
        descuentoCupon: 12,
        cuponesAplicados: [
          { codigo: 'PCT', descuento: 12, envioGratis: false },
          { codigo: 'ENVIO', descuento: 0, envioGratis: true },
        ],
      }),
    ).toBe('Cupón PCT: −S/ 12.00\nCupón ENVIO: envío gratis');
    expect(textoCuponDelPedido({ cuponCodigo: 'PCT', descuentoCupon: 12, cuponesAplicados: [{ codigo: 'PCT', descuento: 12 }] })).toBe(
      'Cupón PCT: −S/ 12.00',
    );
  });
});
