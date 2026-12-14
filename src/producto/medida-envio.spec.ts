import { medidaEnvio } from './medida-envio';

describe('medidaEnvio', () => {
  it('sin dato no toca lo guardado', () => {
    expect(medidaEnvio(undefined)).toBeUndefined();
  });

  it('null, vacío o 0 borran el dato', () => {
    expect(medidaEnvio(null)).toBeNull();
    expect(medidaEnvio('')).toBeNull();
    expect(medidaEnvio(0)).toBeNull();
  });

  it('guarda el número, también si llega como texto', () => {
    expect(Number(medidaEnvio(1500))).toBe(1500);
    expect(Number(medidaEnvio('12.5'))).toBe(12.5);
  });

  it('ignora lo que no es un número válido', () => {
    expect(medidaEnvio('abc')).toBeUndefined();
    expect(medidaEnvio(-3)).toBeUndefined();
  });
});

describe('medidasDeFila (Excel de productos)', () => {
  const { medidasDeFila, medidaDeCelda } = require('./medida-envio');
  const { valorDeColumna } = require('./disponibilidad.util');

  it('lee las columnas sin importar mayúsculas y deja fuera las vacías', () => {
    const fila = { 'Peso (g)': '1500', 'Alto (cm)': 10, 'ANCHO (CM)': '', 'Largo (cm)': '30,5' };
    expect(medidasDeFila((n: string[]) => valorDeColumna(fila, n))).toEqual({
      pesoGramos: 1500,
      altoCm: 10,
      largoCm: 30.5,
    });
  });

  it('lee los paquetes por unidad solo si es un entero de 1 a 999', () => {
    const leer = (fila: Record<string, unknown>) => medidasDeFila((n: string[]) => valorDeColumna(fila, n));
    expect(leer({ 'Paquetes por unidad': '2' })).toEqual({ paquetesEnvio: 2 });
    expect(leer({ BULTOS: 3 })).toEqual({ paquetesEnvio: 3 });
    expect(leer({ 'PAQUETES POR UNIDAD': '1,5' })).toEqual({});
    expect(leer({ 'PAQUETES POR UNIDAD': 5000 })).toEqual({});
    expect(leer({ 'PAQUETES POR UNIDAD': '' })).toEqual({});
  });

  it('una celda vacía, en 0 o con texto no cambia nada', () => {
    expect(medidaDeCelda('')).toBeUndefined();
    expect(medidaDeCelda(0)).toBeUndefined();
    expect(medidaDeCelda('s/d')).toBeUndefined();
    expect(medidaDeCelda(null)).toBeUndefined();
  });
});
