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

  describe('vehículos y conductores (transporte privado, 19-11)', () => {
    const viaje = (o: any) => guia({
      vehiculoPlaca: 'BXR-845', vehiculoAutorizacion: '15M22031234E', conductorTipoDoc: '1',
      conductorNumDoc: '44556677', conductorNombre: 'Juan', conductorApellidos: 'Quispe Mamani', conductorLicencia: 'q44556677',
      ...o,
    });

    it('sin repetir, el más usado primero, con su TUC y su chofer habitual', () => {
      const r = armarSugerencias([
        viaje({ vehiculoPlaca: 'C5L-912', vehiculoAutorizacion: '', conductorNumDoc: '70112233', conductorNombre: 'Rosa', conductorApellidos: 'Lima', conductorLicencia: 'A70112233' }),
        viaje({ vehiculoPlaca: 'bxr845' }),
        viaje({}),
        viaje({ conductorNumDoc: '70112233', conductorNombre: 'Rosa', conductorApellidos: 'Lima' }),
      ]);
      expect(r.vehiculos.map((v) => [v.placa, v.veces])).toEqual([['BXR845', 3], ['C5L912', 1]]);
      expect(r.vehiculos[0]).toMatchObject({ autorizacion: '15M22031234E', conductorHabitual: '44556677' });
      expect(r.vehiculos[1]).toMatchObject({ autorizacion: '', conductorHabitual: '70112233' });
      // Empate en usos: va primero la del viaje más reciente.
      expect(r.conductores.map((c) => [c.numDoc, c.veces])).toEqual([['70112233', 2], ['44556677', 2]]);
      expect(r.conductores[1]).toMatchObject({ nombres: 'JUAN', apellidos: 'QUISPE MAMANI', licencia: 'Q44556677', tipoDoc: '1' });
    });

    it('incluye los secundarios y descarta datos incompletos', () => {
      const r = armarSugerencias([
        viaje({
          vehiculoPlaca: '', conductorNumDoc: '123',
          vehiculosSecundarios: [{ placa: 'D4F-551', tuce: 'tuce9' }, { placa: 'X' }],
          conductoresSecundarios: [{ tipoDoc: '1', numDoc: '40998877', nombres: 'Luis', apellidos: 'Paz', licencia: 'B40998877' }, { numDoc: '' }],
        }),
      ]);
      expect(r.vehiculos.map((v) => [v.placa, v.autorizacion])).toEqual([['D4F551', 'TUCE9']]);
      expect(r.conductores.map((c) => c.numDoc)).toEqual(['40998877']);
    });

    it('suma la flota de Logística detrás de lo usado en guías', () => {
      const r = armarSugerencias([viaje({})], 1, {
        vehiculos: [{ placa: 'AAA-111', marca: 'Hyundai', modelo: 'H100' }, { placa: 'BXR845', marca: 'Isuzu' }],
        conductores: [{ dni: '41112222', nombre: 'Ana', apellido: 'Ruiz', nroLicencia: 'c41112222' }, { dni: null, nombre: 'Sin', apellido: 'DNI' }],
      });
      expect(r.vehiculos.map((v) => [v.placa, v.veces, v.descripcion])).toEqual([['BXR845', 1, 'Isuzu'], ['AAA111', 0, 'Hyundai H100']]);
      expect(r.conductores.map((c) => [c.numDoc, c.veces, c.licencia])).toEqual([['44556677', 1, 'Q44556677'], ['41112222', 0, 'C41112222']]);
    });

    it('sin guías ni flota devuelve listas vacías', () => {
      expect(armarSugerencias([])).toMatchObject({ vehiculos: [], conductores: [] });
    });
  });
});

import { armarLlegadas } from './sugerencias-guia';

describe('armarLlegadas', () => {
  const g = (dir: string, ub: string, doc: string, cod = '') => ({
    sedeId: 1, transportistaRuc: null, transportistaRazonSocial: null, transportistaMTC: null,
    partidaDireccion: 'X', partidaUbigeo: '150101', partidaCodigoEstablecimiento: null,
    llegadaDireccion: dir, llegadaUbigeo: ub, llegadaCodigoEstablecimiento: cod, destinatarioNumDoc: doc,
  });
  it('agrupa por dirección y ubigeo, junta los destinatarios y ordena por uso', () => {
    const r = armarLlegadas([
      g('Colegio Sr de los Milagros', '110201', '20111111111'),
      g('Av. Lima 1', '150101', '40420741'),
      g('COLEGIO  SR DE LOS MILAGROS', '110201', '20222222222'),
      g('Sin ubigeo', '', '1'),
    ] as any);
    expect(r.map((x) => [x.direccion, x.veces, x.destinatarios])).toEqual([
      ['Colegio Sr de los Milagros', 2, ['20111111111', '20222222222']],
      ['Av. Lima 1', 1, ['40420741']],
    ]);
  });
});
