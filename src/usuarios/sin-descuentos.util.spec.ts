import { ForbiddenException } from '@nestjs/common';
import { verificarSinDescuentos } from './sin-descuentos.util';

const cajero = { rol: 'USUARIO_EMPRESA', bloquearDescuentos: true };
const linea = (precio: number, lista?: number, descuento = 0) => ({
  nuevoValorUnitario: precio,
  ...(lista != null ? { precioUnitarioOriginal: lista } : {}),
  descuento,
});

describe('verificarSinDescuentos', () => {
  it('venta a precio de lista pasa', () => {
    expect(() =>
      verificarSinDescuentos(cajero, { descuento: 0, detalles: [linea(10, 10)] }),
    ).not.toThrow();
  });
  it('descuento por línea se rechaza', () => {
    expect(() =>
      verificarSinDescuentos(cajero, { detalles: [linea(9, 10, 10)] }),
    ).toThrow(ForbiddenException);
  });
  it('línea más barata que su lista cuenta como descuento', () => {
    expect(() =>
      verificarSinDescuentos(cajero, { detalles: [linea(9, 10)] }),
    ).toThrow(ForbiddenException);
  });
  it.each(['descuento', 'montoDescuentoGlobal', 'cotizDescuento', 'descuentoOT', 'descuentoPorcOT'])(
    'descuento global en %s se rechaza',
    (campo) => {
      expect(() =>
        verificarSinDescuentos(cajero, { [campo]: 5, detalles: [linea(10, 10)] }),
      ).toThrow(ForbiddenException);
    },
  );
  it('redondeo del precio no cuenta como descuento', () => {
    expect(() =>
      verificarSinDescuentos(cajero, { detalles: [linea(9.999, 10)] }),
    ).not.toThrow();
  });
  it('sin el candado o siendo admin no se revisa', () => {
    const dto = { descuento: 5, detalles: [linea(9, 10, 10)] };
    expect(() =>
      verificarSinDescuentos({ rol: 'USUARIO_EMPRESA', bloquearDescuentos: false }, dto),
    ).not.toThrow();
    expect(() =>
      verificarSinDescuentos({ rol: 'ADMIN_EMPRESA', bloquearDescuentos: true }, dto),
    ).not.toThrow();
  });
});

/**
 * Cupón de la tienda: el descuento lo canjeó el comprador, no el cajero. Al
 * documentar ese pedido (pedidoTiendaId) se permite ese monto y nada más.
 */
describe('verificarSinDescuentos · descuento autorizado (cupón del pedido)', () => {
  // Boleta del POS: el descuento global va prorrateado en las líneas y en `descuento`.
  const boletaConCupon = (descuento: number, lineas: Array<[number, number, number]>) => ({
    descuento,
    detalles: lineas.map(([lista, nuevo, cantidad]) => ({
      precioUnitarioOriginal: lista,
      nuevoValorUnitario: nuevo,
      cantidad,
      descuento: 0,
    })),
  });

  it('boleta del pedido con el cupón exacto pasa', () => {
    const dto = boletaConCupon(10, [[50, 45, 2]]);
    expect(() => verificarSinDescuentos(cajero, dto, 10)).not.toThrow();
  });

  it('nota de venta del pedido (montoDescuentoGlobal) pasa', () => {
    expect(() =>
      verificarSinDescuentos(cajero, { montoDescuentoGlobal: 10, detalles: [linea(50, 50)] }, 10),
    ).not.toThrow();
  });

  it('redondeo del prorrateo (céntimos) no lo bloquea', () => {
    const dto = boletaConCupon(3.33, [[9.99, 9.6567, 1], [1.13, 1.0923, 7]]);
    expect(() => verificarSinDescuentos(cajero, dto, 3.33)).not.toThrow();
  });

  it('el cajero no puede agregar más descuento que el del cupón', () => {
    expect(() => verificarSinDescuentos(cajero, boletaConCupon(15, [[50, 42.5, 2]]), 10)).toThrow(ForbiddenException);
  });

  it('ni un descuento por línea propio, aunque el total sea menor que el cupón', () => {
    expect(() => verificarSinDescuentos(cajero, { detalles: [linea(9, 10, 5)] }, 10)).toThrow(ForbiddenException);
  });

  it('sin descuento autorizado sigue bloqueando como antes', () => {
    expect(() => verificarSinDescuentos(cajero, boletaConCupon(10, [[50, 45, 2]]), 0)).toThrow(ForbiddenException);
  });
});
