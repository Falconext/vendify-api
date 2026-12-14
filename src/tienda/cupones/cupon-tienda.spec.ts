/**
 * Reglas puras de los cupones de la tienda (cupon-tienda.ts).
 *
 * Fija cómo se calcula el descuento y cuándo se rechaza un código: tipos,
 * topes, mínimo, vigencia en hora de Lima, usos totales y por cliente,
 * primera compra, alcance, envío gratis, y que el total nunca queda negativo.
 */
import {
  calcularDescuento,
  evaluarCupon,
  fechaLima,
  finDelDiaLima,
  inicioDelDiaLima,
  lineaElegible,
  MENSAJE_CUPON_NO_VALIDO,
  normalizarCelularCupon,
  normalizarCodigoCupon,
  normalizarDocumentoCupon,
  totalesConCupon,
  type ContextoCupon,
  type CuponParaEvaluar,
  type LineaParaCupon,
} from './cupon-tienda';

const AHORA = new Date('2026-11-15T15:00:00.000Z'); // 10:00 en Lima

const cupon = (c: Partial<CuponParaEvaluar> = {}): CuponParaEvaluar => ({
  id: 1,
  codigo: 'BIENVENIDA',
  tipo: 'PORCENTAJE',
  valor: 10,
  activo: true,
  alcance: 'TODO',
  ...c,
});

const linea = (productoId: number, subtotal: number, extra: Partial<LineaParaCupon> = {}): LineaParaCupon => ({
  productoId,
  subtotal,
  ...extra,
});

const ctx = (c: Partial<ContextoCupon> = {}): ContextoCupon => ({
  lineas: [linea(1, 100)],
  ahora: AHORA,
  usos: { usosTotales: 0, usosDelCliente: 0, pedidosPreviosCliente: 0, clienteIdentificado: true },
  ...c,
});

describe('normalizar el código', () => {
  it.each([
    ['bienvenida10', 'BIENVENIDA10'],
    ['  Bienvenida 10 ', 'BIENVENIDA10'],
    ['bien\tvenida\n10', 'BIENVENIDA10'],
    ['ｂｉｅｎ１０', 'BIEN10'], // ancho completo (teclados asiáticos/IME)
    ['año-nuevo', 'AÑO-NUEVO'],
  ])('%j → %s', (entrada, esperado) => {
    expect(normalizarCodigoCupon(entrada)).toBe(esperado);
  });

  it('lo que no es texto queda vacío', () => {
    expect(normalizarCodigoCupon(undefined)).toBe('');
    expect(normalizarCodigoCupon(123)).toBe('');
    expect(normalizarCodigoCupon(null)).toBe('');
  });
});

describe('identificar al cliente', () => {
  it.each([
    ['999888777', '999888777'],
    ['+51 999 888 777', '999888777'],
    ['51-999-888-777', '999888777'],
    ['(01) 456-7890', '014567890'.slice(-9)],
  ])('celular %j → %s', (entrada, esperado) => {
    expect(normalizarCelularCupon(entrada)).toBe(esperado);
  });

  it('celular muy corto o vacío no identifica', () => {
    expect(normalizarCelularCupon('123')).toBeNull();
    expect(normalizarCelularCupon('')).toBeNull();
    expect(normalizarCelularCupon(undefined)).toBeNull();
  });

  it('documento sin separadores y en mayúsculas', () => {
    expect(normalizarDocumentoCupon('4567 8912')).toBe('45678912');
    expect(normalizarDocumentoCupon('20-123456789-1')).toBe('201234567891');
    expect(normalizarDocumentoCupon('ce001234x')).toBe('CE001234X');
    expect(normalizarDocumentoCupon('123')).toBeNull();
  });
});

describe('fechas en hora de Lima', () => {
  it('el inicio es la medianoche de Lima (05:00 UTC)', () => {
    expect(inicioDelDiaLima('2026-12-01').toISOString()).toBe('2026-12-01T05:00:00.000Z');
  });

  it('el fin incluye el último día entero (hasta 04:59:59.999 UTC del día siguiente)', () => {
    expect(finDelDiaLima('2026-12-31').toISOString()).toBe('2027-01-01T04:59:59.999Z');
  });

  it('fechaLima devuelve la fecha calendario de Lima, no la de UTC', () => {
    // 02:00 UTC del 1 de diciembre son las 21:00 del 30 de noviembre en Lima.
    expect(fechaLima(new Date('2026-12-01T02:00:00Z'))).toBe('2026-11-30');
    expect(fechaLima(finDelDiaLima('2026-12-31'))).toBe('2026-12-31');
  });

  it('rechaza un formato de fecha inválido', () => {
    expect(() => inicioDelDiaLima('01/12/2026')).toThrow();
  });
});

describe('tipos de descuento', () => {
  it('PORCENTAJE: 10 % de 100 = 10', () => {
    const r = evaluarCupon(cupon(), ctx());
    expect(r).toMatchObject({ valido: true, descuento: 10, subtotalElegible: 100, envioGratis: false, tipo: 'PORCENTAJE' });
  });

  it('PORCENTAJE redondea a céntimos (15 % de 33.33 = 5.00)', () => {
    expect(calcularDescuento(cupon({ valor: 15 }), 33.33)).toBe(5);
    expect(calcularDescuento(cupon({ valor: 12.5 }), 19.99)).toBe(2.5);
  });

  it('PORCENTAJE con tope: 50 % de 300 con máximo S/ 40 = 40', () => {
    expect(evaluarCupon(cupon({ valor: 50, descuentoMaximo: 40 }), ctx({ lineas: [linea(1, 300)] })).descuento).toBe(40);
  });

  it('PORCENTAJE con tope que no se alcanza no cambia nada', () => {
    expect(calcularDescuento(cupon({ valor: 10, descuentoMaximo: 40 }), 100)).toBe(10);
  });

  it('PORCENTAJE al 100 % deja los productos en 0, nunca negativo', () => {
    expect(calcularDescuento(cupon({ valor: 100 }), 59.9)).toBe(59.9);
    expect(calcularDescuento(cupon({ valor: 150 }), 59.9)).toBe(59.9);
  });

  it('MONTO_FIJO descuenta el monto', () => {
    expect(evaluarCupon(cupon({ tipo: 'MONTO_FIJO', valor: 15 }), ctx()).descuento).toBe(15);
  });

  it('MONTO_FIJO mayor que la compra se topa en lo elegible: el total nunca es negativo', () => {
    const r = evaluarCupon(cupon({ tipo: 'MONTO_FIJO', valor: 50 }), ctx({ lineas: [linea(1, 30)] }));
    expect(r.descuento).toBe(30);
    expect(totalesConCupon(30, 10, r)).toEqual({ descuentoCupon: 30, costoEnvio: 10, baseProductos: 0, total: 10 });
  });

  it('ENVIO_GRATIS no descuenta productos y marca el envío en 0', () => {
    const r = evaluarCupon(cupon({ tipo: 'ENVIO_GRATIS', valor: 0 }), ctx({ tipoEntrega: 'ENVIO' }));
    expect(r).toMatchObject({ valido: true, descuento: 0, envioGratis: true });
    expect(totalesConCupon(100, 12, r)).toEqual({ descuentoCupon: 0, costoEnvio: 0, baseProductos: 100, total: 100 });
  });

  it('ENVIO_GRATIS con recojo en tienda se rechaza (no hay envío que regalar)', () => {
    const r = evaluarCupon(cupon({ tipo: 'ENVIO_GRATIS' }), ctx({ tipoEntrega: 'RECOJO' }));
    expect(r).toMatchObject({ valido: false, codigoMotivo: 'SOLO_DELIVERY' });
  });

  it('ENVIO_GRATIS en tienda que coordina el envío aparte se rechaza', () => {
    const r = evaluarCupon(cupon({ tipo: 'ENVIO_GRATIS' }), ctx({ tipoEntrega: 'ENVIO', envioACoordinar: true }));
    expect(r).toMatchObject({ valido: false, codigoMotivo: 'SOLO_DELIVERY' });
  });

  it('ENVIO_GRATIS sin saber aún la entrega se acepta (el pedido lo revalida)', () => {
    expect(evaluarCupon(cupon({ tipo: 'ENVIO_GRATIS' }), ctx()).valido).toBe(true);
  });

  it('valores guardados como Decimal (string) se leen bien', () => {
    expect(calcularDescuento(cupon({ valor: '12.50' as unknown as number, descuentoMaximo: '5' }), 100)).toBe(5);
  });
});

describe('cuándo NO se puede canjear', () => {
  it('inexistente → mensaje genérico', () => {
    expect(evaluarCupon(null, ctx())).toMatchObject({ valido: false, motivo: MENSAJE_CUPON_NO_VALIDO, codigoMotivo: 'NO_VALIDO' });
  });

  it('desactivado → el mismo mensaje genérico (no revela que existe)', () => {
    expect(evaluarCupon(cupon({ activo: false }), ctx()).motivo).toBe(MENSAJE_CUPON_NO_VALIDO);
  });

  it('aún no empieza → genérico', () => {
    const r = evaluarCupon(cupon({ fechaInicio: inicioDelDiaLima('2026-11-16') }), ctx());
    expect(r).toMatchObject({ valido: false, motivo: MENSAJE_CUPON_NO_VALIDO });
  });

  it('empieza hoy en Lima: vale desde las 00:00 de Lima aunque en UTC sea otro día', () => {
    // 00:30 del 15 en Lima = 05:30 UTC del 15.
    const r = evaluarCupon(cupon({ fechaInicio: inicioDelDiaLima('2026-11-15') }), ctx({ ahora: new Date('2026-11-15T05:30:00Z') }));
    expect(r.valido).toBe(true);
    // 23:30 del 14 en Lima = 04:30 UTC del 15: todavía no.
    const antes = evaluarCupon(cupon({ fechaInicio: inicioDelDiaLima('2026-11-15') }), ctx({ ahora: new Date('2026-11-15T04:30:00Z') }));
    expect(antes.valido).toBe(false);
  });

  it('vence hoy: sirve hasta las 23:59 de Lima y luego dice "venció"', () => {
    const fin = finDelDiaLima('2026-11-15');
    expect(evaluarCupon(cupon({ fechaFin: fin }), ctx({ ahora: new Date('2026-11-16T04:59:00Z') })).valido).toBe(true);
    expect(evaluarCupon(cupon({ fechaFin: fin }), ctx({ ahora: new Date('2026-11-16T05:00:00Z') }))).toMatchObject({
      valido: false,
      codigoMotivo: 'VENCIDO',
      motivo: 'Este cupón ya venció',
    });
  });

  it('agotado: con 50 usos de 50 → "se agotó"; con 49 todavía sirve', () => {
    const c = cupon({ usosMaximos: 50 });
    const usos = { usosDelCliente: 0, pedidosPreviosCliente: 0, clienteIdentificado: true };
    expect(evaluarCupon(c, ctx({ usos: { ...usos, usosTotales: 50 } }))).toMatchObject({ codigoMotivo: 'AGOTADO' });
    expect(evaluarCupon(c, ctx({ usos: { ...usos, usosTotales: 49 } })).valido).toBe(true);
  });

  it('por cliente: 1 uso permitido y ya lo usó → "Ya usaste este cupón"', () => {
    const r = evaluarCupon(
      cupon({ usosPorCliente: 1 }),
      ctx({ usos: { usosTotales: 3, usosDelCliente: 1, pedidosPreviosCliente: 1, clienteIdentificado: true } }),
    );
    expect(r).toMatchObject({ valido: false, codigoMotivo: 'YA_USADO', motivo: 'Ya usaste este cupón' });
  });

  it('por cliente: 3 usos y lleva 2 → todavía sirve; con 3 dice cuántas veces', () => {
    const base = { usosTotales: 3, pedidosPreviosCliente: 2, clienteIdentificado: true };
    expect(evaluarCupon(cupon({ usosPorCliente: 3 }), ctx({ usos: { ...base, usosDelCliente: 2 } })).valido).toBe(true);
    expect(evaluarCupon(cupon({ usosPorCliente: 3 }), ctx({ usos: { ...base, usosDelCliente: 3 } })).motivo).toContain('3 veces');
  });

  it('primera compra: con un pedido previo se rechaza', () => {
    const r = evaluarCupon(
      cupon({ soloPrimeraCompra: true }),
      ctx({ usos: { usosTotales: 0, usosDelCliente: 0, pedidosPreviosCliente: 1, clienteIdentificado: true } }),
    );
    expect(r).toMatchObject({ valido: false, codigoMotivo: 'PRIMERA_COMPRA' });
  });

  it('primera compra sin pedidos previos se acepta', () => {
    expect(evaluarCupon(cupon({ soloPrimeraCompra: true }), ctx()).valido).toBe(true);
  });

  it('sin celular ni documento no se miran las reglas por cliente (las revisa el pedido)', () => {
    const r = evaluarCupon(
      cupon({ soloPrimeraCompra: true, usosPorCliente: 1 }),
      ctx({ usos: { usosTotales: 0, usosDelCliente: 5, pedidosPreviosCliente: 5, clienteIdentificado: false } }),
    );
    expect(r.valido).toBe(true);
  });

  it('mínimo de compra no alcanzado → dice cuánto es el mínimo', () => {
    const r = evaluarCupon(cupon({ montoMinimo: 150 }), ctx());
    expect(r).toMatchObject({ valido: false, codigoMotivo: 'MINIMO', motivo: 'Este cupón requiere una compra mínima de S/ 150.00' });
  });

  it('mínimo justo alcanzado se acepta', () => {
    expect(evaluarCupon(cupon({ montoMinimo: 100 }), ctx()).valido).toBe(true);
  });

  it('el mínimo se mide sobre todo el carrito, no solo lo elegible', () => {
    const c = cupon({ montoMinimo: 100, alcance: 'PRODUCTOS', productoIds: [1] });
    const r = evaluarCupon(c, ctx({ lineas: [linea(1, 40), linea(2, 70)] }));
    expect(r).toMatchObject({ valido: true, subtotalElegible: 40, descuento: 4 });
  });
});

describe('alcance', () => {
  it('PRODUCTOS: solo descuenta las líneas de esos productos', () => {
    const c = cupon({ valor: 20, alcance: 'PRODUCTOS', productoIds: [7] });
    const r = evaluarCupon(c, ctx({ lineas: [linea(7, 50), linea(8, 100)] }));
    expect(r).toMatchObject({ valido: true, subtotalElegible: 50, descuento: 10 });
  });

  it('PRODUCTOS: la variante (talla/color) cuenta como su producto padre', () => {
    const c = cupon({ alcance: 'PRODUCTOS', productoIds: [7] });
    expect(lineaElegible(c, linea(701, 10, { productoPadreId: 7 }))).toBe(true);
    expect(lineaElegible(c, linea(801, 10, { productoPadreId: 8 }))).toBe(false);
  });

  it('CATEGORIAS: entra la línea con alguna de las categorías (principal, extra o madre)', () => {
    const c = cupon({ alcance: 'CATEGORIAS', categoriaIds: [3] });
    expect(lineaElegible(c, linea(1, 10, { categoriaIds: [9, 3] }))).toBe(true);
    expect(lineaElegible(c, linea(1, 10, { categoriaIds: [9] }))).toBe(false);
    expect(lineaElegible(c, linea(1, 10, {}))).toBe(false);
  });

  it('nada del carrito entra en el alcance → "no aplica"', () => {
    const c = cupon({ alcance: 'CATEGORIAS', categoriaIds: [3] });
    expect(evaluarCupon(c, ctx({ lineas: [linea(1, 100, { categoriaIds: [4] })] }))).toMatchObject({
      valido: false,
      codigoMotivo: 'NO_APLICA',
    });
  });

  it('MONTO_FIJO por categoría se topa en lo elegible, no en el carrito', () => {
    const c = cupon({ tipo: 'MONTO_FIJO', valor: 30, alcance: 'CATEGORIAS', categoriaIds: [3] });
    const r = evaluarCupon(c, ctx({ lineas: [linea(1, 20, { categoriaIds: [3] }), linea(2, 200, { categoriaIds: [4] })] }));
    expect(r).toMatchObject({ valido: true, subtotalElegible: 20, descuento: 20 });
  });
});

describe('totales del pedido', () => {
  it('sin cupón el total es subtotal + envío, como siempre', () => {
    expect(totalesConCupon(120, 10, null)).toEqual({ descuentoCupon: 0, costoEnvio: 10, baseProductos: 120, total: 130 });
  });

  it('con cupón el envío no se descuenta', () => {
    expect(totalesConCupon(120, 10, { descuento: 12, envioGratis: false })).toEqual({
      descuentoCupon: 12,
      costoEnvio: 10,
      baseProductos: 108,
      total: 118,
    });
  });

  it('un descuento negativo (dato corrupto) no sube el total', () => {
    expect(totalesConCupon(50, 0, { descuento: -10, envioGratis: false }).total).toBe(50);
  });
});
