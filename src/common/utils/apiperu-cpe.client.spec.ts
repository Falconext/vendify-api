import { ApiperuCpeError, APIPERU_CPE_URL, consultarCpeApiperu, estadoDeApiperu } from './apiperu-cpe.client';

const entrada = {
  token: 'tk',
  rucEmisor: '20610516158',
  codComprobante: '03',
  serie: 'B0A1',
  numero: 7,
  fechaEmision: '2026-11-22',
  total: 445,
};

const http = (status: number, data: unknown) => ({ post: jest.fn().mockResolvedValue({ status, data }) });

describe('Consulta de validez por apiperu (docs.apiperu.dev/referencia/cpe)', () => {
  it('manda el cuerpo y las cabeceras de la documentación', async () => {
    const h = http(200, { success: true, data: { comprobante_estado_codigo: '1', comprobante_estado_descripcion: 'ACEPTADO' } });
    await consultarCpeApiperu(entrada, h as any);
    expect(h.post).toHaveBeenCalledWith(
      APIPERU_CPE_URL,
      {
        ruc_emisor: '20610516158',
        codigo_tipo_documento: '03',
        serie_documento: 'B0A1',
        numero_documento: '7',
        fecha_de_emision: '2026-11-22',
        total: 445,
      },
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer tk' }) }),
    );
  });

  it('aceptado, con el estado y la condición del emisor', async () => {
    const r = await consultarCpeApiperu(
      entrada,
      http(200, {
        success: true,
        code: 'found',
        data: {
          comprobante_estado_codigo: '1',
          comprobante_estado_descripcion: 'ACEPTADO',
          empresa_estado_descripcion: 'ACTIVO',
          empresa_condicion_descripcion: 'HABIDO',
          observaciones: [],
        },
      }) as any,
    );
    expect(r).toMatchObject({ estado: 'ACEPTADO', estadoCp: '1', estadoRuc: 'ACTIVO', condDomiRuc: 'HABIDO', observaciones: [] });
  });

  it('estados de SUNAT por código o por descripción', () => {
    expect(estadoDeApiperu('0', '')).toBe('NO_EXISTE');
    expect(estadoDeApiperu('2', '')).toBe('ANULADO');
    expect(estadoDeApiperu(null, 'NO EXISTE')).toBe('NO_EXISTE');
    expect(estadoDeApiperu(null, 'COMUNICADO EN UNA BAJA')).toBe('ANULADO');
    expect(estadoDeApiperu('4', 'NO AUTORIZADO')).toBe('DESCONOCIDO');
  });

  it('SUNAT caída (503): error reintentable con el mensaje de apiperu', async () => {
    const p = consultarCpeApiperu(
      entrada,
      http(503, { success: false, code: 'upstream_unavailable', retryable: true, message: 'El servicio de consulta no está disponible en este momento.' }) as any,
    );
    await expect(p).rejects.toMatchObject({ reintentable: true, message: expect.stringContaining('no está disponible') });
  });

  it('token inválido: error claro, no reintentable', async () => {
    await expect(consultarCpeApiperu(entrada, http(401, { message: 'Unauthenticated.' }) as any)).rejects.toEqual(
      new ApiperuCpeError('El token de apiperu no es válido o no tiene consultas disponibles.', false),
    );
  });
});
