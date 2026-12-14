/**
 * Casos de la guía de remitente por motivo y modalidad: lo que falta antes de
 * emitir y el XML que sale con los indicadores que antes no llegaban a SUNAT.
 */
import { faltantesGuiaSunat, mensajeFaltantesGuia } from './reglas-sunat-guia';
import { SunatGuiaService } from './sunat-guia.service';
import { buildUblXml } from '../common/utils/ubl-xml';

const service = new SunatGuiaService({} as any);
const xmlDe = (guia: any) =>
  buildUblXml('DespatchAdvice', (service as any).buildSunatDocument(guia, '09'));

const base = (extra: Record<string, any> = {}) => ({
  tipoGuia: 'REMITENTE',
  serie: 'T001',
  correlativo: 1,
  fechaEmision: '2026-11-11',
  horaEmision: '10:00:00',
  remitenteRuc: '20607846147',
  remitenteRazonSocial: 'WAWABB EIRL',
  remitenteDireccion: 'JR LOS ALPES 3',
  destinatarioTipoDoc: '6',
  destinatarioNumDoc: '20100070970',
  destinatarioRazonSocial: 'CLIENTE SAC',
  tipoTraslado: '01',
  modoTransporte: '01',
  transportistaRuc: '20100039207',
  transportistaRazonSocial: 'RANSA COMERCIAL S.A.C',
  pesoTotal: 10,
  unidadPeso: 'KGM',
  partidaUbigeo: '150114',
  partidaDireccion: 'JR LOS ALPES 3',
  partidaCodigoEstablecimiento: '0000',
  llegadaUbigeo: '150116',
  llegadaDireccion: 'AV AREQUIPA 1234',
  fechaInicioTraslado: '2026-11-11',
  detalles: [{ descripcion: 'POLO', cantidad: 5, unidadMedida: 'NIU' }],
  ...extra,
});

const conductor = {
  conductorTipoDoc: '1',
  conductorNumDoc: '25678555',
  conductorNombre: 'DIEGO',
  conductorApellidos: 'VELASQUEZ',
  conductorLicencia: 'Q25678555',
  vehiculoPlaca: 'CFG252',
};

describe('faltantesGuiaSunat', () => {
  it('una venta por transporte público completa no tiene faltantes', () => {
    expect(faltantesGuiaSunat(base())).toEqual([]);
    expect(mensajeFaltantesGuia(base())).toBeNull();
  });

  it('público: pide RUC y razón social del transportista', () => {
    const f = faltantesGuiaSunat(base({ transportistaRuc: '2010', transportistaRazonSocial: '' }));
    expect(f).toEqual(
      expect.arrayContaining([
        'el RUC del transportista (11 dígitos)',
        'la razón social del transportista',
      ]),
    );
  });

  it('público con "Datos del transportista" pide vehículo y conductor', () => {
    const f = faltantesGuiaSunat(base({ datosTransportista: true }));
    expect(f.join()).toMatch(/placa, DNI del conductor, nombres del conductor, apellidos del conductor, licencia del conductor/);
    expect(faltantesGuiaSunat(base({ datosTransportista: true, ...conductor }))).toEqual([]);
  });

  it('"Datos del transportista" en transporte privado se pide quitar', () => {
    const f = faltantesGuiaSunat(base({ modoTransporte: '02', datosTransportista: true, ...conductor }));
    expect(f.join()).toMatch(/solo aplica a transporte público/);
  });

  it('venta con entrega a terceros (03) y Otros (13) no exigen más datos: SUNAT los aceptó así', () => {
    expect(faltantesGuiaSunat(base({ tipoTraslado: '03' }))).toEqual([]);
    expect(faltantesGuiaSunat(base({ tipoTraslado: '13' }))).toEqual([]);
  });

  it('recojo de bienes transformados (07) exige que el destinatario sea la propia empresa', () => {
    expect(faltantesGuiaSunat(base({ tipoTraslado: '07' })).join()).toMatch(/tu propia empresa/);
    expect(
      faltantesGuiaSunat(base({ tipoTraslado: '07', destinatarioNumDoc: '20607846147' })),
    ).toEqual([]);
  });

  it('importación, exportación y mercancía extranjera exigen la DAM o la DS', () => {
    expect(faltantesGuiaSunat(base({ tipoTraslado: '09' })).join()).toMatch(/DAM/);
    expect(faltantesGuiaSunat(base({ tipoTraslado: '19' })).join()).toMatch(/DAM/);
    expect(
      faltantesGuiaSunat(
        base({ tipoTraslado: '09', documentosRelacionados: [{ tipo: '50', numero: '118-2026-40-000123' }] }),
      ),
    ).toEqual([]);
  });

  it('traslado total (DAM o DS) fuera de aduana se pide quitar', () => {
    expect(faltantesGuiaSunat(base({ trasladoTotal: true })).join()).toMatch(/solo aplica con DAM o DS/);
  });

  it('valida documento del destinatario, ruta, códigos, peso y bienes', () => {
    const f = faltantesGuiaSunat(
      base({
        destinatarioNumDoc: '123',
        partidaUbigeo: '',
        llegadaCodigoEstablecimiento: '000',
        pesoTotal: 0,
        detalles: [{ descripcion: 'X', cantidad: 0 }],
      }),
    );
    expect(f).toEqual([
      'un RUC del destinatario de 11 dígitos',
      'el ubigeo del punto de partida',
      'un código de establecimiento de llegada de 4 dígitos (0000 es el domicilio fiscal)',
      'el peso bruto total',
      'descripción y cantidad mayor a 0 en todos los bienes',
    ]);
  });

  it('la GRE de transportista no pasa por estas reglas', () => {
    expect(faltantesGuiaSunat({ tipoGuia: 'TRANSPORTISTA' })).toEqual([]);
  });
});

describe('XML de la GRE remitente · indicadores', () => {
  it('público con "Datos del transportista" manda indicador, placa y conductor', () => {
    const xml = xmlDe(base({ datosTransportista: true, ...conductor }));
    expect(xml).toContain('SUNAT_Envio_IndicadorVehiculoConductoresTransp');
    expect(xml).toMatch(/<cac:CarrierParty>.*20100039207/);
    expect(xml).toMatch(/<cac:DriverPerson><cbc:ID schemeID="1">25678555</);
    expect(xml).toMatch(/<cac:TransportEquipment><cbc:ID>CFG252</);
  });

  it('público sin el indicador no manda vehículo ni conductor', () => {
    const xml = xmlDe(base(conductor));
    expect(xml).not.toContain('IndicadorVehiculoConductoresTransp');
    expect(xml).not.toContain('<cac:DriverPerson>');
    expect(xml).not.toContain('<cac:TransportEquipment>');
  });

  it('traslado total manda su indicador', () => {
    const xml = xmlDe(base({ tipoTraslado: '09', trasladoTotal: true }));
    expect(xml).toContain('SUNAT_Envio_IndicadorTrasladoTotalDAMoDS');
  });

  it('retorno con envases vacíos usa el nombre del catálogo de SUNAT', () => {
    const xml = xmlDe(base({ retornoEnvasesVacios: true }));
    expect(xml).toContain('SUNAT_Envio_IndicadorRetornoVehiculoEnvaseVacio');
    expect(xml).not.toContain('IndicadorRetornoEnvasesVacios');
  });

  it('recojo de bienes transformados (07) no manda código en la partida (3411)', () => {
    const xml = xmlDe(base({ tipoTraslado: '07', destinatarioNumDoc: '20607846147' }));
    expect(xml).toMatch(/<cac:DespatchAddress><cbc:ID>150114<\/cbc:ID><cac:AddressLine>/);
  });

  it('privado sigue mandando vehículo y conductor', () => {
    const xml = xmlDe(base({ modoTransporte: '02', transportistaRuc: '', ...conductor }));
    expect(xml).toMatch(/<cac:DriverPerson>/);
    expect(xml).toMatch(/<cac:TransportEquipment><cbc:ID>CFG252</);
    expect(xml).not.toContain('<cac:CarrierParty>');
  });
});
