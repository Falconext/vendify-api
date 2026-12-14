import { armarSugerencias } from './sugerencias-guia';

const guia = (o: any) => ({
  sedeId: 1,
  transportistaRuc: null,
  transportistaRazonSocial: null,
  transportistaMTC: null,
  partidaDireccion: 'AV. ALMIRANTE MIGUEL GRAU NRO. 1400',
  partidaUbigeo: '150101',
  partidaCodigoEstablecimiento: '0000',
  ...o,
});

describe('Sugerencias de guías anteriores (GONBAQUI 16-11)', () => {
  it('transportistas sin repetir, del más reciente, con cuántas veces se usó', () => {
    const r = armarSugerencias([
      guia({ transportistaRuc: '20206872234', transportistaRazonSocial: 'EMP. DE TRAN. DE PASAJ Y CARGA CAVASSA SAC' }),
      guia({ transportistaRuc: '20614869722', transportistaRazonSocial: 'LA CASA DE LOS JABONES' }),
      guia({ transportistaRuc: '20206872234', transportistaRazonSocial: 'CAVASSA' }),
      guia({ transportistaRuc: '' }),
      guia({ transportistaRuc: '123' }),
    ]);
    expect(r.transportistas.map((t) => [t.ruc, t.veces])).toEqual([
      ['20206872234', 2],
      ['20614869722', 1],
    ]);
    expect(r.transportistas[0].razonSocial).toBe('EMP. DE TRAN. DE PASAJ Y CARGA CAVASSA SAC');
  });

  it('partidas sin repetir (ignora mayúsculas y espacios) y las de esta sede primero', () => {
    const r = armarSugerencias(
      [
        guia({ sedeId: 2, partidaDireccion: 'Jr. Otro 123' }),
        guia({ partidaDireccion: 'URB. SAN VALENTIN MZ F LT 29  II ETAPA', partidaUbigeo: '150135' }),
        guia({ partidaDireccion: 'urb. san valentin mz f lt 29 ii etapa', partidaUbigeo: '150135' }),
        guia({}),
        guia({ partidaDireccion: '', partidaUbigeo: '150101' }),
      ],
      1,
    );
    expect(r.partidas.map((p) => p.direccion)).toEqual([
      'URB. SAN VALENTIN MZ F LT 29  II ETAPA',
      'AV. ALMIRANTE MIGUEL GRAU NRO. 1400',
      'Jr. Otro 123',
    ]);
    expect(r.partidas[0]).toMatchObject({ ubigeo: '150135', deEstaSede: true });
    expect(r.partidas[2].deEstaSede).toBe(false);
  });

  it('propone la partida más usada de la sede, no la última (GONBAQUI 17-11)', () => {
    const almacen = { partidaDireccion: 'URB. SAN VALENTIN MZ F LT 29 II ETAPA', partidaUbigeo: '150135' };
    const r = armarSugerencias(
      [guia({ partidaDireccion: 'Jr. Una vez 456' }), guia(almacen), guia(almacen), guia(almacen)],
      1,
    );
    expect(r.partidas.map((p) => [p.direccion, p.veces])).toEqual([
      ['URB. SAN VALENTIN MZ F LT 29 II ETAPA', 3],
      ['Jr. Una vez 456', 1],
    ]);
  });
});
