import {
  agruparFilasVariantes,
  filaDescribeVariante,
  modeloDeFila,
  valorColor,
} from './carga-variantes';

describe('carga masiva con variantes', () => {
  it('modelo: quita " - color/talla" del nombre; si no lo nombra, deja el nombre entero', () => {
    expect(modeloDeFila('Enterizo Lili - Hueso /Stanadar', 'Hueso', 'Standar')).toBe('Enterizo Lili');
    expect(modeloDeFila('Conjunto hojas - Verde/Stanadar', 'Verde', 'Standar')).toBe('Conjunto hojas');
    expect(modeloDeFila('Polo básico', 'Rojo', 'M')).toBe('Polo básico');
    expect(modeloDeFila('Polo - manga corta - Rojo', 'Rojo', '')).toBe('Polo - manga corta');
    expect(modeloDeFila('T-shirt Rojo', 'Rojo', '')).toBe('T-shirt Rojo');
  });

  it('color: mismo color escrito distinto es uno solo', () => {
    expect(valorColor(' negro ')).toBe('Negro');
    expect(valorColor('Negro ')).toBe('Negro');
    expect(valorColor('café')).toBe('Café');
  });

  it('agrupa el Excel de ELEGAN: 21 filas → 5 modelos, colores normalizados', () => {
    const fila = (index: number, descripcion: string, color: string) => ({ index, descripcion, color, talla: 'Standar' });
    const { grupos, repetidas } = agruparFilasVariantes([
      fila(0, 'Conjunto hojas - Verde/Stanadar', 'Verde'),
      fila(1, 'Conjunto hojas - Cafe/Stanadar', 'Café'),
      fila(2, 'Enterizo Lili - Negro /Stanadar', 'negro'),
      fila(3, 'Enterizo Lili - Guinda /Stanadar', 'Guinda'),
      fila(4, 'Vestido Elsa - Negro /Stanadar', 'Negro '),
      fila(5, 'Vestido Trival - Beige /Stanadar', 'Beige'),
    ]);
    expect(repetidas).toEqual([]);
    expect(grupos.map((g) => g.modelo)).toEqual(['Conjunto hojas', 'Enterizo Lili', 'Vestido Elsa', 'Vestido Trival']);
    const lili = grupos[1];
    expect(lili.opciones).toEqual([
      { nombre: 'Color', valores: ['Negro', 'Guinda'] },
      { nombre: 'Talla', valores: ['Standar'] },
    ]);
    expect(lili.filas).toEqual([
      { index: 2, valores: { Color: 'Negro', Talla: 'Standar' } },
      { index: 3, valores: { Color: 'Guinda', Talla: 'Standar' } },
    ]);
  });

  it('solo talla: sin atributo Color; color o talla faltante queda "Único"/"Única"', () => {
    const { grupos } = agruparFilasVariantes([
      { index: 0, descripcion: 'Jean', color: '', talla: '28' },
      { index: 1, descripcion: 'Jean', color: '', talla: '30' },
      { index: 2, descripcion: 'Polo', color: 'Rojo', talla: 'M' },
      { index: 3, descripcion: 'Polo', color: 'Azul', talla: '' },
    ]);
    expect(grupos[0].opciones).toEqual([{ nombre: 'Talla', valores: ['28', '30'] }]);
    expect(grupos[1].filas[1].valores).toEqual({ Color: 'Azul', Talla: 'Única' });
  });

  it('la misma combinación dos veces en un modelo: la segunda se rechaza', () => {
    const { grupos, repetidas } = agruparFilasVariantes([
      { index: 0, descripcion: 'Polo - Rojo', color: 'Rojo', talla: 'M' },
      { index: 1, descripcion: 'Polo - rojo', color: 'rojo', talla: 'M' },
    ]);
    expect(grupos[0].filas).toHaveLength(1);
    expect(repetidas).toEqual([{ index: 1, motivo: 'Polo: la combinación Rojo / M está repetida en el Excel' }]);
  });

  it('una fila solo actualiza la variante que describe (8806 de ELEGAN)', () => {
    const abrigo = { descripcion: 'Abrigo 932 - Negro / L', padreDescripcion: 'Abrigo 932' };
    expect(filaDescribeVariante('Abrigo 932 - Negro / L', abrigo)).toBe(true);
    expect(filaDescribeVariante('abrigo 932 - negro / l', abrigo)).toBe(true);
    expect(filaDescribeVariante('Abrigo 932 negro talla L', abrigo)).toBe(true);
    expect(filaDescribeVariante('Conjunto hojas - Verde/Stanadar', abrigo)).toBe(false);
    expect(filaDescribeVariante('', abrigo)).toBe(false);
  });
});
