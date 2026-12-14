/**
 * Exportar una tabla a Excel o PDF, igual para todos los reportes.
 *
 * Cada listado armaba su propio Excel (o no tenía ninguno). Acá queda una sola
 * forma: el que exporta arma `columnas` + `filas` con lo mismo que muestra en
 * pantalla y este archivo se encarga del título, la empresa, el encabezado, la
 * fila TOTAL y el formato.
 *
 * Lo PURO (armar la matriz del Excel y el HTML del PDF) está separado y tiene
 * su spec. `exportarTabla` solo junta eso con las dos librerías.
 *
 *  - Excel: `xlsx-js-style` (la edición community de `xlsx` descarta estilos).
 *    Los montos y números van como NÚMEROS, no como texto: se pueden sumar.
 *  - PDF: tabla HTML en hoja apaisada, con el Chromium compartido del backend
 *    (`PdfGeneratorService.generarPdfDesdeHtml`), que se pasa como 2º parámetro.
 */
import * as XLSXStyle from 'xlsx-js-style';

export type TipoColumnaExport = 'texto' | 'numero' | 'moneda' | 'fecha' | 'fechaHora';
export type FormatoExport = 'xlsx' | 'pdf';

export interface ColumnaExport {
  clave: string;
  titulo: string;
  /** Ancho en caracteres (Excel). En el PDF reparte el ancho en proporción. */
  ancho?: number;
  tipo?: TipoColumnaExport;
}

export interface EmpresaExport {
  nombre?: string | null;
  ruc?: string | null;
}

export interface TablaExport {
  titulo: string;
  /** Rango de fechas y filtros activos, en una línea. */
  subtitulo?: string;
  columnas: ColumnaExport[];
  filas: Array<Record<string, unknown>>;
  /** Fila TOTAL: valor por `clave`. Las columnas que falten quedan vacías. */
  totales?: Record<string, unknown>;
  /** Nombre de la hoja en Excel (máx. 31, sin \ / ? * [ ] :). Por defecto, el título. */
  hoja?: string;
}

export interface OpcionesExportarTabla extends TablaExport {
  formato: FormatoExport;
  empresa?: EmpresaExport | null;
  /**
   * Más tablas en el mismo archivo: una hoja por tabla en Excel, una sección
   * por tabla en el PDF (p. ej. "por asesor" + "detalle").
   */
  secciones?: TablaExport[];
  /** Fecha de "Generado" (solo para pruebas; por defecto, ahora). */
  generado?: Date;
}

/** Lo único que se necesita del generador de PDF (PdfGeneratorService calza). */
export interface GeneradorPdf {
  generarPdfDesdeHtml(html: string, margen?: string, apaisado?: boolean): Promise<Buffer>;
}

export interface ArchivoExportado {
  buffer: Buffer;
  mime: string;
  extension: FormatoExport;
}

export const MIME_XLSX =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const MIME_PDF = 'application/pdf';

/**
 * Tope de filas del PDF. Chromium maqueta la tabla entera en memoria: con
 * decenas de miles de filas el PDF tarda minutos y nadie lo imprime. El Excel
 * no tiene este tope. Si se recorta, el PDF lo dice y los totales siguen siendo
 * los de TODAS las filas.
 */
export const MAX_FILAS_PDF = 3000;

/** `xlsx` o `pdf`; cualquier otra cosa (incluido el viejo `excel`) cae en Excel. */
export const formatoDeExport = (valor: unknown): FormatoExport =>
  String(valor ?? '').toLowerCase() === 'pdf' ? 'pdf' : 'xlsx';

const ZONA = 'America/Lima';

const aFecha = (valor: unknown): Date | null => {
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : valor;
  if (typeof valor !== 'string' && typeof valor !== 'number') return null;
  // "2026-11-28" a secas es un día de calendario: sin esto JS lo toma como
  // medianoche UTC y en Lima sale el día anterior.
  const texto = String(valor);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(texto)
    ? new Date(`${texto}T12:00:00-05:00`)
    : new Date(valor);
  return Number.isNaN(d.getTime()) ? null : d;
};

export const formatearFecha = (valor: unknown, conHora = false): string => {
  if (valor === null || valor === undefined || valor === '') return '';
  const d = aFecha(valor);
  if (!d) return String(valor);
  return d.toLocaleString('es-PE', {
    timeZone: ZONA,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    ...(conHora ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
  });
};

const aNumero = (valor: unknown): number | null => {
  if (valor === null || valor === undefined || valor === '') return null;
  const n = typeof valor === 'number' ? valor : Number(valor);
  return Number.isFinite(n) ? n : null;
};

/**
 * Valor de una celda del Excel. Los montos se redondean a 2 decimales para que
 * no aparezcan colas de coma flotante (10.100000000001); un número que no se
 * puede leer queda como texto en vez de inventar un 0.
 */
export const valorCelda = (valor: unknown, tipo: TipoColumnaExport = 'texto'): string | number => {
  if (valor === null || valor === undefined) return '';
  if (tipo === 'moneda') {
    const n = aNumero(valor);
    return n === null ? String(valor) : Math.round(n * 100) / 100;
  }
  if (tipo === 'numero') {
    const n = aNumero(valor);
    return n === null ? String(valor) : n;
  }
  if (tipo === 'fecha') return formatearFecha(valor);
  if (tipo === 'fechaHora') return formatearFecha(valor, true);
  return String(valor);
};

/** Texto de una celda del PDF (monto con 2 decimales y separador de miles). */
export const textoCelda = (valor: unknown, tipo: TipoColumnaExport = 'texto'): string => {
  if (valor === null || valor === undefined || valor === '') return '';
  if (tipo === 'moneda') {
    const n = aNumero(valor);
    return n === null
      ? String(valor)
      : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (tipo === 'numero') {
    const n = aNumero(valor);
    return n === null ? String(valor) : n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  return String(valorCelda(valor, tipo));
};

const esNumerica = (c: ColumnaExport) => c.tipo === 'moneda' || c.tipo === 'numero';

export const lineaEmpresa = (empresa?: EmpresaExport | null): string =>
  [empresa?.nombre?.trim(), empresa?.ruc ? `RUC ${empresa.ruc}` : '']
    .filter(Boolean)
    .join(' · ');

export interface MatrizExport {
  /** Filas del Excel, de arriba hacia abajo. */
  aoa: Array<Array<string | number>>;
  /** Índice (base 0) de la fila de encabezados. */
  filaEncabezado: number;
  /** Índice de la primera fila de datos. */
  primeraFilaDatos: number;
  /** Índice de la fila TOTAL, o -1 si no lleva. */
  filaTotal: number;
}

/**
 * Matriz del Excel: título, empresa, subtitulo, "Generado", línea en blanco,
 * encabezados, datos y —si hay— la fila TOTAL. La etiqueta "TOTAL" va en la
 * primera columna que no trae total (nunca pisa un monto).
 */
export function armarMatriz(
  tabla: TablaExport,
  empresa?: EmpresaExport | null,
  generado: Date = new Date(),
): MatrizExport {
  const cols = tabla.columnas;
  const aoa: Array<Array<string | number>> = [[tabla.titulo]];
  const emp = lineaEmpresa(empresa);
  if (emp) aoa.push([emp]);
  if (tabla.subtitulo) aoa.push([tabla.subtitulo]);
  aoa.push([
    `Generado: ${formatearFecha(generado, true)} · ${tabla.filas.length} ${tabla.filas.length === 1 ? 'fila' : 'filas'}`,
  ]);
  aoa.push([]);
  const filaEncabezado = aoa.length;
  aoa.push(cols.map((c) => c.titulo));
  const primeraFilaDatos = aoa.length;
  for (const fila of tabla.filas) {
    aoa.push(cols.map((c) => valorCelda(fila[c.clave], c.tipo)));
  }
  let filaTotal = -1;
  if (tabla.totales && Object.keys(tabla.totales).length) {
    const totales = tabla.totales;
    const idxEtiqueta = cols.findIndex((c) => !(c.clave in totales));
    filaTotal = aoa.length;
    aoa.push(
      cols.map((c, i) =>
        c.clave in totales
          ? valorCelda(totales[c.clave], c.tipo)
          : i === idxEtiqueta
            ? 'TOTAL'
            : '',
      ),
    );
  }
  return { aoa, filaEncabezado, primeraFilaDatos, filaTotal };
}

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function seccionHtml(tabla: TablaExport, maxFilas: number): string {
  const cols = tabla.columnas;
  const anchoTotal = cols.reduce((s, c) => s + (c.ancho ?? 14), 0) || 1;
  const colgroup = cols
    .map((c) => `<col style="width:${(((c.ancho ?? 14) / anchoTotal) * 100).toFixed(2)}%">`)
    .join('');
  const thead = cols
    .map((c) => `<th${esNumerica(c) ? ' class="num"' : ''}>${esc(c.titulo)}</th>`)
    .join('');
  const visibles = tabla.filas.slice(0, maxFilas);
  const tbody = visibles
    .map(
      (fila) =>
        `<tr>${cols
          .map(
            (c) =>
              `<td${esNumerica(c) ? ' class="num"' : ''}>${esc(textoCelda(fila[c.clave], c.tipo)).replace(/\n/g, '<br>')}</td>`,
          )
          .join('')}</tr>`,
    )
    .join('');
  let tfoot = '';
  if (tabla.totales && Object.keys(tabla.totales).length) {
    const totales = tabla.totales;
    const idxEtiqueta = cols.findIndex((c) => !(c.clave in totales));
    tfoot = `<tfoot><tr>${cols
      .map((c, i) =>
        c.clave in totales
          ? `<td${esNumerica(c) ? ' class="num"' : ''}>${esc(textoCelda(totales[c.clave], c.tipo))}</td>`
          : `<td>${i === idxEtiqueta ? 'TOTAL' : ''}</td>`,
      )
      .join('')}</tr></tfoot>`;
  }
  const recorte =
    tabla.filas.length > visibles.length
      ? `<div class="aviso">Se muestran las primeras ${visibles.length} de ${tabla.filas.length} filas. Los totales son de todas. Para el detalle completo, exporta en Excel.</div>`
      : '';
  const vacio = tabla.filas.length
    ? ''
    : `<tr><td colspan="${cols.length}" class="vacio">Sin datos para los filtros elegidos</td></tr>`;
  return `<section>
    <h2>${esc(tabla.titulo)}</h2>
    ${tabla.subtitulo ? `<div class="sub">${esc(tabla.subtitulo)}</div>` : ''}
    <table><colgroup>${colgroup}</colgroup><thead><tr>${thead}</tr></thead><tbody>${tbody}${vacio}</tbody>${tfoot}</table>
    ${recorte}
  </section>`;
}

/** HTML del PDF: una sección por tabla, pensado para hoja A4 apaisada. */
export function armarHtml(
  tablas: TablaExport[],
  empresa?: EmpresaExport | null,
  generado: Date = new Date(),
  maxFilas: number = MAX_FILAS_PDF,
): string {
  const emp = lineaEmpresa(empresa);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    * { font-family: Arial, Helvetica, sans-serif; box-sizing: border-box; }
    body { margin: 0; color: #111827; font-size: 10px; }
    .cab { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #111827; padding-bottom: 6px; margin-bottom: 10px; }
    .cab .emp { font-size: 13px; font-weight: bold; }
    .cab .gen { color: #6b7280; font-size: 9px; }
    section + section { margin-top: 18px; }
    h2 { font-size: 14px; margin: 0 0 2px; }
    .sub { color: #6b7280; margin-bottom: 8px; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
    th { background: #f3f4f6; text-align: left; padding: 5px 6px; border-bottom: 2px solid #d1d5db; font-size: 9px; text-transform: uppercase; }
    td { padding: 4px 6px; border-bottom: 1px solid #e5e7eb; vertical-align: top; word-wrap: break-word; overflow-wrap: anywhere; }
    .num { text-align: right; white-space: nowrap; }
    tfoot td { font-weight: bold; border-top: 2px solid #111827; border-bottom: none; font-size: 11px; }
    .vacio { text-align: center; color: #6b7280; padding: 16px; }
    .aviso { margin-top: 6px; color: #b45309; font-size: 9px; }
  </style></head><body>
    <div class="cab"><span class="emp">${esc(emp)}</span><span class="gen">Generado: ${esc(formatearFecha(generado, true))}</span></div>
    ${tablas.map((t) => seccionHtml(t, maxFilas)).join('\n')}
  </body></html>`;
}

/** Nombre de hoja válido para Excel y sin repetir dentro del libro. */
export function nombreDeHoja(deseado: string, usados: Set<string>): string {
  const limpio = (deseado || 'Hoja').replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Hoja';
  let nombre = limpio;
  for (let n = 2; usados.has(nombre.toLowerCase()); n += 1) {
    const sufijo = ` (${n})`;
    nombre = `${limpio.slice(0, 31 - sufijo.length)}${sufijo}`;
  }
  usados.add(nombre.toLowerCase());
  return nombre;
}

const BORDE = { style: 'thin', color: { rgb: 'D1D5DB' } };

function hojaExcel(tabla: TablaExport, empresa: EmpresaExport | null | undefined, generado: Date) {
  const { aoa, filaEncabezado, primeraFilaDatos, filaTotal } = armarMatriz(tabla, empresa, generado);
  const ws = XLSXStyle.utils.aoa_to_sheet(aoa);
  const cols = tabla.columnas;
  ws['!cols'] = cols.map((c) => ({ wch: c.ancho ?? 14 }));
  // Las líneas de cabecera (título, empresa, filtros) ocupan todo el ancho.
  if (cols.length > 1) {
    ws['!merges'] = Array.from({ length: filaEncabezado - 1 }, (_, r) => ({
      s: { r, c: 0 },
      e: { r, c: cols.length - 1 },
    }));
  }
  const celda = (r: number, c: number) => ws[XLSXStyle.utils.encode_cell({ r, c })];
  const titulo = celda(0, 0);
  if (titulo) titulo.s = { font: { bold: true, sz: 14 } };
  for (let r = 1; r < filaEncabezado - 1; r += 1) {
    const linea = celda(r, 0);
    if (linea) linea.s = { font: { color: { rgb: '4B5563' } } };
  }
  const ultimaFila = aoa.length - 1;
  cols.forEach((col, c) => {
    const numerica = esNumerica(col);
    const cab = celda(filaEncabezado, c);
    if (cab) {
      cab.s = {
        font: { bold: true, color: { rgb: 'FFFFFF' } },
        fill: { patternType: 'solid', fgColor: { rgb: '1F2937' } },
        alignment: { horizontal: numerica ? 'right' : 'left', vertical: 'center', wrapText: true },
      };
    }
    for (let r = primeraFilaDatos; r <= ultimaFila; r += 1) {
      const x = celda(r, c);
      if (!x) continue;
      const esTotal = r === filaTotal;
      if (typeof x.v === 'number') x.z = col.tipo === 'moneda' ? '#,##0.00' : '#,##0.##';
      x.s = {
        alignment: { vertical: 'top', ...(numerica ? { horizontal: 'right' } : { wrapText: true }) },
        ...(esTotal ? { font: { bold: true }, border: { top: { ...BORDE, style: 'medium' } } } : {}),
      };
    }
  });
  // Filtro de Excel sobre los datos (la fila TOTAL queda fuera del filtro).
  if (tabla.filas.length) {
    ws['!autofilter'] = {
      ref: XLSXStyle.utils.encode_range({
        s: { r: filaEncabezado, c: 0 },
        e: { r: primeraFilaDatos + tabla.filas.length - 1, c: cols.length - 1 },
      }),
    };
  }
  return ws;
}

/**
 * Arma el archivo. Para PDF hay que pasar el generador (el
 * `PdfGeneratorService` compartido); sin él solo sale Excel.
 */
export async function exportarTabla(
  opciones: OpcionesExportarTabla,
  pdf?: GeneradorPdf | null,
): Promise<ArchivoExportado> {
  const { formato, empresa, secciones, generado = new Date(), ...principal } = opciones;
  const tablas: TablaExport[] = [principal, ...(secciones ?? [])];

  if (formato === 'pdf') {
    if (!pdf) throw new Error('exportarTabla: falta el generador de PDF');
    const html = armarHtml(tablas, empresa, generado);
    const buffer = await pdf.generarPdfDesdeHtml(html, '10mm', true);
    return { buffer, mime: MIME_PDF, extension: 'pdf' };
  }

  const wb = XLSXStyle.utils.book_new();
  const usados = new Set<string>();
  for (const tabla of tablas) {
    XLSXStyle.utils.book_append_sheet(
      wb,
      hojaExcel(tabla, empresa, generado),
      nombreDeHoja(tabla.hoja ?? tabla.titulo, usados),
    );
  }
  const buffer = XLSXStyle.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  return { buffer, mime: MIME_XLSX, extension: 'xlsx' };
}

/** Nombre de archivo sin tildes ni espacios: `pagos_2026-11-01_a_2026-11-28.xlsx`. */
export function nombreArchivo(base: string, extension: string): string {
  const limpio = base
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase();
  return `${limpio || 'reporte'}.${extension}`;
}

/** Responde el archivo desde un controlador (`@Res() res`). */
export function enviarArchivo(
  res: { setHeader(nombre: string, valor: string): unknown; end(cuerpo: Buffer): unknown },
  archivo: ArchivoExportado,
  base: string,
): void {
  res.setHeader('Content-Type', archivo.mime);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${nombreArchivo(base, archivo.extension)}"`,
  );
  res.end(archivo.buffer);
}
