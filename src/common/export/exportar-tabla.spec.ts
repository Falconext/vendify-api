import * as XLSXStyle from 'xlsx-js-style';
import {
  MAX_FILAS_PDF,
  MIME_PDF,
  MIME_XLSX,
  armarHtml,
  armarMatriz,
  exportarTabla,
  formatearFecha,
  formatoDeExport,
  nombreArchivo,
  nombreDeHoja,
  textoCelda,
  valorCelda,
} from './exportar-tabla';

const GENERADO = new Date('2026-11-28T15:30:00-05:00');
const tabla = {
  titulo: 'Pagos',
  subtitulo: 'Del 2026-11-01 al 2026-11-28',
  columnas: [
    { clave: 'fecha', titulo: 'Fecha', tipo: 'fecha' as const },
    { clave: 'cliente', titulo: 'Cliente', ancho: 30 },
    { clave: 'cantidad', titulo: 'Cant.', tipo: 'numero' as const },
    { clave: 'monto', titulo: 'Monto S/', tipo: 'moneda' as const },
  ],
  filas: [
    { fecha: '2026-11-03T01:00:00.000Z', cliente: 'ANA <b>', cantidad: '2', monto: '10.105' },
    { fecha: '2026-11-04', cliente: 'LUIS', cantidad: 1, monto: 0.1 + 0.2 },
  ],
  totales: { monto: 10.405, cantidad: 3 },
};
const empresa = { nombre: 'PUNTO FERRETERO', ruc: '20123456789' };

describe('valorCelda / textoCelda', () => {
  it('los montos y números salen como números, no como texto', () => {
    expect(valorCelda('10.105', 'moneda')).toBe(10.11);
    expect(valorCelda(0.1 + 0.2, 'moneda')).toBe(0.3);
    expect(valorCelda('7', 'numero')).toBe(7);
    expect(valorCelda(0, 'moneda')).toBe(0);
  });

  it('lo que no se puede leer como número queda como texto, no como 0', () => {
    expect(valorCelda('—', 'moneda')).toBe('—');
    expect(valorCelda(null, 'moneda')).toBe('');
    expect(valorCelda(undefined)).toBe('');
  });

  it('las fechas van en hora de Lima', () => {
    // 01:00 UTC del 3 todavía es el 2 en Lima.
    expect(formatearFecha('2026-11-03T01:00:00.000Z')).toBe('02/11/2026');
    // Un día de calendario no se corre al anterior.
    expect(formatearFecha('2026-11-04')).toBe('04/11/2026');
    expect(formatearFecha('2026-11-03T01:05:00.000Z', true)).toMatch(/^02\/11\/2026,? 20:05$/);
    expect(formatearFecha('no es fecha')).toBe('no es fecha');
    expect(formatearFecha(null)).toBe('');
  });

  it('en el PDF los montos llevan 2 decimales y miles', () => {
    expect(textoCelda(1234.5, 'moneda')).toBe('1,234.50');
    expect(textoCelda(0, 'moneda')).toBe('0.00');
    expect(textoCelda(1500, 'numero')).toBe('1,500');
    expect(textoCelda('', 'moneda')).toBe('');
  });
});

describe('armarMatriz', () => {
  it('pone título, empresa, filtros, encabezado, datos y TOTAL', () => {
    const m = armarMatriz(tabla, empresa, GENERADO);
    expect(m.aoa[0]).toEqual(['Pagos']);
    expect(m.aoa[1]).toEqual(['PUNTO FERRETERO · RUC 20123456789']);
    expect(m.aoa[2]).toEqual(['Del 2026-11-01 al 2026-11-28']);
    expect(String(m.aoa[3][0])).toContain('2 filas');
    expect(m.aoa[4]).toEqual([]);
    expect(m.filaEncabezado).toBe(5);
    expect(m.aoa[5]).toEqual(['Fecha', 'Cliente', 'Cant.', 'Monto S/']);
    expect(m.primeraFilaDatos).toBe(6);
    expect(m.aoa[6]).toEqual(['02/11/2026', 'ANA <b>', 2, 10.11]);
    expect(m.aoa[7]).toEqual(['04/11/2026', 'LUIS', 1, 0.3]);
    expect(m.filaTotal).toBe(8);
    // La etiqueta va en la primera columna sin total; los totales, en la suya.
    expect(m.aoa[8]).toEqual(['TOTAL', '', 3, 10.41]);
  });

  it('sin totales no agrega la fila y sin empresa no deja línea vacía de más', () => {
    const m = armarMatriz({ ...tabla, totales: undefined, subtitulo: undefined }, null, GENERADO);
    expect(m.filaTotal).toBe(-1);
    expect(m.filaEncabezado).toBe(3);
    expect(m.aoa).toHaveLength(6);
  });

  it('si la primera columna trae total, "TOTAL" no la pisa', () => {
    const m = armarMatriz(
      {
        titulo: 'T',
        columnas: [
          { clave: 'monto', titulo: 'Monto', tipo: 'moneda' },
          { clave: 'nota', titulo: 'Nota' },
        ],
        filas: [{ monto: 5, nota: 'x' }],
        totales: { monto: 5 },
      },
      null,
      GENERADO,
    );
    expect(m.aoa[m.filaTotal]).toEqual([5, 'TOTAL']);
  });
});

describe('armarHtml', () => {
  it('escapa el contenido y alinea los montos a la derecha', () => {
    const html = armarHtml([tabla], empresa, GENERADO);
    expect(html).toContain('ANA &lt;b&gt;');
    expect(html).not.toContain('ANA <b>');
    expect(html).toContain('PUNTO FERRETERO · RUC 20123456789');
    expect(html).toContain('<td class="num">10.11</td>');
    expect(html).toContain('<tfoot>');
    expect(html).toContain('<td class="num">10.41</td>');
  });

  it('recorta el PDF al tope y lo avisa; sin filas dice que no hay datos', () => {
    const filas = Array.from({ length: 5 }, (_, i) => ({ cliente: `C${i}` }));
    const html = armarHtml([{ ...tabla, filas }], empresa, GENERADO, 3);
    expect(html).toContain('primeras 3 de 5 filas');
    expect(html).toContain('C2');
    expect(html).not.toContain('C3');
    expect(armarHtml([{ ...tabla, filas: [] }], empresa, GENERADO)).toContain('Sin datos');
    expect(MAX_FILAS_PDF).toBeGreaterThanOrEqual(1000);
  });

  it('una sección por tabla', () => {
    const html = armarHtml([tabla, { ...tabla, titulo: 'Detalle' }], empresa, GENERADO);
    expect(html.match(/<section>/g)).toHaveLength(2);
    expect(html).toContain('<h2>Detalle</h2>');
  });
});

describe('nombres', () => {
  it('nombre de hoja válido y sin repetir', () => {
    const usados = new Set<string>();
    expect(nombreDeHoja('Ventas: enero/febrero', usados)).toBe('Ventas  enero febrero');
    expect(nombreDeHoja('Detalle', usados)).toBe('Detalle');
    expect(nombreDeHoja('detalle', usados)).toBe('detalle (2)');
    expect(nombreDeHoja('x'.repeat(40), usados)).toHaveLength(31);
  });

  it('nombre de archivo sin tildes ni espacios', () => {
    expect(nombreArchivo('Cuentas por cobrar 2026-11-28', 'xlsx')).toBe('cuentas_por_cobrar_2026-11-28.xlsx');
    expect(nombreArchivo('Comisión ñandú', 'pdf')).toBe('comision_nandu.pdf');
    expect(nombreArchivo('', 'pdf')).toBe('reporte.pdf');
  });

  it('formatoDeExport: pdf o Excel (acepta el viejo "excel")', () => {
    expect(formatoDeExport('pdf')).toBe('pdf');
    expect(formatoDeExport('PDF')).toBe('pdf');
    expect(formatoDeExport('excel')).toBe('xlsx');
    expect(formatoDeExport(undefined)).toBe('xlsx');
  });
});

describe('exportarTabla', () => {
  it('Excel: una hoja por tabla, montos numéricos con formato y TOTAL', async () => {
    const r = await exportarTabla({
      ...tabla,
      formato: 'xlsx',
      empresa,
      generado: GENERADO,
      secciones: [{ ...tabla, titulo: 'Detalle', totales: undefined }],
    });
    expect(r.mime).toBe(MIME_XLSX);
    expect(r.extension).toBe('xlsx');
    const wb = XLSXStyle.read(r.buffer, { type: 'buffer' });
    expect(wb.SheetNames).toEqual(['Pagos', 'Detalle']);
    const ws = wb.Sheets.Pagos;
    expect(ws.A1.v).toBe('Pagos');
    expect(ws.D7.t).toBe('n');
    expect(ws.D7.v).toBe(10.11);
    expect(ws.C7.v).toBe(2);
    expect(ws.A9.v).toBe('TOTAL');
    expect(ws.D9.v).toBe(10.41);
  });

  it('PDF: pide hoja apaisada al generador y falla claro si no hay generador', async () => {
    const generarPdfDesdeHtml = jest.fn().mockResolvedValue(Buffer.from('%PDF'));
    const r = await exportarTabla({ ...tabla, formato: 'pdf', empresa }, { generarPdfDesdeHtml });
    expect(r).toEqual({ buffer: Buffer.from('%PDF'), mime: MIME_PDF, extension: 'pdf' });
    const [html, margen, apaisado] = generarPdfDesdeHtml.mock.calls[0];
    expect(html).toContain('<h2>Pagos</h2>');
    expect(margen).toBe('10mm');
    expect(apaisado).toBe(true);
    await expect(exportarTabla({ ...tabla, formato: 'pdf' })).rejects.toThrow('generador de PDF');
  });
});
