/**
 * "Verificar en SUNAT" sin credenciales propias (23-11): con las de SOL se usa
 * la API de SUNAT; sin ellas, o si SUNAT falla, la misma consulta por apiperu.
 */
const verificarSunat = jest.fn();
const consultarApiperu = jest.fn();
jest.mock('../common/utils/sunat-validez.client', () => ({
  SunatValidezClient: jest.fn().mockImplementation(() => ({ verificar: verificarSunat })),
}));
jest.mock('../common/utils/apiperu-cpe.client', () => ({
  consultarCpeApiperu: (...a: unknown[]) => consultarApiperu(...a),
}));

import { ComprobanteService } from './comprobante.service';

const aceptado = { estado: 'ACEPTADO', estadoCp: '1', estadoRuc: 'ACTIVO', condDomiRuc: 'HABIDO', observaciones: [], raw: {} };

function servicio(credenciales: boolean) {
  const comp = {
    id: 38637,
    tipoDoc: '03',
    serie: 'B0A1',
    correlativo: 7,
    fechaEmision: new Date('2026-11-22T16:08:17.000Z'),
    mtoImpVenta: 445,
    estadoEnvioSunat: 'PENDIENTE_CONCILIACION',
    empresa: {
      ruc: '20610516158',
      sunatClientId: credenciales ? 'cid' : null,
      sunatClientSecret: credenciales ? 'sec' : null,
    },
  };
  const s = Object.create(ComprobanteService.prototype);
  s.prisma = { comprobante: { findFirst: jest.fn().mockResolvedValue(comp) } };
  return s as ComprobanteService;
}

const ORIGINAL = process.env.RENIEC_TOKEN;
beforeEach(() => {
  verificarSunat.mockReset();
  consultarApiperu.mockReset();
  process.env.RENIEC_TOKEN = 'tk-apiperu';
});
afterAll(() => {
  process.env.RENIEC_TOKEN = ORIGINAL;
});

describe('Consulta de validez: SUNAT o apiperu', () => {
  it('sin credenciales SUNAT: consulta por apiperu con la fecha en AAAA-MM-DD', async () => {
    consultarApiperu.mockResolvedValue(aceptado);
    const r = await servicio(false).consultarValidezSunat(38637, 112);
    expect(r.result?.estado).toBe('ACEPTADO');
    expect(verificarSunat).not.toHaveBeenCalled();
    expect(consultarApiperu).toHaveBeenCalledWith(
      expect.objectContaining({ token: 'tk-apiperu', rucEmisor: '20610516158', codComprobante: '03', serie: 'B0A1', numero: 7, fechaEmision: '2026-11-22', total: 445 }),
    );
  });

  it('con credenciales: SUNAT directo, sin gastar consultas de apiperu', async () => {
    verificarSunat.mockResolvedValue(aceptado);
    const r = await servicio(true).consultarValidezSunat(38637, 112);
    expect(r.result?.estado).toBe('ACEPTADO');
    expect(consultarApiperu).not.toHaveBeenCalled();
    expect(verificarSunat).toHaveBeenCalledWith(expect.objectContaining({ fechaEmision: '22/11/2026', monto: '445.00' }));
  });

  it('SUNAT en mantenimiento: respaldo por apiperu', async () => {
    verificarSunat.mockRejectedValue(new Error('SUNAT respondió 204'));
    consultarApiperu.mockResolvedValue(aceptado);
    const r = await servicio(true).consultarValidezSunat(38637, 112);
    expect(r.result?.estado).toBe('ACEPTADO');
  });

  it('las dos fallan: motivo con ambos errores', async () => {
    verificarSunat.mockRejectedValue(new Error('SUNAT respondió 204'));
    consultarApiperu.mockRejectedValue(new Error('El servicio de consulta no está disponible'));
    const r = await servicio(true).consultarValidezSunat(38637, 112);
    expect(r.result).toBeNull();
    expect(r.motivo).toMatch(/no está disponible.*con tus credenciales: SUNAT respondió 204/);
  });

  it('sin credenciales ni token de apiperu: pide las credenciales como antes', async () => {
    delete process.env.RENIEC_TOKEN;
    const r = await servicio(false).consultarValidezSunat(38637, 112);
    expect(r.motivo).toMatch(/Faltan las credenciales de API SUNAT/);
    expect(consultarApiperu).not.toHaveBeenCalled();
  });
});
