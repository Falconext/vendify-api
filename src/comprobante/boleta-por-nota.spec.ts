import {
  afectacionDeLaLinea,
  boletaDeNota,
  clienteSinDocumento,
  descuentoParaLaBoleta,
  motivoNoEmitir,
  precioDeLinea,
  type EstadoConversion,
  type LineaDeNota,
  type NotaParaBoleta,
} from './boleta-por-nota';

const linea = (o: Partial<LineaDeNota> = {}): LineaDeNota => ({
  productoId: 5,
  descripcion: 'PERFUME 100ML',
  cantidad: 2,
  unidad: 'NIU',
  mtoPrecioUnitario: 37,
  mtoValorVenta: 62.71,
  igv: 11.29,
  tipAfeIgv: 10,
  ...o,
});

const nota = (o: Partial<NotaParaBoleta> = {}): NotaParaBoleta => ({
  id: 4231,
  tipoDoc: 'NV',
  serie: 'NV01',
  correlativo: 4231,
  estadoEnvioSunat: 'NO_APLICA',
  mtoImpVenta: 74,
  saldo: 0,
  formaPagoTipo: 'Contado',
  medioPago: 'YAPE',
  paymentDetails: '{"mode":"SIMPLE","method":"YAPE","amount":74}',
  tipoMoneda: 'PEN',
  clienteId: 9,
  cliente: { nombre: 'GUERRERO JIMENEZ, ESDRUVAL', nroDoc: '25708622', estado: 'ACTIVO' },
  detalles: [linea()],
  ...o,
});

const libre: EstadoConversion = { convertidoA: null, enParte: false, delivery: 0 };

describe('motivoNoEmitir', () => {
  it('una nota cobrada con cliente sale', () => {
    expect(motivoNoEmitir(nota(), libre)).toBeNull();
  });

  it('ya convertida, en parte o anulada no sale', () => {
    expect(motivoNoEmitir(nota(), { ...libre, convertidoA: 'B0A1-12' })).toBe('Ya está en B0A1-12');
    expect(motivoNoEmitir(nota(), { ...libre, convertidoA: 'F0A1-3', enParte: true })).toMatch(/Saldo a Boleta/);
    expect(motivoNoEmitir(nota({ estadoEnvioSunat: 'ANULADO' }), libre)).toBe('Está anulada');
  });

  it('una boleta o factura no es una nota', () => {
    expect(motivoNoEmitir(nota({ tipoDoc: '03' }), libre)).toBe('No es una nota de venta');
  });

  it('al contado con saldo pide cobrar primero; a crédito sí sale', () => {
    expect(motivoNoEmitir(nota({ saldo: 30 }), libre)).toBe('Falta cobrar S/ 30.00: cóbrala primero');
    expect(motivoNoEmitir(nota({ saldo: 30, formaPagoTipo: 'CREDITO' }), libre)).toBeNull();
  });

  it('sin DNI: hasta S/ 700 sale, más no', () => {
    const varios = { nombre: 'CLIENTES VARIOS', nroDoc: '00000000', estado: 'ACTIVO' };
    const l700 = linea({ cantidad: 1, mtoPrecioUnitario: 700, mtoValorVenta: 593.22, igv: 106.78 });
    expect(motivoNoEmitir(nota({ cliente: varios, mtoImpVenta: 700, detalles: [l700] }), libre)).toBeNull();
    const l701 = linea({ cantidad: 1, mtoPrecioUnitario: 701, mtoValorVenta: 594.07, igv: 106.93 });
    expect(motivoNoEmitir(nota({ cliente: varios, mtoImpVenta: 701, detalles: [l701] }), libre)).toMatch(/SUNAT exige/);
    // Con DNI real, no hay tope.
    expect(motivoNoEmitir(nota({ mtoImpVenta: 701, detalles: [l701] }), libre)).toBeNull();
  });

  it('el delivery del chat no cuenta para el tope de S/ 700', () => {
    const varios = { nombre: 'VARIOS', nroDoc: '0', estado: 'ACTIVO' };
    const l = linea({ cantidad: 1, mtoPrecioUnitario: 710, mtoValorVenta: 601.69, igv: 108.31 });
    expect(motivoNoEmitir(nota({ cliente: varios, mtoImpVenta: 710, detalles: [l] }), { ...libre, delivery: 15 })).toBeNull();
  });

  it('cliente desactivado, sin cliente o sin productos', () => {
    expect(motivoNoEmitir(nota({ cliente: { nombre: 'X', nroDoc: '12345678', estado: 'INACTIVO' } }), libre)).toMatch(/desactivado/);
    expect(motivoNoEmitir(nota({ clienteId: null, cliente: null }), libre)).toBe('No tiene cliente');
    expect(motivoNoEmitir(nota({ detalles: [] }), libre)).toBe('No tiene productos');
  });

  it('líneas gratuitas o que no suman el total: a mano', () => {
    expect(motivoNoEmitir(nota({ detalles: [linea(), linea({ tipAfeIgv: 13 })] }), libre)).toMatch(/gratuitos/);
    expect(motivoNoEmitir(nota({ mtoImpVenta: 80 }), libre)).toMatch(/no suman/);
  });

  it('un regalo a S/ 0 sin marcar como gratuito: se salta (HENKO NV01-4354)', () => {
    const regalo = linea({ descripcion: '2 BUFANDAS REGALO', cantidad: 1, mtoPrecioUnitario: 0, mtoValorVenta: 0, igv: 0 });
    expect(motivoNoEmitir(nota({ detalles: [linea(), regalo] }), libre)).toMatch(/S\/ 0/);
    // Nota que es solo regalo (total S/ 0).
    expect(motivoNoEmitir(nota({ mtoImpVenta: 0, detalles: [regalo] }), libre)).toMatch(/S\/ 0/);
  });

  it('el descuento global: ya repartido en las líneas o restado al final (notas viejas)', () => {
    // Hoy: líneas rebajadas, suman el total.
    expect(motivoNoEmitir(nota({ mtoImpVenta: 74, mtoDescuentoGlobal: 4 }), libre)).toBeNull();
    // Antes de OWENSOFT NV01-300: líneas brutas y el descuento al final.
    expect(motivoNoEmitir(nota({ mtoImpVenta: 70, mtoDescuentoGlobal: 4 }), libre)).toBeNull();
    expect(motivoNoEmitir(nota({ mtoImpVenta: 69, mtoDescuentoGlobal: 4 }), libre)).toMatch(/no suman/);
  });
});

describe('descuentoParaLaBoleta', () => {
  it('no se descuenta dos veces', () => {
    expect(descuentoParaLaBoleta(nota({ mtoImpVenta: 74, mtoDescuentoGlobal: 4 }))).toBe(0);
    expect(descuentoParaLaBoleta(nota({ mtoImpVenta: 70, mtoDescuentoGlobal: 4 }))).toBe(4);
    expect(descuentoParaLaBoleta(nota({ mtoImpVenta: 70 }))).toBeNull();
    expect(boletaDeNota(nota({ mtoImpVenta: 70, mtoDescuentoGlobal: 4 }), { leyAmazonia: false }).montoDescuentoGlobal).toBe(4);
  });
  it('el céntimo del reparto va a la línea más grande: la boleta sale por el total de la nota', () => {
    // NV01-290 (QA): 3 × 19.90 + 15 con S/ 1.11 de descuento = S/ 73.59, guardada en 58.81 + 14.77.
    const n = nota({
      mtoImpVenta: 73.59,
      mtoDescuentoGlobal: 1.11,
      detalles: [
        linea({ cantidad: 3, mtoPrecioUnitario: 19.6, mtoValorVenta: 49.84, igv: 8.97 }),
        linea({ cantidad: 1, mtoPrecioUnitario: 14.78, mtoValorVenta: 12.52, igv: 2.25 }),
      ],
    });
    expect(motivoNoEmitir(n, libre)).toBeNull();
    const b = boletaDeNota(n, { leyAmazonia: false });
    expect(b.montoDescuentoGlobal).toBeUndefined();
    const total = b.detalles.reduce((s, l) => s + l.nuevoValorUnitario * l.cantidad, 0);
    expect(Math.round(total * 100) / 100).toBe(73.59);
    expect(b.detalles[1].nuevoValorUnitario).toBe(14.77);
  });
});

describe('precioDeLinea', () => {
  it('el six-pack redondeado vuelve a sumar S/ 50', () => {
    expect(precioDeLinea({ cantidad: 6, mtoPrecioUnitario: 8.33, mtoValorVenta: 42.37, igv: 7.63 })).toBe(8.3333);
  });
  it('si ya cuadra, el guardado', () => {
    expect(precioDeLinea({ cantidad: 2, mtoPrecioUnitario: 37, mtoValorVenta: 62.71, igv: 11.29 })).toBe(37);
  });
  it('no reprecia una diferencia grande', () => {
    expect(precioDeLinea({ cantidad: 1, mtoPrecioUnitario: 30, mtoValorVenta: 50, igv: 0 })).toBe(30);
  });
});

describe('afectacionDeLaLinea', () => {
  it('Ley de Amazonía: gravada de producto exonerado sale exonerada', () => {
    expect(afectacionDeLaLinea(linea({ afectacionProducto: 20 }), true)).toBe('20');
    expect(afectacionDeLaLinea(linea({ afectacionProducto: 20 }), false)).toBe('10');
    expect(afectacionDeLaLinea(linea({ tipAfeIgv: 20, afectacionProducto: 10 }), true)).toBe('20');
  });
});

describe('clienteSinDocumento', () => {
  it('como en enviar-sunat', () => {
    expect(clienteSinDocumento({ nombre: 'Alejandra', nroDoc: '0' })).toBe(true);
    expect(clienteSinDocumento({ nombre: 'Juan', nroDoc: '10000000' })).toBe(true);
    expect(clienteSinDocumento({ nombre: 'Juan', nroDoc: '44351066' })).toBe(false);
    expect(clienteSinDocumento({ nombre: 'EMPRESA SAC', nroDoc: '20601811333' })).toBe(false);
  });
});

describe('boletaDeNota', () => {
  it('conversión de la misma nota con su cliente, líneas y cobro', () => {
    const dto = boletaDeNota(nota({ observaciones: 'entregar lunes' }), { leyAmazonia: false });
    expect(dto).toMatchObject({
      comprobanteOrigenId: 4231,
      clienteId: 9,
      tipoMoneda: 'PEN',
      formaPagoTipo: 'Contado',
      medioPago: 'YAPE',
      paymentDetails: { mode: 'SIMPLE', method: 'YAPE', amount: 74 },
      observaciones: 'Nota: NV01-4231\nentregar lunes',
    });
    expect(dto.detalles).toEqual([
      { productoId: 5, descripcion: 'PERFUME 100ML', cantidad: 2, unidad: 'NIU', unidadVenta: 'NIU', nuevoValorUnitario: 37, tipoAfectacionIGV: '10' },
    ]);
    expect(dto).not.toHaveProperty('cuotas');
  });

  it('crédito pendiente se hereda; crédito ya pagado sale al contado', () => {
    const pendiente = boletaDeNota(nota({ formaPagoTipo: 'CREDITO', saldo: 40, fechaVencimientoCredito: '2026-12-10', cuotas: '[{"monto":74}]' }), { leyAmazonia: false });
    expect(pendiente).toMatchObject({ formaPagoTipo: 'Credito', fechaVencimientoCredito: '2026-12-10', cuotas: [{ monto: 74 }] });
    expect(boletaDeNota(nota({ formaPagoTipo: 'CREDITO', saldo: 0 }), { leyAmazonia: false }).formaPagoTipo).toBe('Contado');
  });

  it('kit, serie, lote, paquete, descuento por línea e ítem libre viajan', () => {
    const dto = boletaDeNota(
      nota({
        mtoDescuentoGlobal: 4,
        detalles: [
          linea({ productoId: null, comboId: 3, kitQuitados: [7], descripcion: 'KIT REGALO', mtoDescuento: 6 }),
          linea({ numerosSerie: ['A1'], loteId: 8, unidadesPorPaquete: 6, detalleAdicional: 'caja' }),
        ],
      }),
      { leyAmazonia: false },
    );
    // Las líneas suman 74 = total: el descuento ya está repartido, no se repite.
    expect(dto.montoDescuentoGlobal).toBeUndefined();
    expect(dto.detalles[0]).toMatchObject({ productoId: null, comboId: 3, kitQuitados: [7], precioUnitarioOriginal: 40 });
    expect(dto.detalles[1]).toMatchObject({ numerosSerie: ['A1'], loteId: 8, unidadesPorPaquete: 6, detalleAdicional: 'caja' });
  });
});
