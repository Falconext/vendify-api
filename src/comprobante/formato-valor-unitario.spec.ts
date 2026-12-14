/**
 * Krezka, 18-11: vende "precio + IGV" y la factura imprimía P.U. 153.28 y
 * 59.00 sobre "Total gravadas 179.90". Con "Precios unitarios sin IGV" la
 * columna es el valor (129.90 + 50.00 = 179.90) y abajo se suma el IGV.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as Handlebars from 'handlebars';
import { aValorSinIgv, buildFiscalFormatoFc } from './pdf-generator.service';

Handlebars.registerHelper('helperMissing', () => '');
Handlebars.registerHelper(
  'vis',
  (fc: any, key: string) => !fc || !fc[key] || fc[key].visible !== false,
);
Handlebars.registerHelper('or', (...a: any[]) => a.slice(0, -1).some(Boolean));
Handlebars.registerHelper('fsz', (fc: any, key: string, def: any) => {
  const n = Number(fc?.[key]?.size);
  return n > 0 ? n : Number(def) || 12;
});

const plantilla = (nombre: string) =>
  Handlebars.compile(
    fs.readFileSync(path.join(__dirname, 'templates', nombre), 'utf8'),
  );

const LINEAS = [
  { descripcion: 'PLAN EMPRESARIAL', precioUnitario: '153.28', total: '153.28', factorValor: 129.9 / 153.28 },
  { descripcion: 'COSTO DE INSTALACION', precioUnitario: '59.00', total: '59.00', factorValor: 50 / 59 },
  { descripcion: 'LIBRO', precioUnitario: '45.00', total: '45.00', factorValor: 1 },
];

describe('valor unitario sin IGV en factura/boleta', () => {
  it('el formato fiscal lo trae apagado salvo que se active', () => {
    expect(buildFiscalFormatoFc({}, '01').preciosSinIgv.visible).toBe(false);
    expect(
      buildFiscalFormatoFc({ facturaFormatoConfig: { preciosSinIgv: { visible: true } } }, '01')
        .preciosSinIgv.visible,
    ).toBe(true);
    expect(
      buildFiscalFormatoFc({ boletaFormatoConfig: { preciosSinIgv: { visible: true } } }, '03')
        .preciosSinIgv.visible,
    ).toBe(true);
  });

  // En Vendify los informales leen el formato de factura: con la opción
  // activa ahí, la nota de venta igual sale con precio.
  it('en la nota de venta no aplica aunque esté activo', () => {
    const irba = {
      facturaFormatoConfig: { preciosSinIgv: { visible: true } },
      notaVentaFormatoConfig: { preciosSinIgv: { visible: true } },
    };
    for (const tipo of ['NV', 'TICKET', 'RH', 'CP']) {
      expect(buildFiscalFormatoFc(irba, tipo).preciosSinIgv.visible).toBe(false);
    }
  });

  it('pasa las líneas gravadas a valor y deja igual la exonerada', () => {
    const r = aValorSinIgv(LINEAS);
    expect(r.map((l) => l.precioUnitario)).toEqual(['129.90', '50.00', '45.00']);
    expect(r.map((l) => l.total)).toEqual(['129.90', '50.00', '45.00']);
  });

  it('sin factor (PDF viejo) no cambia nada', () => {
    const r = aValorSinIgv([{ precioUnitario: '10.00', total: '20.00' }]);
    expect(r[0]).toEqual({ precioUnitario: '10.00', total: '20.00' });
  });

  it.each(['comprobante.hbs', 'comprobante-ticket.hbs'])('%s cambia el encabezado', (nombre) => {
    const render = plantilla(nombre);
    const on = render({ productos: [], fc: { preciosSinIgv: { visible: true } } });
    const off = render({ productos: [], fc: buildFiscalFormatoFc({}, '01') });
    expect(on).toMatch(/V\.U(NIT)?\./);
    expect(off).toMatch(/P\.U(NIT)?\./);
    expect(off).not.toMatch(/V\.U(NIT)?\./);
  });
});
