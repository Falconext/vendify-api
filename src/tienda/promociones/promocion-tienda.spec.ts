/**
 * Motor de promociones (promocion-tienda.ts) y su combinación con el cupón
 * (cotizacion-tienda.ts). Sin base de datos: líneas ya resueltas.
 */
import {
  etiquetaPromocion,
  evaluarPromociones,
  type LineaPromo,
  type PromocionParaEvaluar,
} from './promocion-tienda';
import { cotizarCarrito, type LineaCotizacion } from './cotizacion-tienda';
import type { CuponParaEvaluar } from '../cupones/cupon-tienda';

const AHORA = new Date('2026-11-20T15:00:00.000Z');

const linea = (productoId: number, unidades: number, precio: number, extra: Partial<LineaPromo> = {}): LineaCotizacion => ({
  productoId,
  unidades,
  precioUnidad: precio,
  subtotal: Math.round(unidades * precio * 100) / 100,
  categoriaIds: [],
  ...extra,
});

let siguienteId = 1;
const promo = (p: Partial<PromocionParaEvaluar> = {}): PromocionParaEvaluar => ({
  id: siguienteId++,
  nombre: 'Promo',
  tipo: 'COMPRA_X_LLEVA_Y',
  activo: true,
  prioridad: 0,
  alcance: 'TODO',
  cantidadCompra: 1,
  cantidadLleva: 1,
  llevaIgualCompra: true,
  beneficio: 'GRATIS',
  valor: 0,
  combinableConCupon: false,
  ...p,
});

const dosPorUno = (p: Partial<PromocionParaEvaluar> = {}) => promo({ nombre: '2x1', ...p });
const tresPorDos = (p: Partial<PromocionParaEvaluar> = {}) => promo({ nombre: '3x2', cantidadCompra: 2, ...p });
const evaluar = (promos: PromocionParaEvaluar[], lineas: LineaPromo[], usos = {}) =>
  evaluarPromociones(promos, lineas, { ahora: AHORA, usos });

describe('Compra X lleva Y · 2x1', () => {
  it('2 unidades: una gratis', () => {
    const r = evaluar([dosPorUno()], [linea(1, 2, 20)]);
    expect(r.descuentoTotal).toBe(20);
    expect(r.descuentoPorLinea).toEqual([20]);
    expect(r.aplicadas[0]).toMatchObject({ aplicaciones: 1, etiqueta: '2x1', descuento: 20 });
  });

  it('cantidades impares: 3 unidades → 1 gratis, 5 → 2 gratis', () => {
    expect(evaluar([dosPorUno()], [linea(1, 3, 20)]).descuentoTotal).toBe(20);
    expect(evaluar([dosPorUno()], [linea(1, 5, 20)]).descuentoTotal).toBe(40);
  });

  it('1 unidad no activa nada pero avisa "agrega 1 más"', () => {
    const r = evaluar([dosPorUno()], [linea(1, 1, 20)]);
    expect(r.descuentoTotal).toBe(0);
    expect(r.avisos).toHaveLength(1);
    expect(r.avisos[0].mensaje).toMatch(/Agrega 1 más y llévatelo gratis/);
  });

  it('con 3 unidades avisa que con 1 más sale otra gratis; con 2 no avisa', () => {
    expect(evaluar([dosPorUno()], [linea(1, 3, 20)]).avisos).toHaveLength(1);
    expect(evaluar([dosPorUno()], [linea(1, 2, 20)]).avisos).toHaveLength(0);
  });

  it('precios mezclados: sale gratis la más barata', () => {
    const r = evaluar([dosPorUno()], [linea(1, 1, 30), linea(2, 1, 10)]);
    expect(r.descuentoPorLinea).toEqual([0, 10]);
  });

  it('4 unidades 30/20/10/10: gratis las dos de 10', () => {
    const r = evaluar([dosPorUno()], [linea(1, 1, 30), linea(2, 1, 20), linea(3, 2, 10)]);
    expect(r.descuentoPorLinea).toEqual([0, 0, 20]);
    expect(r.aplicadas[0].aplicaciones).toBe(2);
  });

  it('desempate determinista: a igual precio, la línea que llegó primero', () => {
    const r = evaluar([dosPorUno()], [linea(1, 1, 10), linea(2, 1, 10)]);
    expect(r.descuentoPorLinea).toEqual([10, 0]);
  });

  it('máximo de aplicaciones por pedido', () => {
    const r = evaluar([dosPorUno({ maxAplicaciones: 1 })], [linea(1, 6, 20)]);
    expect(r.descuentoTotal).toBe(20);
    expect(r.avisos).toHaveLength(0);
  });
});

describe('Compra X lleva Y · otras formas', () => {
  it('3x2: de 3 paga 2; de 5 paga 4; de 6 paga 4', () => {
    expect(evaluar([tresPorDos()], [linea(1, 3, 15)]).descuentoTotal).toBe(15);
    expect(evaluar([tresPorDos()], [linea(1, 5, 15)]).descuentoTotal).toBe(15);
    expect(evaluar([tresPorDos()], [linea(1, 6, 15)]).descuentoTotal).toBe(30);
    expect(etiquetaPromocion(tresPorDos())).toBe('3x2');
  });

  it('segundo al 50 %', () => {
    const p = promo({ beneficio: 'PORCENTAJE', valor: 50 });
    expect(evaluar([p], [linea(1, 2, 39.9)]).descuentoTotal).toBe(19.95);
    expect(etiquetaPromocion(p)).toBe('2do -50%');
  });

  it('segundo a precio fijo, nunca negativo', () => {
    const p = promo({ beneficio: 'PRECIO_FIJO', valor: 5 });
    expect(evaluar([p], [linea(1, 2, 12)]).descuentoTotal).toBe(7);
    expect(evaluar([p], [linea(1, 2, 4)]).descuentoTotal).toBe(0);
  });

  it('"lleva" distinto de "compra": regalo', () => {
    const p = promo({ alcance: 'PRODUCTOS', productoIds: [1], llevaIgualCompra: false, llevaAlcance: 'PRODUCTOS', llevaProductoIds: [9] });
    const r = evaluar([p], [linea(1, 1, 50), linea(9, 1, 8)]);
    expect(r.descuentoPorLinea).toEqual([0, 8]);
    expect(etiquetaPromocion(p)).toBe('Regalo');
  });

  it('regalo: sin el producto de regalo en el carrito avisa que lo agregue', () => {
    const p = promo({ nombre: 'Taza de regalo', alcance: 'PRODUCTOS', productoIds: [1], llevaIgualCompra: false, llevaAlcance: 'PRODUCTOS', llevaProductoIds: [9] });
    const r = evaluar([p], [linea(1, 1, 50)]);
    expect(r.descuentoTotal).toBe(0);
    expect(r.avisos[0].mensaje).toMatch(/Agrega el producto de «Taza de regalo» y llévatelo gratis/);
  });

  it('regalo: el producto de "lleva" solo no activa la promo', () => {
    const p = promo({ alcance: 'PRODUCTOS', productoIds: [1], llevaIgualCompra: false, llevaAlcance: 'PRODUCTOS', llevaProductoIds: [9] });
    expect(evaluar([p], [linea(9, 3, 8)]).descuentoTotal).toBe(0);
  });

  it('"compra" y "lleva" que se solapan: elige "lleva" sin dejar sin "compra"', () => {
    // Compra solo A; lleva A o B. Con A(5) y B(10): A es la compra, B sale gratis.
    const p = promo({ alcance: 'PRODUCTOS', productoIds: [1], llevaIgualCompra: false, llevaAlcance: 'PRODUCTOS', llevaProductoIds: [1, 2] });
    expect(evaluar([p], [linea(1, 1, 5), linea(2, 1, 10)]).descuentoPorLinea).toEqual([0, 10]);
  });

  it('variantes: talla S y talla M del mismo polo arman el 2x1', () => {
    const p = dosPorUno({ alcance: 'PRODUCTOS', productoIds: [100] });
    const r = evaluar([p], [linea(101, 1, 40, { productoPadreId: 100 }), linea(102, 1, 40, { productoPadreId: 100 })]);
    expect(r.descuentoTotal).toBe(40);
  });

  it('alcance por categoría: solo cuentan las unidades de la categoría', () => {
    const p = dosPorUno({ alcance: 'CATEGORIAS', categoriaIds: [7] });
    const r = evaluar([p], [linea(1, 1, 30, { categoriaIds: [7] }), linea(2, 1, 5, { categoriaIds: [8] })]);
    expect(r.descuentoTotal).toBe(0);
    expect(evaluar([p], [linea(1, 2, 30, { categoriaIds: [7] })]).descuentoTotal).toBe(30);
  });

  it('cantidades enormes sin recorrer unidad por unidad', () => {
    const r = evaluar([dosPorUno()], [linea(1, 100000, 1)]);
    expect(r.descuentoTotal).toBe(50000);
  });
});

describe('Descuento automático', () => {
  it('porcentaje por categoría', () => {
    const p = promo({ tipo: 'AUTOMATICO_PORCENTAJE', valor: 15, alcance: 'CATEGORIAS', categoriaIds: [7] });
    const r = evaluar([p], [linea(1, 2, 50, { categoriaIds: [7] }), linea(2, 1, 50, { categoriaIds: [8] })]);
    expect(r.descuentoPorLinea).toEqual([15, 0]);
    expect(etiquetaPromocion(p)).toBe('-15%');
  });

  it('monto por unidad, con tope en el precio', () => {
    const p = promo({ tipo: 'AUTOMATICO_MONTO', valor: 5, alcance: 'PRODUCTOS', productoIds: [1, 2] });
    const r = evaluar([p], [linea(1, 3, 20), linea(2, 2, 3)]);
    expect(r.descuentoPorLinea).toEqual([15, 6]);
  });

  it('una sola automática por línea: gana la que más ahorra', () => {
    const a = promo({ tipo: 'AUTOMATICO_PORCENTAJE', valor: 10 });
    const b = promo({ tipo: 'AUTOMATICO_PORCENTAJE', valor: 25, alcance: 'PRODUCTOS', productoIds: [1] });
    const r = evaluar([a, b], [linea(1, 1, 100), linea(2, 1, 100)]);
    expect(r.descuentoPorLinea).toEqual([25, 10]);
    expect(r.aplicadas.map((x) => x.promocionId).sort()).toEqual([a.id, b.id].sort());
  });

  it('empate de ahorro: gana la de mayor prioridad', () => {
    const a = promo({ tipo: 'AUTOMATICO_PORCENTAJE', valor: 10, prioridad: 1 });
    const b = promo({ tipo: 'AUTOMATICO_MONTO', valor: 10, prioridad: 5 });
    expect(evaluar([a, b], [linea(1, 1, 100)]).aplicadas[0].promocionId).toBe(b.id);
    expect(evaluar([b, a], [linea(1, 1, 100)]).aplicadas[0].promocionId).toBe(b.id);
  });

  it('redondeo a céntimos', () => {
    const p = promo({ tipo: 'AUTOMATICO_PORCENTAJE', valor: 15 });
    const r = evaluar([p], [linea(1, 3, 9.99)]);
    expect(r.descuentoTotal).toBe(4.5); // 29.97 × 15 % = 4.4955
  });
});

describe('Apilado BXGY + automático', () => {
  it('no caen sobre las mismas unidades: 2x1 en 2, el −10 % en la tercera', () => {
    const bx = dosPorUno();
    const auto = promo({ tipo: 'AUTOMATICO_PORCENTAJE', valor: 10 });
    const r = evaluar([bx, auto], [linea(1, 3, 20)]);
    expect(r.descuentoTotal).toBe(22);
    expect(r.aplicadas.find((a) => a.promocionId === auto.id)?.lineas[0].unidades).toBe(1);
  });

  it('si el automático ahorra más que el 2x1, se queda solo el automático', () => {
    const bx = dosPorUno();
    const auto = promo({ tipo: 'AUTOMATICO_PORCENTAJE', valor: 60 });
    const r = evaluar([bx, auto], [linea(1, 2, 10)]);
    expect(r.descuentoTotal).toBe(12);
    expect(r.aplicadas.map((a) => a.promocionId)).toEqual([auto.id]);
  });

  it('dos BXGY no reutilizan unidades', () => {
    const a = dosPorUno({ nombre: 'A' });
    const b = tresPorDos({ nombre: 'B' });
    const r = evaluar([a, b], [linea(1, 2, 10)]);
    expect(r.descuentoTotal).toBe(10);
    expect(r.aplicadas).toHaveLength(1);
  });

  it('el total de una línea nunca pasa su subtotal', () => {
    const r = evaluar([dosPorUno(), promo({ tipo: 'AUTOMATICO_MONTO', valor: 999 })], [linea(1, 3, 7.5)]);
    expect(r.descuentoPorLinea[0]).toBeLessThanOrEqual(22.5);
  });
});

describe('Vigencia, mínimo y usos', () => {
  it('inactiva no aplica', () => {
    expect(evaluar([dosPorUno({ activo: false })], [linea(1, 2, 20)]).descuentoTotal).toBe(0);
  });

  it('fuera de fechas no aplica', () => {
    expect(evaluar([dosPorUno({ fechaInicio: new Date('2026-12-01T05:00:00Z') })], [linea(1, 2, 20)]).descuentoTotal).toBe(0);
    expect(evaluar([dosPorUno({ fechaFin: new Date('2026-11-19T04:59:59.999Z') })], [linea(1, 2, 20)]).descuentoTotal).toBe(0);
    expect(evaluar([dosPorUno({ fechaFin: new Date('2026-11-21T04:59:59.999Z') })], [linea(1, 2, 20)]).descuentoTotal).toBe(20);
  });

  it('mínimo de compra: no aplica y avisa cuánto falta', () => {
    const p = promo({ nombre: '-10% desde S/100', tipo: 'AUTOMATICO_PORCENTAJE', valor: 10, montoMinimo: 100 });
    const r = evaluar([p], [linea(1, 1, 80)]);
    expect(r.descuentoTotal).toBe(0);
    expect(r.avisos[0]).toMatchObject({ montoFaltante: 20 });
    expect(evaluar([p], [linea(1, 1, 100)]).descuentoTotal).toBe(10);
  });

  it('usos máximos agotados no aplica', () => {
    const p = dosPorUno({ usosMaximos: 3 });
    expect(evaluar([p], [linea(1, 2, 20)], { [p.id]: 3 }).descuentoTotal).toBe(0);
    expect(evaluar([p], [linea(1, 2, 20)], { [p.id]: 2 }).descuentoTotal).toBe(20);
  });

  it('el orden en que llegan las promos no cambia el resultado', () => {
    const a = promo({ tipo: 'AUTOMATICO_PORCENTAJE', valor: 20 });
    const b = dosPorUno();
    const c = tresPorDos();
    const lineas = [linea(1, 3, 10), linea(2, 2, 25)];
    const r1 = evaluar([a, b, c], lineas);
    const r2 = evaluar([c, b, a], lineas);
    expect(r1.descuentoPorLinea).toEqual(r2.descuentoPorLinea);
  });
});

describe('Cotización con cupón', () => {
  const cupon = (c: Partial<CuponParaEvaluar> = {}): CuponParaEvaluar => ({
    id: 50,
    codigo: 'DIEZ',
    tipo: 'PORCENTAJE',
    valor: 10,
    activo: true,
    alcance: 'TODO',
    ...c,
  });
  const usos = { usosTotales: 0, usosDelCliente: 0, pedidosPreviosCliente: 0, clienteIdentificado: false };
  const cotizar = (promos: PromocionParaEvaluar[], lineas: LineaCotizacion[], c: CuponParaEvaluar | null, costoEnvio = 0) =>
    cotizarCarrito({ lineas, promociones: promos, ahora: AHORA, costoEnvio, cupon: c ? { cupon: c, usos } : null });

  it('sin promos ni cupón: total = subtotal + envío', () => {
    const r = cotizar([], [linea(1, 2, 25)], null, 10);
    expect(r).toMatchObject({ subtotal: 50, descuentoPromociones: 0, descuentoCupon: 0, total: 60 });
  });

  it('combinable: el cupón va sobre lo que queda tras la promo', () => {
    const r = cotizar([dosPorUno({ combinableConCupon: true })], [linea(1, 2, 50)], cupon());
    expect(r).toMatchObject({ descuentoPromociones: 50, descuentoCupon: 5, cuponAplicado: true, total: 45 });
  });

  it('no combinable y la promo ahorra más: se queda la promo y se explica', () => {
    const r = cotizar([dosPorUno()], [linea(1, 2, 50)], cupon());
    expect(r).toMatchObject({ descuentoPromociones: 50, descuentoCupon: 0, cuponAplicado: false, total: 50 });
    expect(r.mensajeCupon).toMatch(/no se combina con «2x1»: mantuvimos la promoción/);
  });

  it('no combinable y el cupón ahorra más: cupón (con las promos que sí se combinan)', () => {
    const bx = dosPorUno({ nombre: '2x1 medias' });
    const auto = promo({ nombre: 'Auto 5%', tipo: 'AUTOMATICO_PORCENTAJE', valor: 5, combinableConCupon: true, alcance: 'PRODUCTOS', productoIds: [2] });
    const r = cotizar([bx, auto], [linea(1, 2, 5), linea(2, 1, 200)], cupon({ valor: 30 }));
    // Promos solas: 5 (medias) + 10 (5% de 200) = 15. Cupón: 5% de 200 = 10 + 30% de (10 + 190) = 60 → 70.
    expect(r).toMatchObject({ cuponAplicado: true, descuentoPromociones: 10, descuentoCupon: 60, total: 140 });
    expect(r.mensajeCupon).toMatch(/aplicamos el cupón/);
  });

  it('empate exacto: gana la promo (no gasta el cupón)', () => {
    const r = cotizar([promo({ tipo: 'AUTOMATICO_MONTO', valor: 10 })], [linea(1, 1, 100)], cupon({ tipo: 'MONTO_FIJO', valor: 10 }));
    expect(r.cuponAplicado).toBe(false);
    expect(r.total).toBe(90);
  });

  it('cupón inválido no toca las promos', () => {
    const r = cotizar([dosPorUno()], [linea(1, 2, 50)], cupon({ activo: false }));
    expect(r).toMatchObject({ descuentoPromociones: 50, cuponAplicado: false, total: 50 });
    expect(r.cupon?.valido).toBe(false);
  });

  it('el mínimo del cupón se mide después de las promos', () => {
    const r = cotizar([dosPorUno({ combinableConCupon: true })], [linea(1, 2, 60)], cupon({ montoMinimo: 100 }));
    expect(r.cupon?.valido).toBe(false);
    expect(r.total).toBe(60);
  });

  it('el total nunca es negativo', () => {
    const r = cotizar([dosPorUno({ combinableConCupon: true })], [linea(1, 2, 10)], cupon({ tipo: 'MONTO_FIJO', valor: 500 }), 7);
    expect(r.total).toBe(7);
    expect(r.baseProductos).toBe(0);
  });

  it('cupón de envío gratis con promo combinable', () => {
    const r = cotizar([dosPorUno({ combinableConCupon: true })], [linea(1, 2, 30)], cupon({ tipo: 'ENVIO_GRATIS', valor: 0 }), 12);
    expect(r).toMatchObject({ costoEnvio: 0, total: 30 });
  });
});
