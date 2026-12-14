/**
 * Baja de boletas y facturas en SUNAT sin nota de crédito.
 *
 * Pedido de la contadora de PUNTO FERRETERO (03-12-2026). Norma: RS 097-2012
 * art. 14 y RS 117-2017 art. 17 (texto de la RS 114-2019):
 * - Solo comprobantes NO otorgados (no entregados al cliente: ni impresos ni
 *   enviados por correo, WhatsApp o enlace). Si ya se entregó, va nota de crédito.
 * - Plazo: 7 días calendario. Hoy se cuentan desde el día siguiente a la CDR
 *   aceptada; desde el 1-1-2027 (RS 000048-2026, postergada por la 000143-2026)
 *   desde el día siguiente a la emisión. Se usa la emisión: nunca se pasa del
 *   plazo con ninguna de las dos reglas.
 * - Factura (01): comunicación de baja (RA, VoidedDocuments).
 * - Boleta (03): resumen diario del día de emisión con estado 3 "anulado"
 *   (RC, SummaryDocuments).
 * - Lo rechazado o nunca enviado no se da de baja: no es comprobante.
 */

export const PLAZO_BAJA_DIAS = 7;
export type TipoBaja = 'RA' | 'RC';

/** Día de Lima (YYYY-MM-DD) de un instante. */
export function diaLima(fecha: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(fecha);
}

const sumarDias = (dia: string, n: number) => {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Último día (Lima) en que se puede dar de baja: emisión + 7. */
export const ultimoDiaBaja = (fechaEmision: Date) => sumarDias(diaLima(fechaEmision), PLAZO_BAJA_DIAS);

export const dentroDePlazoBaja = (fechaEmision: Date, ahora: Date = new Date()) =>
  diaLima(ahora) <= ultimoDiaBaja(fechaEmision);

export function tipoDeBaja(tipoDoc: string): TipoBaja | null {
  if (tipoDoc === '01') return 'RA';
  if (tipoDoc === '03') return 'RC';
  return null;
}

/** Motivo limpio para SUNAT (VoidReasonDescription, máx. 100). */
export const motivoBaja = (texto: unknown) =>
  String(texto ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);

/** RA-20261203-1 y RUC-RA-20261203-1 (nombre del archivo para SUNAT/QPSE). */
export function identificadorBaja(tipo: TipoBaja, fechaGeneracion: string, correlativo: number) {
  return `${tipo}-${fechaGeneracion.replace(/-/g, '')}-${correlativo}`;
}

interface Emisor {
  ruc: string;
  razonSocial: string;
}

const firma = (e: Emisor) => ({
  'cbc:ID': { _text: `SIG-${e.ruc}` },
  'cac:SignatoryParty': {
    'cac:PartyIdentification': { 'cbc:ID': { _text: e.ruc } },
    'cac:PartyName': { 'cbc:Name': { _text: e.razonSocial } },
  },
  'cac:DigitalSignatureAttachment': {
    'cac:ExternalReference': { 'cbc:URI': { _text: '#signatureQPSE' } },
  },
});

const emisor = (e: Emisor) => ({
  'cbc:CustomerAssignedAccountID': { _text: e.ruc },
  'cbc:AdditionalAccountID': { _text: '6' },
  'cac:Party': { 'cac:PartyLegalEntity': { 'cbc:RegistrationName': { _text: e.razonSocial } } },
});

/** Cuerpo de la comunicación de baja (RA) de una factura. */
export function cuerpoComunicacionBaja(input: {
  emisor: Emisor;
  id: string;
  fechaReferencia: string;
  fechaGeneracion: string;
  linea: { tipoDoc: string; serie: string; correlativo: number; motivo: string };
}) {
  const { linea } = input;
  return {
    'cbc:UBLVersionID': { _text: '2.0' },
    'cbc:CustomizationID': { _text: '1.0' },
    'cbc:ID': { _text: input.id },
    'cbc:ReferenceDate': { _text: input.fechaReferencia },
    'cbc:IssueDate': { _text: input.fechaGeneracion },
    'cac:Signature': firma(input.emisor),
    'cac:AccountingSupplierParty': emisor(input.emisor),
    'sac:VoidedDocumentsLine': {
      'cbc:LineID': { _text: '1' },
      'cbc:DocumentTypeCode': { _text: linea.tipoDoc },
      'sac:DocumentSerialID': { _text: linea.serie },
      'sac:DocumentNumberID': { _text: String(linea.correlativo) },
      'sac:VoidReasonDescription': { _text: linea.motivo },
    },
  };
}

const dos = (n: unknown) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);

/** Cuerpo del resumen diario (RC) que informa una boleta como anulada (estado 3). */
export function cuerpoResumenAnulacion(input: {
  emisor: Emisor;
  id: string;
  fechaReferencia: string;
  fechaGeneracion: string;
  linea: {
    tipoDoc: string;
    serie: string;
    correlativo: number;
    clienteTipoDoc?: string | null;
    clienteNroDoc?: string | null;
    moneda: string;
    total: number;
    gravadas: number;
    exoneradas: number;
    inafectas: number;
    exportacion: number;
    igv: number;
  };
}) {
  const l = input.linea;
  const moneda = { currencyID: l.moneda || 'PEN' };
  const nroDoc = String(l.clienteNroDoc ?? '').trim();
  // Tasa del IGV (SUNAT 2992 la exige en cada línea): 18 %, o 10 % para quien
  // factura con la tasa reducida. Sin operaciones gravadas, la general.
  const tasa = Number(l.gravadas) > 0 && Math.abs(Number(l.igv) / Number(l.gravadas) - 0.1) < 0.005 ? 10 : 18;
  const pagos = [
    ['01', l.gravadas],
    ['02', l.exoneradas],
    ['03', l.inafectas],
    ['04', l.exportacion],
  ]
    .filter(([codigo, monto]) => codigo === '01' || Number(monto) > 0)
    .map(([codigo, monto]) => ({
      'cbc:PaidAmount': { _attributes: moneda, _text: dos(monto) },
      'cbc:InstructionID': { _text: codigo },
    }));
  return {
    'cbc:UBLVersionID': { _text: '2.0' },
    'cbc:CustomizationID': { _text: '1.1' },
    'cbc:ID': { _text: input.id },
    'cbc:ReferenceDate': { _text: input.fechaReferencia },
    'cbc:IssueDate': { _text: input.fechaGeneracion },
    'cac:Signature': firma(input.emisor),
    'cac:AccountingSupplierParty': emisor(input.emisor),
    'sac:SummaryDocumentsLine': {
      'cbc:LineID': { _text: '1' },
      'cbc:DocumentTypeCode': { _text: l.tipoDoc },
      'cbc:ID': { _text: `${l.serie}-${l.correlativo}` },
      'cac:AccountingCustomerParty': {
        // Sin documento (cliente varios): "-" con tipo 0, como en la emisión.
        'cbc:CustomerAssignedAccountID': { _text: nroDoc || '-' },
        'cbc:AdditionalAccountID': { _text: nroDoc ? String(l.clienteTipoDoc || '1') : '0' },
      },
      'cac:Status': { 'cbc:ConditionCode': { _text: '3' } },
      'sac:TotalAmount': { _attributes: moneda, _text: dos(l.total) },
      'sac:BillingPayment': pagos,
      'cac:TaxTotal': {
        'cbc:TaxAmount': { _attributes: moneda, _text: dos(l.igv) },
        'cac:TaxSubtotal': {
          'cbc:TaxAmount': { _attributes: moneda, _text: dos(l.igv) },
          'cac:TaxCategory': {
            'cbc:Percent': { _text: dos(tasa) },
            'cac:TaxScheme': {
              'cbc:ID': { _text: '1000' },
              'cbc:Name': { _text: 'IGV' },
              'cbc:TaxTypeCode': { _text: 'VAT' },
            },
          },
        },
      },
    },
  };
}
