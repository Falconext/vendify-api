/**
 * Cupones y promociones avanzados (sin base de datos):
 *  - hasta dos cupones por pedido, con reglas explícitas de combinación y un
 *    orden determinista (porcentaje → monto fijo → envío gratis);
 *  - "monto fijo por pedido" (AUTOMATICO_MONTO_PEDIDO) en el motor de
 *    promociones y su apilado con las de línea y con los cupones;
 *  - el total nunca queda negativo.
 */
import {
  ALFABETO_LOTE,
  campoCsv,
  descuentosEnOrden,
  generarCodigoLote,
  motivoNoCombinables,
  ordenarCupones,
  validarLote,
  type CuponParaEvaluar,
} from '../cupones/cupon-tienda';
import { cotizarCarrito, type CuponDeCotizacion, type LineaCotizacion } from './cotizacion-tienda';
import { etiquetaPromocion, evaluarPromociones, type PromocionParaEvaluar } from './promocion-tienda';

const AHORA = new Date('2026-11-12T15:00:00Z');
const sinUsos = { usosTotales: 0, usosDelCliente: 0, pedidosPreviosCliente: 0, clienteIdentificado: false };

const cupon = (c: Partial<CuponParaEvaluar> = {}): CuponParaEvaluar => ({
  id: 1,
  codigo: 'DESC10',
  tipo: 'PORCENTAJE',
  valor: 10,
  activo: true,
  alcance: 'TODO',
  ...c,
});
const envio = (c: Partial<CuponParaEvaluar> = {}) =>
  cupon({ id: 2, codigo: 'ENVIOGRATIS', tipo: 'ENVIO_GRATIS', valor: 0, combinaConCupones: true, ...c });
const entrada = (c: CuponParaEvaluar | null, codigo?: string): CuponDeCotizacion => ({
  cupon: c,
  usos: sinUsos,
  tipoEntrega: 'ENVIO',
  codigo,
});

let sig = 100;
const promo = (p: Partial<PromocionParaEvaluar> = {}): PromocionParaEvaluar => ({
  id: sig++,
  nombre: 'Promo',
  tipo: 'AUTOMATICO_PORCENTAJE',
  activo: true,
  valor: 10,
  alcance: 'TODO',
  ...p,
});
const porPedido = (p: Partial<PromocionParaEvaluar> = {}) =>
  promo({ nombre: 'S/ 20 desde S/ 150', tipo: 'AUTOMATICO_MONTO_PEDIDO', valor: 20, montoMinimo: 150, ...p });

/** Una línea: `unidades` × `precio`. */
const linea = (productoId: number, unidades: number, precio: number): LineaCotizacion => ({
  productoId,
  unidades,
  precioUnidad: precio,
  subtotal: unidades * precio,
});

const cotizar = (o: {
  lineas?: LineaCotizacion[];
  promociones?: PromocionParaEvaluar[];
  cupones?: CuponDeCotizacion[];
  costoEnvio?: number;
}) =>
  cotizarCarrito({
    lineas: o.lineas ?? [linea(1, 2, 100)],
    promociones: o.promociones ?? [],
    ahora: AHORA,
    costoEnvio: o.costoEnvio ?? 15,
    cupones: o.cupones ?? [],
  });

describe('Combinación de cupones · reglas puras', () => {
  it('descuento + envío gratis: van juntos con las reglas por defecto', () => {
    expect(motivoNoCombinables(cupon(), envio())).toBeNull();
    expect(motivoNoCombinables(envio(), cupon())).toBeNull();
  });

  it('dos de descuento: solo si los DOS lo permiten', () => {
    const a = cupon({ combinaConCupones: true });
    const b = cupon({ id: 3, codigo: 'MENOS5', tipo: 'MONTO_FIJO', valor: 5 });
    expect(motivoNoCombinables(a, b)).toBe('El cupón MENOS5 no se puede combinar con DESC10');
    expect(motivoNoCombinables(a, { ...b, combinaConCupones: true })).toBeNull();
  });

  it('un descuento que no acepta envío gratis lo rechaza; un envío gratis sin "con cupones" también', () => {
    expect(motivoNoCombinables(cupon({ combinaConEnvioGratis: false }), envio())).toMatch(/no se puede combinar/);
    expect(motivoNoCombinables(cupon(), envio({ combinaConCupones: false }))).toMatch(/no se puede combinar/);
  });

  it('dos de envío gratis o el mismo código dos veces, nunca', () => {
    expect(motivoNoCombinables(envio(), envio({ id: 9, codigo: 'OTRO' }))).toBe('Ya tienes un cupón de envío gratis');
    expect(motivoNoCombinables(cupon(), cupon())).toBe('Ya aplicaste este cupón');
  });

  it('orden determinista: porcentaje, monto fijo, envío gratis y por código', () => {
    const lista = [envio(), cupon({ codigo: 'B', tipo: 'MONTO_FIJO' }), cupon({ codigo: 'Z' }), cupon({ codigo: 'A' })];
    expect(ordenarCupones(lista).map((c) => c.codigo)).toEqual(['A', 'Z', 'B', 'ENVIOGRATIS']);
    expect(ordenarCupones([...lista].reverse()).map((c) => c.codigo)).toEqual(['A', 'Z', 'B', 'ENVIOGRATIS']);
  });

  it('descuentosEnOrden recorta al saldo: nunca más que lo que vale el pedido', () => {
    expect(descuentosEnOrden(50, [30, 30])).toEqual([30, 20]);
    expect(descuentosEnOrden(0, [10])).toEqual([0]);
    expect(descuentosEnOrden(100.01, [33.335, 66.67])).toEqual([33.34, 66.67]);
  });
});

describe('Cotización con dos cupones', () => {
  it('descuento + envío gratis: baja productos y el envío queda en 0', () => {
    const c = cotizar({ cupones: [entrada(cupon()), entrada(envio())] });
    expect(c).toMatchObject({ subtotal: 200, descuentoCupon: 20, costoEnvio: 0, total: 180, cuponAplicado: true });
    expect(c.cupones.map((x) => [x.codigo, x.aplicado, x.descuento, x.envioGratis])).toEqual([
      ['DESC10', true, 20, false],
      ['ENVIOGRATIS', true, 0, true],
    ]);
  });

  it('el orden en que se escriben no cambia el resultado', () => {
    const a = cotizar({ cupones: [entrada(cupon()), entrada(envio())] });
    const b = cotizar({ cupones: [entrada(envio()), entrada(cupon())] });
    expect(b.total).toBe(a.total);
    expect(b.descuentoCupon).toBe(a.descuentoCupon);
  });

  it('dos de descuento combinables: misma base (no se encadenan), porcentaje primero', () => {
    const pct = cupon({ combinaConCupones: true });
    const fijo = cupon({ id: 3, codigo: 'MENOS30', tipo: 'MONTO_FIJO', valor: 30, combinaConCupones: true });
    const c = cotizar({ cupones: [entrada(fijo), entrada(pct)], costoEnvio: 0 });
    // 10 % de 200 = 20 y S/ 30: 50 en total, no 10 % de 170.
    expect(c).toMatchObject({ descuentoCupon: 50, total: 150 });
  });

  it('el segundo cupón que no se combina queda como no válido y el primero sigue', () => {
    const fijo = cupon({ id: 3, codigo: 'MENOS30', tipo: 'MONTO_FIJO', valor: 30 });
    const c = cotizar({ cupones: [entrada(cupon()), entrada(fijo)], costoEnvio: 0 });
    expect(c.cupones[0]).toMatchObject({ aplicado: true, descuento: 20 });
    expect(c.cupones[1]).toMatchObject({ aplicado: false, resultado: { valido: false, codigoMotivo: 'NO_COMBINABLE' } });
    expect(c.total).toBe(180);
  });

  it('total nunca negativo aunque los cupones sumen más que el pedido', () => {
    const a = cupon({ id: 5, codigo: 'MENOS150', tipo: 'MONTO_FIJO', valor: 150, combinaConCupones: true });
    const b = cupon({ id: 6, codigo: 'MENOS100', tipo: 'MONTO_FIJO', valor: 100, combinaConCupones: true });
    const c = cotizar({ cupones: [entrada(a), entrada(b)], costoEnvio: 10 });
    expect(c).toMatchObject({ descuentoCupon: 200, baseProductos: 0, costoEnvio: 10, total: 10 });
    // Mismo tipo: por código (MENOS100 antes que MENOS150), recortado al saldo.
    expect(c.cupones.map((x) => x.descuento)).toEqual([100, 100]);
  });

  it('un código que no existe se informa con lo que escribió el comprador', () => {
    const c = cotizar({ cupones: [entrada(cupon()), entrada(null, 'NOEXISTE')] });
    expect(c.cupones[1]).toMatchObject({ codigo: 'NOEXISTE', aplicado: false, resultado: { valido: false } });
    expect(c.descuentoCupon).toBe(20);
  });

  it('envío gratis en recojo: no válido, el de descuento sigue aplicado', () => {
    const c = cotizarCarrito({
      lineas: [linea(1, 2, 100)],
      promociones: [],
      ahora: AHORA,
      costoEnvio: 0,
      cupones: [
        { ...entrada(cupon()), tipoEntrega: 'RECOJO' },
        { ...entrada(envio()), tipoEntrega: 'RECOJO' },
      ],
    });
    expect(c.cupones[1].resultado).toMatchObject({ valido: false, codigoMotivo: 'SOLO_DELIVERY' });
    expect(c.total).toBe(180);
  });
});

describe('Cupones con promociones automáticas', () => {
  it('cupón que no se combina con promociones: gana lo que más ahorra y se explica', () => {
    const p = promo({ nombre: '-30 %', valor: 30, combinableConCupon: true });
    const c = cotizar({ promociones: [p], cupones: [entrada(cupon({ combinaConPromociones: false }))], costoEnvio: 0 });
    // Promo: 60; cupón solo: 20 → se queda la promo.
    expect(c).toMatchObject({ descuentoPromociones: 60, descuentoCupon: 0, cuponAplicado: false, total: 140 });
    expect(c.mensajeCupon).toBe('Tu cupón no se combina con «-30 %»: mantuvimos la promoción porque ahorras más.');
  });

  it('dos cupones y una promo combinable: van los tres', () => {
    const p = promo({ nombre: '-10 %', valor: 10, combinableConCupon: true });
    const c = cotizar({ promociones: [p], cupones: [entrada(cupon()), entrada(envio())] });
    // 200 − 20 (promo) = 180; cupón 10 % de 180 = 18; envío 0.
    expect(c).toMatchObject({ descuentoPromociones: 20, descuentoCupon: 18, costoEnvio: 0, total: 162 });
  });

  it('el envío gratis que no acepta promociones queda fuera si la promo ahorra más que el envío', () => {
    const p = promo({ nombre: '-25 %', valor: 25, combinableConCupon: true });
    const sinPromos = envio({ combinaConPromociones: false });
    const c = cotizar({ promociones: [p], cupones: [entrada(cupon()), entrada(sinPromos)], costoEnvio: 15 });
    // Opciones: promo+DESC10 = 50+15 = 65 de ahorro; con el envío gratis no hay promo: 20+15 = 35.
    expect(c.cupones[0]).toMatchObject({ aplicado: true });
    expect(c.cupones[1]).toMatchObject({ aplicado: false });
    expect(c.cupones[1].mensaje).toMatch(/ENVIOGRATIS no se combina con «-25 %»/);
    expect(c.total).toBe(150 - 15 + 15);
  });
});

describe('Monto fijo por pedido (AUTOMATICO_MONTO_PEDIDO)', () => {
  it('S/ 20 en compras desde S/ 150: aplica en el pedido, no en las líneas', () => {
    const r = evaluarPromociones([porPedido()], [linea(1, 2, 100)], { ahora: AHORA });
    expect(r).toMatchObject({ descuentoTotal: 20, descuentoPedido: 20, descuentoPorLinea: [0] });
    expect(r.aplicadas[0]).toMatchObject({ tipo: 'AUTOMATICO_MONTO_PEDIDO', descuento: 20, lineas: [] });
  });

  it('bajo el mínimo no aplica y avisa cuánto falta', () => {
    const r = evaluarPromociones([porPedido()], [linea(1, 1, 120)], { ahora: AHORA });
    expect(r.descuentoTotal).toBe(0);
    expect(r.avisos[0]).toMatchObject({ montoFaltante: 30, mensaje: 'Agrega S/ 30.00 más para activar «S/ 20 desde S/ 150»' });
  });

  it('se suma a las de línea; el mínimo se mide sobre el bruto', () => {
    const r = evaluarPromociones([porPedido(), promo({ valor: 10 })], [linea(1, 2, 100)], { ahora: AHORA });
    expect(r).toMatchObject({ descuentoTotal: 40, descuentoPedido: 20, descuentoPorLinea: [20] });
  });

  it('no combinable con promociones: compite y gana lo que más ahorra (empate: las de línea)', () => {
    const gana = evaluarPromociones([porPedido({ combinableConPromociones: false }), promo({ valor: 5 })], [linea(1, 2, 100)], { ahora: AHORA });
    expect(gana).toMatchObject({ descuentoTotal: 20, descuentoPedido: 20, descuentoPorLinea: [0] });
    const empate = evaluarPromociones([porPedido({ combinableConPromociones: false }), promo({ valor: 10 })], [linea(1, 2, 100)], { ahora: AHORA });
    expect(empate).toMatchObject({ descuentoTotal: 20, descuentoPedido: 0, descuentoPorLinea: [20] });
  });

  it('solo UNA por pedido: la que más ahorra; a igual monto, la de mayor prioridad', () => {
    const a = porPedido({ id: 1, nombre: 'A', valor: 20 });
    const b = porPedido({ id: 2, nombre: 'B', valor: 35, montoMinimo: 200 });
    const c = porPedido({ id: 3, nombre: 'C', valor: 35, montoMinimo: 100, prioridad: 5 });
    const r = evaluarPromociones([a, b, c], [linea(1, 2, 100)], { ahora: AHORA });
    expect(r.aplicadas.map((x) => x.nombre)).toEqual(['C']);
    expect(r.descuentoPedido).toBe(35);
  });

  it('nunca más que lo que queda: con un 2x1 que regala casi todo, recorta', () => {
    const dosPorUno = promo({ tipo: 'COMPRA_X_LLEVA_Y', cantidadCompra: 1, cantidadLleva: 1, beneficio: 'GRATIS', valor: 0 });
    const r = evaluarPromociones([dosPorUno, porPedido({ valor: 140, montoMinimo: 0 })], [linea(1, 2, 75)], { ahora: AHORA });
    expect(r.descuentoTotal).toBe(150);
    expect(r.descuentoPedido).toBe(75);
  });

  it('con cupón: el cupón va sobre las líneas y el total no baja de 0', () => {
    const c = cotizar({
      promociones: [porPedido({ combinableConCupon: true })],
      cupones: [entrada(cupon({ tipo: 'MONTO_FIJO', valor: 190 }))],
      costoEnvio: 0,
    });
    expect(c).toMatchObject({ descuentoPromociones: 20, descuentoCupon: 180, total: 0 });
  });

  it('etiqueta legible', () => {
    expect(etiquetaPromocion({ tipo: 'AUTOMATICO_MONTO_PEDIDO', valor: 20 })).toBe('-S/ 20.00 en tu pedido');
  });
});

describe('Lotes · reglas puras', () => {
  it('alfabeto sin 0/O/1/I y formato PREFIJO-XXXX', () => {
    expect(ALFABETO_LOTE).not.toMatch(/[0O1I]/);
    let i = 0;
    const codigo = generarCodigoLote(' verano ', 8, (n) => i++ % n);
    expect(codigo).toMatch(/^VERANO-[A-HJ-NP-Z2-9]{8}$/);
    expect(generarCodigoLote(null, 6, () => 0)).toBe('AAAAAA');
  });

  it('valida cantidad, longitud, prefijo y que alcancen las combinaciones', () => {
    expect(validarLote({ cantidad: 10000, longitud: 8 })).toBeNull();
    expect(validarLote({ cantidad: 0, longitud: 8 })).toMatch(/cantidad/);
    expect(validarLote({ cantidad: 10001, longitud: 8 })).toMatch(/cantidad/);
    expect(validarLote({ cantidad: 10, longitud: 5 })).toMatch(/longitud/);
    expect(validarLote({ cantidad: 10, longitud: 8, prefijo: 'MUY-LARGO' })).toMatch(/prefijo/);
    expect(validarLote({ cantidad: 10, longitud: 16, prefijo: 'ABCDEFGHIJ' })).toBeNull();
    // 32^6 ≈ 1 073 741 824: alcanza para 10 000 con margen de 1000x.
    expect(validarLote({ cantidad: 10000, longitud: 6 })).toBeNull();
  });

  it('CSV: comillas, separadores y sin fórmulas para Excel', () => {
    expect(campoCsv('ABC')).toBe('ABC');
    expect(campoCsv('a,b')).toBe('"a,b"');
    expect(campoCsv('di "hola"')).toBe('"di ""hola"""');
    expect(campoCsv('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
  });
});
