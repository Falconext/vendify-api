import { consultarCarnetExtranjeria, JSONPE_CE_URL } from './jsonpe.client';

const http = (status: number, data: unknown) => ({ post: jest.fn().mockResolvedValue({ status, data }) });

describe('Carnet de extranjería por json.pe', () => {
  it('arma el nombre completo como el del DNI (apellidos y nombres)', async () => {
    const h = http(200, {
      success: true,
      message: 'exito',
      data: { numero: '006922826', nombres: 'ANDRES EDUARDO', apellido_paterno: 'ARRIECHE', apellido_materno: 'DUNO' },
    });
    const r = await consultarCarnetExtranjeria('006922826', 'tk', h as any);
    expect(r.nombre_completo).toBe('ARRIECHE DUNO ANDRES EDUARDO');
    expect(h.post).toHaveBeenCalledWith(
      JSONPE_CE_URL,
      { ce: '006922826' },
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer tk' }) }),
    );
  });

  it('sin apellido materno no deja espacios de más', async () => {
    const r = await consultarCarnetExtranjeria(
      '001',
      'tk',
      http(200, { success: true, data: { numero: '001', nombres: 'ANA', apellido_paterno: 'RUIZ', apellido_materno: '' } }) as any,
    );
    expect(r.nombre_completo).toBe('RUIZ ANA');
  });

  it('no encontrado: mensaje para escribirlo a mano', async () => {
    const p = consultarCarnetExtranjeria(
      '000000003',
      'tk',
      http(404, { success: false, message: 'No se encontro información con el numero de CE: 000000003', data: null }) as any,
    );
    await expect(p).rejects.toMatchObject({ noEncontrado: true, message: expect.stringContaining('a mano') });
  });

  it('token sin acceso: error claro', async () => {
    await expect(consultarCarnetExtranjeria('1', 'x', http(401, { success: false }) as any)).rejects.toMatchObject({
      noEncontrado: false,
      message: expect.stringContaining('token de json.pe'),
    });
  });
});
