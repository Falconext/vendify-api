import { buildUblXml } from '../common/utils/ubl-xml';
import {
  cuerpoComunicacionBaja,
  cuerpoResumenAnulacion,
  dentroDePlazoBaja,
  identificadorBaja,
  motivoBaja,
  tipoDeBaja,
  ultimoDiaBaja,
} from './baja-sunat';

const emisor = { ruc: '20601234561', razonSocial: 'PUNTO & CIA S.A.C.' };

describe('baja en SUNAT', () => {
  it('plazo: hasta 7 días calendario después de la emisión (hora de Lima)', () => {
    // 03-12 22:00 Lima = 04-12 03:00 UTC: el día que cuenta es el 03.
    const emision = new Date('2026-12-04T03:00:00Z');
    expect(ultimoDiaBaja(emision)).toBe('2026-12-10');
    expect(dentroDePlazoBaja(emision, new Date('2026-12-11T04:59:00Z'))).toBe(true); // 10-12 23:59 Lima
    expect(dentroDePlazoBaja(emision, new Date('2026-12-11T05:00:00Z'))).toBe(false); // 11-12 00:00 Lima
  });

  it('factura → RA, boleta → RC, lo demás no', () => {
    expect(tipoDeBaja('01')).toBe('RA');
    expect(tipoDeBaja('03')).toBe('RC');
    expect(tipoDeBaja('07')).toBeNull();
    expect(tipoDeBaja('NV')).toBeNull();
  });

  it('identificador y motivo', () => {
    expect(identificadorBaja('RA', '2026-12-03', 2)).toBe('RA-20261203-2');
    expect(motivoBaja('  error   en\n el precio ')).toBe('error en el precio');
    expect(motivoBaja('x'.repeat(150))).toHaveLength(100);
  });

  it('comunicación de baja de una factura', () => {
    const xml = buildUblXml(
      'VoidedDocuments',
      cuerpoComunicacionBaja({
        emisor,
        id: 'RA-20261203-1',
        fechaReferencia: '2026-12-01',
        fechaGeneracion: '2026-12-03',
        linea: { tipoDoc: '01', serie: 'F001', correlativo: 25, motivo: 'ERROR EN RUC' },
      }),
    );
    expect(xml).toContain('<VoidedDocuments xmlns="urn:sunat:names:specification:ubl:peru:schema:xsd:VoidedDocuments-1"');
    expect(xml).toContain('<ext:UBLExtensions>');
    expect(xml).toContain('<cbc:ReferenceDate>2026-12-01</cbc:ReferenceDate><cbc:IssueDate>2026-12-03</cbc:IssueDate>');
    expect(xml).toContain('<cbc:RegistrationName>PUNTO &amp; CIA S.A.C.</cbc:RegistrationName>');
    expect(xml).toContain(
      '<sac:VoidedDocumentsLine><cbc:LineID>1</cbc:LineID><cbc:DocumentTypeCode>01</cbc:DocumentTypeCode><sac:DocumentSerialID>F001</sac:DocumentSerialID><sac:DocumentNumberID>25</sac:DocumentNumberID><sac:VoidReasonDescription>ERROR EN RUC</sac:VoidReasonDescription></sac:VoidedDocumentsLine>',
    );
  });

  it('resumen diario: boleta con estado 3 (anulado) y sus montos', () => {
    const linea = {
      tipoDoc: '03',
      serie: 'B001',
      correlativo: 7,
      moneda: 'PEN',
      total: 118,
      gravadas: 100,
      exoneradas: 0,
      inafectas: 5.5,
      exportacion: 0,
      igv: 18,
    };
    const xml = buildUblXml(
      'SummaryDocuments',
      cuerpoResumenAnulacion({ emisor, id: 'RC-20261203-1', fechaReferencia: '2026-12-02', fechaGeneracion: '2026-12-03', linea: { ...linea, clienteTipoDoc: '1', clienteNroDoc: '45678912' } }),
    );
    expect(xml).toContain('<cbc:CustomizationID>1.1</cbc:CustomizationID><cbc:ID>RC-20261203-1</cbc:ID>');
    expect(xml).toContain('<cbc:ID>B001-7</cbc:ID>');
    expect(xml).toContain('<cbc:CustomerAssignedAccountID>45678912</cbc:CustomerAssignedAccountID><cbc:AdditionalAccountID>1</cbc:AdditionalAccountID>');
    expect(xml).toContain('<cac:Status><cbc:ConditionCode>3</cbc:ConditionCode></cac:Status>');
    expect(xml).toContain('<sac:TotalAmount currencyID="PEN">118.00</sac:TotalAmount>');
    expect(xml).toContain('<cbc:PaidAmount currencyID="PEN">100.00</cbc:PaidAmount><cbc:InstructionID>01</cbc:InstructionID>');
    expect(xml).toContain('<cbc:PaidAmount currencyID="PEN">5.50</cbc:PaidAmount><cbc:InstructionID>03</cbc:InstructionID>');
    expect(xml).not.toContain('<cbc:InstructionID>02</cbc:InstructionID>');
    expect(xml).toContain('<cbc:TaxAmount currencyID="PEN">18.00</cbc:TaxAmount>');
    // SUNAT 2992: la tasa del tributo va en la línea.
    expect(xml).toContain('<cac:TaxCategory><cbc:Percent>18.00</cbc:Percent><cac:TaxScheme><cbc:ID>1000</cbc:ID>');

    // Cliente varios sin documento: "-" con tipo 0.
    const varios = buildUblXml(
      'SummaryDocuments',
      cuerpoResumenAnulacion({ emisor, id: 'RC-20261203-2', fechaReferencia: '2026-12-02', fechaGeneracion: '2026-12-03', linea: { ...linea, clienteNroDoc: '' } }),
    );
    expect(varios).toContain('<cbc:CustomerAssignedAccountID>-</cbc:CustomerAssignedAccountID><cbc:AdditionalAccountID>0</cbc:AdditionalAccountID>');
  });
});
