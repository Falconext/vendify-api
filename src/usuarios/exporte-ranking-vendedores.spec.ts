import { filtrarRanking, tablaRankingVendedores } from './exporte-ranking-vendedores';

const ranking = [
  { posicion: 1, usuario: { nombre: 'Ana Ríos', email: 'ana@x.pe' }, totalVentas: 1000, numComprobantes: 10, ticketPromedio: 100, totalVentasPeriodoAnterior: 800, crecimientoPct: 25 },
  { posicion: 2, usuario: { nombre: 'Luis', email: 'luis@x.pe' }, totalVentas: 500.5, numComprobantes: 5, ticketPromedio: 100.1, totalVentasPeriodoAnterior: 0, crecimientoPct: null },
  { posicion: 3, usuario: null, totalVentas: 10, numComprobantes: 1, ticketPromedio: 10, totalVentasPeriodoAnterior: 0, crecimientoPct: null },
];
const rango = { fechaInicio: '2026-11-01', fechaFin: '2026-11-28' };

describe('filtrarRanking', () => {
  it('por nombre o correo, como el buscador de la pantalla', () => {
    expect(filtrarRanking(ranking, 'ANA').map((v) => v.posicion)).toEqual([1]);
    expect(filtrarRanking(ranking, 'luis@').map((v) => v.posicion)).toEqual([2]);
    expect(filtrarRanking(ranking, '  ')).toHaveLength(3);
  });
});

describe('tablaRankingVendedores', () => {
  it('arma filas y totales; sin periodo anterior el crecimiento queda vacío', () => {
    const t = tablaRankingVendedores(ranking, rango);
    expect(t.filas[0]).toMatchObject({ posicion: 1, vendedor: 'Ana Ríos', comprobantes: 10, total: 1000, crecimiento: 25 });
    expect(t.filas[1].crecimiento).toBe('');
    expect(t.filas[2].vendedor).toBe('Usuario eliminado');
    expect(t.totales).toEqual({ comprobantes: 16, total: 1510.5, anterior: 800 });
    expect(t.subtitulo).toBe('Del 2026-11-01 al 2026-11-28 · Todas las sedes · Boletas y facturas no anuladas');
  });

  it('el exporte respeta la búsqueda y la sede', () => {
    const t = tablaRankingVendedores(ranking, { ...rango, sede: 'Norte', buscar: 'luis' });
    expect(t.filas).toHaveLength(1);
    expect(t.totales).toMatchObject({ total: 500.5 });
    expect(t.subtitulo).toContain('Sede: Norte');
    expect(t.subtitulo).toContain('Búsqueda: "luis"');
  });
});
