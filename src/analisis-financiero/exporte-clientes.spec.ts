import { filtrarClientes, tablasClientes } from './exporte-clientes';

const analisis = {
  periodo: { label: 'Noviembre 2026' },
  clientes: [
    { clienteId: 1, nombre: 'ANA SAC', nroDoc: '20123456789', ciudad: 'Lima', compras: 4, ingreso: 800, ticketPromedio: 200, primeraCompra: '2026-11-02T15:00:00.000Z', ultimaCompra: '2026-11-20T15:00:00.000Z', mesesActivos: 1, diasDesdeUltima: 8 },
    { clienteId: null, nombre: 'CLIENTES VARIOS', nroDoc: null, ciudad: 'Sin ciudad', compras: 9, ingreso: 300.5, ticketPromedio: 33.39, primeraCompra: null, ultimaCompra: null, mesesActivos: 1, diasDesdeUltima: null },
  ],
  ciudades: [{ ciudad: 'Lima', departamento: 'LIMA', provincia: 'LIMA', distrito: null, compras: 4, clientes: 1, ingreso: 800, participacion: 72.7 }],
};

describe('filtrarClientes', () => {
  it('por nombre, documento o ciudad, como el buscador de la pantalla', () => {
    expect(filtrarClientes(analisis.clientes, 'ana').map((c) => c.nombre)).toEqual(['ANA SAC']);
    expect(filtrarClientes(analisis.clientes, '2012').map((c) => c.nombre)).toEqual(['ANA SAC']);
    expect(filtrarClientes(analisis.clientes, 'sin ciudad').map((c) => c.nombre)).toEqual(['CLIENTES VARIOS']);
    expect(filtrarClientes(analisis.clientes, '')).toHaveLength(2);
  });
});

describe('tablasClientes', () => {
  it('clientes y ciudades con totales', () => {
    const t = tablasClientes(analisis, { sede: 'Principal' });
    expect(t.clientes.filas).toHaveLength(2);
    expect(t.clientes.filas[0]).toMatchObject({ posicion: 1, nombre: 'ANA SAC', compras: 4, ingreso: 800, dias: 8 });
    expect(t.clientes.filas[1]).toMatchObject({ nroDoc: '', dias: '' });
    expect(t.clientes.totales).toEqual({ compras: 13, ingreso: 1100.5 });
    expect(t.clientes.subtitulo).toBe('Periodo: Noviembre 2026 · Sede: Principal');
    expect(t.ciudades.filas[0]).toMatchObject({ ciudad: 'Lima', participacion: 72.7 });
  });

  it('el exporte respeta la búsqueda (y renumera)', () => {
    const t = tablasClientes(analisis, { buscar: 'varios' });
    expect(t.clientes.filas.map((f) => f.nombre)).toEqual(['CLIENTES VARIOS']);
    expect(t.clientes.filas[0].posicion).toBe(1);
    expect(t.clientes.subtitulo).toContain('Búsqueda: "varios"');
  });

  it('sin datos no rompe', () => {
    const t = tablasClientes({});
    expect(t.clientes.filas).toEqual([]);
    expect(t.ciudades.filas).toEqual([]);
  });
});
