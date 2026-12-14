/**
 * GRUPO PROGREMAX, T003-00000015 (10-12): SUNAT rechazó la guía con el error
 * 2567 porque la placa iba "F1P 946". La placa se limpia al guardar y al armar
 * el XML, y si ni limpia tiene 6 a 8 letras y números no se envía.
 */
import {
  errorPlacaGuia,
  MENSAJE_PLACA_INVALIDA,
  normalizarPlaca,
  PLACA_VALIDA,
} from './placa-guia';
import { SunatGuiaService } from './sunat-guia.service';
import { buildUblXml } from '../common/utils/ubl-xml';

describe('normalizarPlaca', () => {
  it.each([
    ['F1P 946', 'F1P946'],
    ['F1P-946', 'F1P946'],
    ['f1p946', 'F1P946'],
    ['abc-123', 'ABC123'],
    ['  a.b c-1_2/3 ', 'ABC123'],
    ['V8C859', 'V8C859'],
  ])('%p → %p', (entrada, salida) => {
    expect(normalizarPlaca(entrada)).toBe(salida);
  });

  it('vacío o ausente queda vacío', () => {
    expect(normalizarPlaca('')).toBe('');
    expect(normalizarPlaca(null)).toBe('');
    expect(normalizarPlaca(undefined)).toBe('');
    expect(normalizarPlaca(' - ')).toBe('');
  });

  it('formato SUNAT: 6 a 8 letras y números', () => {
    expect(PLACA_VALIDA.test('F1P946')).toBe(true);
    expect(PLACA_VALIDA.test('ABC1234')).toBe(true);
    expect(PLACA_VALIDA.test('AB12345C')).toBe(true);
    expect(PLACA_VALIDA.test('AB1')).toBe(false);
    expect(PLACA_VALIDA.test('ABCDE12345')).toBe(false);
    expect(PLACA_VALIDA.test('F1P 946')).toBe(false);
  });
});

describe('errorPlacaGuia', () => {
  const privado = { tipoGuia: 'REMITENTE', modoTransporte: '02' };

  it('placa con espacio o guion pasa (se limpia)', () => {
    expect(errorPlacaGuia({ ...privado, vehiculoPlaca: 'F1P 946' })).toBeNull();
    expect(errorPlacaGuia({ ...privado, vehiculoPlaca: 'F1P-946' })).toBeNull();
  });

  it('placa corta da el mensaje claro', () => {
    expect(errorPlacaGuia({ ...privado, vehiculoPlaca: 'AB 1' })).toBe(MENSAJE_PLACA_INVALIDA);
    expect(MENSAJE_PLACA_INVALIDA).toBe(
      'La placa debe tener de 6 a 8 letras y números, sin espacios ni guiones (ej. F1P946)',
    );
  });

  it('también revisa las placas secundarias', () => {
    expect(
      errorPlacaGuia({ ...privado, vehiculoPlaca: 'F1P946', vehiculosSecundarios: [{ placa: 'X 1' }] }),
    ).toBe(MENSAJE_PLACA_INVALIDA);
    expect(
      errorPlacaGuia({ ...privado, vehiculoPlaca: 'F1P946', vehiculosSecundarios: [{ placa: 'c3d-111' }] }),
    ).toBeNull();
  });

  it('sin placa no opina (la exigen las otras reglas cuando hace falta)', () => {
    expect(errorPlacaGuia({ ...privado, vehiculoPlaca: '' })).toBeNull();
    expect(errorPlacaGuia({ ...privado, vehiculoPlaca: null })).toBeNull();
  });

  it('si la placa no va al XML (público sin datos del transportista, M1/L) no bloquea', () => {
    expect(errorPlacaGuia({ tipoGuia: 'REMITENTE', modoTransporte: '01', vehiculoPlaca: 'AB 1' })).toBeNull();
    expect(errorPlacaGuia({ ...privado, vehiculoM1oL: true, vehiculoPlaca: 'AB 1' })).toBeNull();
    expect(
      errorPlacaGuia({ tipoGuia: 'REMITENTE', modoTransporte: '01', datosTransportista: true, vehiculoPlaca: 'AB 1' }),
    ).toBe(MENSAJE_PLACA_INVALIDA);
  });

  it('la GRE-T siempre la revisa', () => {
    expect(errorPlacaGuia({ tipoGuia: 'TRANSPORTISTA', modoTransporte: '01', vehiculoPlaca: 'AB 1' })).toBe(
      MENSAJE_PLACA_INVALIDA,
    );
  });
});

describe('XML de la guía con placa "F1P 946" (caso PROGREMAX)', () => {
  const service = new SunatGuiaService({} as any);
  const guia = (extra: Record<string, any> = {}) => ({
    tipoGuia: 'REMITENTE',
    serie: 'T003',
    correlativo: 15,
    fechaEmision: '2026-12-10',
    horaEmision: '10:30:00',
    remitenteRuc: '20602479693',
    remitenteRazonSocial: 'COMERCIAL QA S.A.C.',
    destinatarioTipoDoc: '6',
    destinatarioNumDoc: '20170040938',
    destinatarioRazonSocial: 'CONSTRUCTORA QA S.A.C.',
    tipoTraslado: '01',
    modoTransporte: '02',
    pesoTotal: 100,
    unidadPeso: 'KGM',
    partidaUbigeo: '150125',
    partidaDireccion: 'AV. PARTIDA 1',
    llegadaUbigeo: '150101',
    llegadaDireccion: 'AV. LLEGADA 2',
    fechaInicioTraslado: '2026-12-10',
    conductorTipoDoc: '1',
    conductorNumDoc: '40538989',
    conductorNombre: 'ALEJANDRO',
    conductorApellidos: 'TAMAYO CUSSI',
    conductorLicencia: 'H40538989',
    vehiculoPlaca: 'F1P 946',
    detalles: [{ codigoProducto: 'P1', descripcion: 'PRODUCTO', cantidad: 1, unidadMedida: 'NIU' }],
    ...extra,
  });
  const xmlDe = (g: any, tipoDoc = '09') =>
    buildUblXml('DespatchAdvice', (service as any).buildSunatDocument(g, tipoDoc));

  it('GRE-R: TransportEquipment/ID sale F1P946', () => {
    const xml = xmlDe(guia());
    expect(xml).toContain('<cac:TransportEquipment><cbc:ID>F1P946</cbc:ID>');
    expect(xml).not.toContain('F1P 946');
  });

  it('GRE-R: las secundarias (AttachedTransportEquipment) también salen limpias', () => {
    const xml = xmlDe(guia({ vehiculosSecundarios: [{ placa: 'a2b-985', tuce: '0042000686' }] }));
    expect(xml).toMatch(/<cac:AttachedTransportEquipment><cbc:ID>A2B985<\/cbc:ID>/);
  });

  it('GRE-T: la placa también sale limpia', () => {
    const xml = xmlDe(
      guia({
        tipoGuia: 'TRANSPORTISTA',
        vehiculoPlaca: 'f1p-946',
        vehiculoAutorizacion: '15M21028405E',
        transportistaRuc: '20602479693',
        transportistaRazonSocial: 'COMERCIAL QA S.A.C.',
      }),
      '31',
    );
    expect(xml).toMatch(/<cac:TransportEquipment><cbc:ID>F1P946<\/cbc:ID>/);
  });

  it('placa inválida corta antes de pedir token a QPSE (no se envía nada)', async () => {
    const qpse = { obtenerTokenAcceso: jest.fn(), firmarXML: jest.fn(), enviarXML: jest.fn() };
    const conQpse = new SunatGuiaService(qpse as any);
    await expect(conQpse.enviarGuia(guia({ vehiculoPlaca: 'AB 1' }), 'u', 'p', true)).rejects.toThrow(
      MENSAJE_PLACA_INVALIDA,
    );
    expect(qpse.obtenerTokenAcceso).not.toHaveBeenCalled();
    expect(qpse.firmarXML).not.toHaveBeenCalled();
    expect(qpse.enviarXML).not.toHaveBeenCalled();
  });
});
