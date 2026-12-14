/**
 * TIENDA MINERA (13-11) escribía "123" en el N° de orden de Shalom: el sistema
 * creía que la guía existía y Shalom respondía en inglés al rastrear.
 */
import { errorNroOrdenShalom, nroOrdenShalomValido } from './nro-orden-shalom';

describe('N° de orden de Shalom', () => {
  it('los reales tienen 8 a 10 dígitos', () => {
    for (const n of ['10004110', '100265828', '1000041401', ' 103479329 ']) expect(nroOrdenShalomValido(n)).toBe(true);
    for (const n of ['1', '12', '123', 'xs', '920634', '3333333', 'aaaaaaaaaaaa', '12345678901', '']) expect(nroOrdenShalomValido(n)).toBe(false);
  });

  it('vacío está bien (todavía no se genera la guía)', () => {
    expect(errorNroOrdenShalom('SHALOM_PRO', '')).toBeNull();
    expect(errorNroOrdenShalom('SHALOM_PRO', undefined)).toBeNull();
  });

  it('escrito a mano y falso: se rechaza con un mensaje que dice qué hacer', () => {
    expect(errorNroOrdenShalom('SHALOM_PRO', '123')).toMatch(/"123" no es un N° de orden de Shalom.*Generar guía Shalom/);
    expect(errorNroOrdenShalom('SHALOM_COD', '1')).toMatch(/no es un N° de orden/);
  });

  it('otros couriers no se tocan (reparto propio, Olva)', () => {
    expect(errorNroOrdenShalom('PROPIOS', '005')).toBeNull();
    expect(errorNroOrdenShalom('OLVA', 'QA-1')).toBeNull();
    expect(errorNroOrdenShalom(null, '1')).toBeNull();
  });
});
