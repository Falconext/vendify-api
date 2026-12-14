import {
  MAX_IDS_EXPORT,
  PEDIDOS_SIN_CONVERTIR,
  alternativasBusquedaComprobante,
  idsDeExport,
  limpiarDescripcionFiltros,
  pideSinConvertir,
} from './filtros-listado';

describe('alternativasBusquedaComprobante', () => {
  it('sin búsqueda no filtra', () => {
    expect(alternativasBusquedaComprobante('')).toEqual([]);
    expect(alternativasBusquedaComprobante('   ')).toEqual([]);
    expect(alternativasBusquedaComprobante(undefined)).toEqual([]);
  });

  it('texto: serie y cliente, sin correlativo', () => {
    const alt = alternativasBusquedaComprobante('ana');
    expect(alt).toHaveLength(4);
    expect(alt).toContainEqual({ cliente: { nombre: { contains: 'ana', mode: 'insensitive' } } });
    expect(alt.some((a) => 'correlativo' in a)).toBe(false);
  });

  it('número: también busca por correlativo y celular', () => {
    const alt = alternativasBusquedaComprobante('123');
    expect(alt).toContainEqual({ correlativo: 123 });
    expect(alt).toContainEqual({ cliente: { telefono: { contains: '123' } } });
  });
});

describe('PEDIDOS_SIN_CONVERTIR', () => {
  it('solo notas de pedido vigentes, sin derivado ni facturadas en grupo', () => {
    expect(PEDIDOS_SIN_CONVERTIR).toEqual({
      tipoDoc: 'NP',
      estadoEnvioSunat: { not: 'ANULADO' },
      comprobantesDerivados: { none: {} },
      consolidadoEn: { is: null },
    });
  });

  it('pideSinConvertir acepta texto y booleano', () => {
    expect(pideSinConvertir('true')).toBe(true);
    expect(pideSinConvertir(true)).toBe(true);
    expect(pideSinConvertir('false')).toBe(false);
    expect(pideSinConvertir(undefined)).toBe(false);
    expect(pideSinConvertir('1')).toBe(false);
  });
});

describe('idsDeExport', () => {
  it('lee el CSV de la query y el arreglo del body', () => {
    expect(idsDeExport('3, 5,8')).toEqual([3, 5, 8]);
    expect(idsDeExport([3, '5', 8])).toEqual([3, 5, 8]);
  });

  it('descarta basura, negativos, decimales y repetidos', () => {
    expect(idsDeExport('1,abc,-2,0,1.5,1,,7')).toEqual([1, 7]);
    expect(idsDeExport([1, null, {}, '7; DROP', 7, 1])).toEqual([1, 7]);
    expect(idsDeExport(undefined)).toEqual([]);
    expect(idsDeExport('')).toEqual([]);
  });

  it('corta en el tope', () => {
    expect(idsDeExport([1, 2, 3, 4], 2)).toEqual([1, 2]);
    expect(MAX_IDS_EXPORT).toBe(5000);
  });
});

describe('limpiarDescripcionFiltros', () => {
  it('una sola línea, sin caracteres de control y acotada', () => {
    expect(limpiarDescripcionFiltros('  Pestaña: Ventas\n\t· Búsqueda: ana  ')).toBe('Pestaña: Ventas · Búsqueda: ana');
    expect(limpiarDescripcionFiltros('x'.repeat(500))).toHaveLength(300);
    expect(limpiarDescripcionFiltros(undefined)).toBe('');
  });
});
