/**
 * Declaración jurada de Shalom Pro ("Usted declara enviar"). Shalom cambió las
 * opciones el 04-12: ya no existe "personal"; ahora son estas ocho, todas
 * "(Uso personal)". La usan la guía por Mathyu (código en inglés) y el Excel
 * de carga masiva (texto exacto de la lista de su plantilla
 * Formato-Pro-Masivo del 05-12-2026, columna DECLARACION JURADA).
 */
import type { DeclaracionMathyu } from './mathyu.client';

/** Texto exacto de la lista desplegable de la plantilla masiva. */
export const DECLARACION_PLANTILLA: Record<DeclaracionMathyu, string> = {
  documents: 'DOCUMENTOS (USO PERSONAL)',
  clothes: 'ROPA (USO PERSONAL)',
  appliances: 'ELECTRODOMÉSTICOS (USO PERSONAL)',
  shoes: 'CALZADO (USO PERSONAL)',
  parts: 'REPUESTOS (USO PERSONAL)',
  toys: 'JUGUETES (USO PERSONAL)',
  cosmetics: 'COSMÉTICOS / BISUTERÍA (USO PERSONAL)',
  tools: 'HERRAMIENTAS / FERRETERÍA (USO PERSONAL)',
};

/**
 * Se deduce de lo que describe el despacho; si nada calza va como ropa, que es
 * lo que Mathyu recomienda mandar por defecto.
 */
export function declaracionShalom(...textos: Array<string | null | undefined>): DeclaracionMathyu {
  const t = textos.map((v) => String(v ?? '').toLowerCase()).join(' ');
  if (/documento|sobre|papel/.test(t)) return 'documents';
  if (/zapat|calzado|sandalia|bota/.test(t)) return 'shoes';
  if (/repuesto|autoparte|pieza/.test(t)) return 'parts';
  if (/juguete|peluche/.test(t)) return 'toys';
  if (/cosm[eé]tic|maquillaje|bisuter|perfume|crema|joya/.test(t)) return 'cosmetics';
  if (/herramienta|ferreter|taladro|amoladora|cortadora/.test(t)) return 'tools';
  if (/electro|equipo|artefacto|\btv\b|laptop|celular/.test(t)) return 'appliances';
  return 'clothes';
}
