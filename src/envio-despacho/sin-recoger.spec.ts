import { aPaquete, courierDe, diasEnAgencia, llegadaAlDestino, nivelSinRecoger, ordenarSinRecoger, resumenSinRecoger } from './sin-recoger';

const lima = (s: string) => new Date(`${s}-05:00`);

describe('paquetes sin recoger en la agencia', () => {
  it('la llegada es el último paso a EN_AGENCIA o EN_DESTINO del historial', () => {
    const historial = [
      { estado: 'EN_CAMINO', fecha: '2026-11-20T15:00:00Z' },
      { estado: 'EN_AGENCIA', fecha: '2026-11-22T15:00:00Z' },
      { estado: 'EN_CAMINO', fecha: '2026-11-23T15:00:00Z' },
      { estado: 'EN_DESTINO', fecha: '2026-11-25T15:00:00Z' },
    ];
    expect(llegadaAlDestino(historial, new Date(0)).toISOString()).toBe('2026-11-25T15:00:00.000Z');
  });

  it('sin historial usa la última actualización del despacho', () => {
    const respaldo = new Date('2026-11-30T12:00:00Z');
    expect(llegadaAlDestino(null, respaldo)).toBe(respaldo);
    expect(llegadaAlDestino([{ estado: 'EN_AGENCIA', fecha: 'no-es-fecha' }], respaldo)).toBe(respaldo);
  });

  it('cuenta días de calendario en Lima: llegó anoche y hoy es 1 día', () => {
    expect(diasEnAgencia(lima('2026-12-01T23:30:00'), lima('2026-12-02T08:00:00'))).toBe(1);
    expect(diasEnAgencia(lima('2026-12-02T07:00:00'), lima('2026-12-02T20:00:00'))).toBe(0);
    expect(diasEnAgencia(lima('2026-11-02T10:00:00'), lima('2026-12-02T10:00:00'))).toBe(30);
  });

  it('amarillo desde 7 días y rojo desde 15', () => {
    expect(nivelSinRecoger(6)).toBe('reciente');
    expect(nivelSinRecoger(7)).toBe('aviso');
    expect(nivelSinRecoger(14)).toBe('aviso');
    expect(nivelSinRecoger(15)).toBe('vencido');
  });

  it('nombre del courier', () => {
    expect(courierDe('SHALOM_PRO')).toBe('Shalom');
    expect(courierDe('SHALOM_COD')).toBe('Shalom');
    expect(courierDe('OLVA')).toBe('Olva');
    expect(courierDe('OTRO')).toBe('Otra agencia');
  });

  it('arma la fila con lo que pide Shalom para el retorno', () => {
    const p = aPaquete(
      {
        comprobanteId: 9,
        transportista: 'SHALOM_PRO',
        agenciaTransporte: null,
        agenciaDestino: 'Shalom Cusco Centro',
        nroOrden: '106096103',
        claveOrden: 'JCH3',
        codigoGuia: null,
        celularDest: null,
        montoCOD: null,
        historial: [{ estado: 'EN_AGENCIA', fecha: '2026-11-14T15:00:00Z' }],
        actualizadoEn: new Date(),
        comprobante: { serie: 'NV01', correlativo: 16, saldo: 45.5, cliente: { nombre: 'Rosa Quispe', nroDoc: '45678912', telefono: '51987654321' } },
      },
      lima('2026-12-02T10:00:00'),
    );
    expect(p).toMatchObject({
      documento: 'NV01-00000016',
      cliente: 'Rosa Quispe',
      documentoCliente: '45678912',
      celular: '51987654321',
      courier: 'Shalom',
      agencia: 'Shalom Cusco Centro',
      nroOrden: '106096103',
      clave: 'JCH3',
      saldo: 45.5,
      dias: 18,
      nivel: 'vencido',
    });
  });

  it('ordena del que más espera al que menos y cuenta amarillos y rojos', () => {
    const base = { comprobanteId: 1, documento: 'A', cliente: '', documentoCliente: null, celular: null, courier: 'Shalom', agencia: null, nroOrden: null, clave: null, saldo: 0, llegadaEn: '' };
    const lista = ordenarSinRecoger([
      { ...base, documento: 'B', dias: 3, nivel: 'reciente' },
      { ...base, documento: 'C', dias: 20, nivel: 'vencido' },
      { ...base, documento: 'D', dias: 8, nivel: 'aviso' },
    ]);
    expect(lista.map((p) => p.documento)).toEqual(['C', 'D', 'B']);
    expect(resumenSinRecoger(lista)).toEqual({ total: 3, aviso: 1, vencidos: 1, diasAviso: 7, diasLimite: 15 });
  });
});
