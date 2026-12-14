import { armarEnvioOlvaMathyu, nombresParaOlva, nroOrdenDesdeMathyu, sedeOrigenMathyu } from './armar-envio-mathyu';
import { TALLAS_OLVA } from './armar-envio';

const sedes: any[] = [
  { id: '43', name: 'LIMA', ubigeo: '150101', payments: ['pagoefectivo', 'destination'] },
  { id: '133', name: 'LURIN', ubigeo: '150119', payments: ['store', 'destination'] },
  { id: '238', name: 'TRUJILLO', ubigeo: '130101', payments: ['pagoefectivo', 'destination'] },
  { id: '116', name: 'TACNA', ubigeo: '230101', payments: ['pagoefectivo', 'destination'] },
  { id: '999', name: 'SOLO TIENDA', ubigeo: '080101', payments: ['store'] },
];

describe('sedeOrigenMathyu', () => {
  it('ubigeo exacto, luego provincia, luego departamento', () => {
    expect(sedeOrigenMathyu(sedes, '130101')?.id).toBe('238');
    expect(sedeOrigenMathyu(sedes, '150117')?.id).toBe('43'); // Los Olivos → Lima
    expect(sedeOrigenMathyu(sedes, '150509')?.id).toBe('43'); // Cañete → dpto Lima
  });
  it('sin sede con pago en destino en el departamento → null', () => {
    expect(sedeOrigenMathyu(sedes, '080101')).toBeNull(); // Cusco solo "store"
    expect(sedeOrigenMathyu(sedes, '')).toBeNull();
  });
});

describe('nombresParaOlva', () => {
  it('"APELLIDOS, NOMBRES"', () => {
    expect(nombresParaOlva('ORTEGA ROLDAN, DIEGO JESUS')).toEqual({ firstNames: 'DIEGO JESUS', lastName: 'ORTEGA ROLDAN' });
  });
  it('"NOMBRES APELLIDOS"', () => {
    expect(nombresParaOlva('MARIA PEREZ GOMEZ')).toEqual({ firstNames: 'MARIA', lastName: 'PEREZ GOMEZ' });
  });
});

describe('armarEnvioOlvaMathyu', () => {
  it('arma el cuerpo que acepta Mathyu (probado con la preventa 202600808103)', () => {
    const b = armarEnvioOlvaMathyu({
      sedeOrigenId: '43', ruc: '20616318773', razonSocial: 'KREZKA  PERU S.A.C.', celularRemitente: '', correoRemitente: 'a@b.pe',
      documentoDestinatario: '47065472', nombreDestinatario: 'ORTEGA ROLDAN, DIEGO JESUS', celularDestinatario: '+51 991065217',
      agenciaDestino: '344', talla: TALLAS_OLVA[1], contenido: 'Polo de algodón', valorDeclarado: 2000,
    });
    expect(b).toEqual({
      origin: '43', payment: 'destination',
      sender: { documentType: 'ruc', document: '20616318773', firstNames: 'KREZKA PERU S.A.C.', email: 'a@b.pe' },
      recipient: { documentType: 'dni', document: '47065472', firstNames: 'DIEGO JESUS', lastName: 'ORTEGA ROLDAN', phone: '991065217' },
      destination: { type: 'store', officeId: '344' },
      package: { weightKg: 1, lengthCm: 25, widthCm: 20, heightCm: 10, categoryId: 227, declaredValue: 1500 },
    });
  });
  it('destinatario con RUC va con razón social entera', () => {
    const b = armarEnvioOlvaMathyu({
      sedeOrigenId: '43', ruc: '20616318773', razonSocial: 'X', documentoDestinatario: '20123456789', nombreDestinatario: 'MI TIENDA SAC',
      celularDestinatario: '912345678', agenciaDestino: '1', talla: TALLAS_OLVA[0], contenido: 'celular', valorDeclarado: 10,
    });
    expect(b.recipient).toEqual({ documentType: 'ruc', document: '20123456789', firstNames: 'MI TIENDA SAC', phone: '912345678' });
    expect(b.package.categoryId).toBe(129);
  });
});

describe('nroOrdenDesdeMathyu', () => {
  it('número-año', () => {
    expect(nroOrdenDesdeMathyu({ orderNumber: '202600808103', tracking: { orderNumber: '3123662', orderCode: '26' }, cartId: 'c' })).toBe('3123662-26');
    expect(nroOrdenDesdeMathyu({ orderNumber: '1', tracking: null, cartId: 'c' })).toBeNull();
  });
});
