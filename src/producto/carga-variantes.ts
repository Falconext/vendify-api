/**
 * Carga masiva con colores y tallas (ELEGAN 20-11).
 *
 * La carga masiva creaba una fila = un producto: "Enterizo Lili - Negro",
 * "Enterizo Lili - Celeste"… salían como productos sueltos aunque el Excel
 * traía las columnas COLOR y TALLA (las del export). Aquí se agrupan las filas
 * nuevas de un mismo modelo para crear UN producto con sus variantes.
 *
 * Y una protección: el CÓDIGO 8806 que la dueña puso a un producto nuevo ya
 * era la variante Negro / L del Abrigo 932, y la importación la pisó (nombre,
 * precio, stock). Una fila solo actualiza una variante si la describe.
 */

/** Minúsculas, sin tildes y sin espacios de más: para comparar nombres. */
export const normTexto = (v: unknown): string =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const limpio = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** "negro " → "Negro", "café" → "Café": un color escrito de dos formas es el mismo. */
export const valorColor = (v: unknown): string => {
  const t = limpio(v);
  return t ? t[0].toUpperCase() + t.slice(1).toLowerCase() : '';
};

/** Las tallas se respetan tal cual ("S/M", "XL", "36"), solo sin espacios de más. */
export const valorTalla = (v: unknown): string => limpio(v);

/**
 * Nombre del modelo: "Enterizo Lili - Negro /Standar" → "Enterizo Lili" cuando
 * lo que sigue al último " - " nombra el color o la talla de la fila. Si no,
 * el nombre completo (filas "Polo básico" con el color solo en su columna).
 */
export function modeloDeFila(descripcion: unknown, color: unknown, talla: unknown): string {
  const nombre = limpio(descripcion);
  const corte = nombre.lastIndexOf(' - ');
  if (corte <= 0) return nombre;
  const resto = normTexto(nombre.slice(corte + 3));
  const nombra = [color, talla].map(normTexto).some((v) => v && resto.includes(v));
  return nombra ? nombre.slice(0, corte).trim() : nombre;
}

/**
 * ¿La fila habla de esta variante? Sí si trae su nombre o empieza con el del
 * producto padre (el export las nombra "Abrigo 932 - Negro / L"). Si no, el
 * código está repetido y la fila es de otro producto.
 */
export function filaDescribeVariante(
  descripcionFila: unknown,
  variante: { descripcion?: string | null; padreDescripcion?: string | null },
): boolean {
  const fila = normTexto(descripcionFila);
  if (!fila) return false;
  if (fila === normTexto(variante.descripcion)) return true;
  const padre = normTexto(variante.padreDescripcion);
  return !!padre && fila.startsWith(padre);
}

export interface FilaConVariante {
  index: number;
  descripcion: unknown;
  color: unknown;
  talla: unknown;
}

export interface GrupoVariantes {
  /** Nombre del producto (el de la primera fila del modelo). */
  modelo: string;
  opciones: Array<{ nombre: 'Color' | 'Talla'; valores: string[] }>;
  filas: Array<{ index: number; valores: Record<string, string> }>;
}

/**
 * Agrupa por modelo las filas con COLOR o TALLA. Un color o talla que falta en
 * una fila de un modelo que sí lo usa queda "Único"/"Única". Una combinación
 * repetida dentro del mismo modelo no se puede crear dos veces: va a
 * `repetidas` con su motivo.
 */
export function agruparFilasVariantes(filas: FilaConVariante[]): {
  grupos: GrupoVariantes[];
  repetidas: Array<{ index: number; motivo: string }>;
} {
  const porModelo = new Map<string, { modelo: string; filas: FilaConVariante[] }>();
  for (const f of filas) {
    const modelo = modeloDeFila(f.descripcion, f.color, f.talla);
    const clave = normTexto(modelo);
    if (!clave) continue;
    const g = porModelo.get(clave) ?? { modelo, filas: [] };
    g.filas.push(f);
    porModelo.set(clave, g);
  }

  const grupos: GrupoVariantes[] = [];
  const repetidas: Array<{ index: number; motivo: string }> = [];
  for (const { modelo, filas: delModelo } of porModelo.values()) {
    const usaColor = delModelo.some((f) => valorColor(f.color));
    const usaTalla = delModelo.some((f) => valorTalla(f.talla));
    const valores = { Color: [] as string[], Talla: [] as string[] };
    const agregar = (lista: string[], v: string) => {
      if (!lista.some((x) => normTexto(x) === normTexto(v))) lista.push(v);
      return lista.find((x) => normTexto(x) === normTexto(v))!;
    };
    const vistas = new Set<string>();
    const filasGrupo: GrupoVariantes['filas'] = [];
    for (const f of delModelo) {
      const combo: Record<string, string> = {};
      if (usaColor) combo.Color = agregar(valores.Color, valorColor(f.color) || 'Único');
      if (usaTalla) combo.Talla = agregar(valores.Talla, valorTalla(f.talla) || 'Única');
      const clave = normTexto(Object.values(combo).join('|'));
      if (vistas.has(clave)) {
        repetidas.push({ index: f.index, motivo: `${modelo}: la combinación ${Object.values(combo).join(' / ')} está repetida en el Excel` });
        continue;
      }
      vistas.add(clave);
      filasGrupo.push({ index: f.index, valores: combo });
    }
    const opciones: GrupoVariantes['opciones'] = [];
    if (usaColor) opciones.push({ nombre: 'Color', valores: valores.Color });
    if (usaTalla) opciones.push({ nombre: 'Talla', valores: valores.Talla });
    if (filasGrupo.length) grupos.push({ modelo, opciones, filas: filasGrupo });
  }
  return { grupos, repetidas };
}
