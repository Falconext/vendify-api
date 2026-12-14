/**
 * Opciones del formato de factura/boleta pedidas por GONBAQUI: ocultar el
 * VUELTO y alinear el "SON:" a la izquierda. Sin configurar, todo sale igual.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as Handlebars from 'handlebars';
import { buildFiscalFormatoFc } from './pdf-generator.service';

// Mismos helpers que registra PdfGeneratorService; el resto no importa aquí.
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

const datos = (facturaFormatoConfig: any) => ({
  simboloMoneda: 'S/',
  vuelto: '0.00',
  totalEnLetras: 'MIL TRESCIENTOS CINCUENTA CON 00/100 SOLES',
  fc: buildFiscalFormatoFc({ facturaFormatoConfig }, '01'),
});

describe.each(['comprobante.hbs', 'comprobante-ticket.hbs'])('%s', (nombre) => {
  const render = plantilla(nombre);

  it('el vuelto sale por defecto', () => {
    expect(render(datos(null))).toContain('VUELTO:');
  });

  it('el vuelto se oculta con la opción apagada', () => {
    expect(render(datos({ vuelto: { visible: false } }))).not.toContain('VUELTO:');
  });
});

describe('SON a la izquierda (A4)', () => {
  const render = plantilla('comprobante.hbs');
  const son = (html: string) => html.match(/<div class="son-box"[^>]*>/)![0];

  it('centrado por defecto', () => {
    expect(son(render(datos(null)))).not.toContain('text-align: left');
  });

  it('a la izquierda con la opción', () => {
    expect(son(render(datos({ sonIzquierda: { visible: true } })))).toContain(
      'text-align: left',
    );
  });
});
