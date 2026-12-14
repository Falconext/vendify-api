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

  it('la GRE de transportista no pasa por las reglas del remitente', () => {
    expect(faltantesGuiaSunat({ tipoGuia: 'TRANSPORTISTA' })).toEqual([]);
  });

  it('GRE-T subcontratada pide la empresa que subcontrata', () => {
    const t = { tipoGuia: 'TRANSPORTISTA', remitenteRuc: '20607846147', transporteSubcontratado: true };
    expect(faltantesGuiaSunat(t)).toEqual([
      'el RUC de la empresa que subcontrata (11 dígitos)',
      'la razón social de la empresa que subcontrata',
    ]);
    expect(
      faltantesGuiaSunat({ ...t, subcontratadorNumDoc: '20100039207', subcontratadorRazonSocial: 'RANSA' }),
    ).toEqual([]);
  });

  it('GRE-T: flete del subcontratador sin subcontratación y traslado total sin DAM', () => {
    const f = faltantesGuiaSunat({ tipoGuia: 'TRANSPORTISTA', pagadorFlete: 'SUBCONTRATADOR', trasladoTotal: true });
    expect(f.join()).toMatch(/Transporte subcontratado/);
    expect(f.join()).toMatch(/el comprobante, la DAM o la DS/);
    // Con la factura relacionada ya puede ir como traslado total.
    expect(
      faltantesGuiaSunat({
        tipoGuia: 'TRANSPORTISTA',
        trasladoTotal: true,
        documentosRelacionados: [{ tipo: '01', numero: 'F001-1' }],
      }),
    ).toEqual([]);
  });

  it('GRE-T: traslado total usa el nombre de la GRE-T, no el DAMoDS del remitente', () => {
    const xml = buildUblXml(
      'DespatchAdvice',
      (service as any).buildSunatDocument(
        base({ tipoGuia: 'TRANSPORTISTA', modoTransporte: '02', trasladoTotal: true, ...conductor }),
        '31',
      ),
    );
    expect(xml).toContain('<cbc:SpecialInstructions>SUNAT_Envio_IndicadorTrasladoTotal</cbc:SpecialInstructions>');
    expect(xml).not.toContain('DAMoDS');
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

  it('GRE-T subcontratada: indicadores, subcontratador, pagador y destinatario', () => {
    const xml = buildUblXml(
      'DespatchAdvice',
      (service as any).buildSunatDocument(
        base({
          tipoGuia: 'TRANSPORTISTA',
          serie: 'V001',
          modoTransporte: '02',
          greTRemitenteNumDoc: '20505720050',
          greTRemitenteRazonSocial: 'MODA & LINEA S.A.C.',
          transportistaMTC: '15146530CNG',
          retornoVehiculoVacio: true,
          transbordoProgramado: true,
          transporteSubcontratado: true,
          subcontratadorNumDoc: '20100039207',
          subcontratadorRazonSocial: 'RANSA COMERCIAL S.A.C',
          pagadorFlete: 'SUBCONTRATADOR',
          ...conductor,
        }),
        '31',
      ),
    );
    expect(xml).toContain('SUNAT_Envio_IndicadorTransbordoProgramado');
    expect(xml).toContain('SUNAT_Envio_IndicadorRetornoVehiculoVacio');
    expect(xml).toContain('SUNAT_Envio_IndicadorTrasporteSubcontratado');
    expect(xml).toContain('SUNAT_Envio_IndicadorPagadorFlete_Subcontratador');
    expect(xml).toMatch(/<cac:DeliveryCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="6">20100070970</);
    // Solo cuando paga un tercero.
    expect(xml).not.toContain('<cac:OriginatorCustomerParty>');
    expect(xml).toMatch(/<cac:Consignment><cbc:ID>SUNAT_Envio<\/cbc:ID><cac:LogisticsOperatorParty><cac:PartyIdentification><cbc:ID schemeID="6">20100039207</);
    // Orden del esquema: indicadores y Consignment antes de ShipmentStage.
    expect(xml.indexOf('IndicadorTransbordo')).toBeLessThan(xml.indexOf('<cac:Consignment>'));
    expect(xml.indexOf('<cac:Consignment>')).toBeLessThan(xml.indexOf('<cac:ShipmentStage>'));
  });

  it('GRE-T sin subcontratar no manda subcontratador ni pagador', () => {
    const xml = buildUblXml(
      'DespatchAdvice',
      (service as any).buildSunatDocument(base({ tipoGuia: 'TRANSPORTISTA', modoTransporte: '02', ...conductor }), '31'),
    );
    expect(xml).not.toContain('Subcontratado');
    expect(xml).not.toContain('PagadorFlete');
    expect(xml).not.toContain('<cac:OriginatorCustomerParty>');
    expect(xml).not.toContain('<cac:Consignment>');
  });

  it('privado sigue mandando vehículo y conductor', () => {
    const xml = xmlDe(base({ modoTransporte: '02', transportistaRuc: '', ...conductor }));
    expect(xml).toMatch(/<cac:DriverPerson>/);
    expect(xml).toMatch(/<cac:TransportEquipment><cbc:ID>CFG252</);
    expect(xml).not.toContain('<cac:CarrierParty>');
  });
});
