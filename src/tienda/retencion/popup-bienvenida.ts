/**
 * Configuración del popup de bienvenida. Vive en `diseno.popupBienvenida`
 * (el mismo JSON de la tienda que guarda el editor) y se sanea igual en el
 * servidor y en la tienda: un valor raro nunca rompe la página.
 */
export const PAGINAS_POPUP = ['inicio', 'catalogo', 'producto', 'otras'] as const;
export type PaginaPopup = (typeof PAGINAS_POPUP)[number];
export type ModoCuponPopup = 'NINGUNO' | 'EXISTENTE' | 'UNICO';
export type CampoPopup = 'EMAIL' | 'CELULAR' | 'AMBOS';

export interface PopupBienvenida {
  activo: boolean;
  titulo: string;
  texto: string;
  imagenUrl: string | null;
  disparador: 'RETRASO' | 'SALIDA';
  retrasoSeg: number;
  /** Días antes de volver a mostrarlo a quien lo cerró. */
  frecuenciaDias: number;
  soloNuevos: boolean;
  paginas: PaginaPopup[];
  pedir: CampoPopup;
  cuponModo: ModoCuponPopup;
  cuponId: number | null;
}

export const POPUP_DEFECTO: PopupBienvenida = {
  activo: false,
  titulo: 'Únete a nuestra comunidad',
  texto: 'Déjanos tu correo y entérate primero de novedades y ofertas.',
  imagenUrl: null,
  disparador: 'RETRASO',
  retrasoSeg: 8,
  frecuenciaDias: 7,
  soloNuevos: true,
  paginas: ['inicio', 'catalogo', 'producto'],
  pedir: 'EMAIL',
  cuponModo: 'NINGUNO',
  cuponId: null,
};

const entre = (v: unknown, min: number, max: number, def: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
};
const texto = (v: unknown, max: number, def: string) => (typeof v === 'string' ? v.trim().slice(0, max) : def);

export function leerPopup(diseno: unknown): PopupBienvenida {
  const crudo = (diseno as { popupBienvenida?: unknown } | null)?.popupBienvenida;
  if (!crudo || typeof crudo !== 'object' || Array.isArray(crudo)) return { ...POPUP_DEFECTO };
  const p = crudo as Record<string, unknown>;
  const paginas = Array.isArray(p.paginas)
    ? (p.paginas.filter((x) => (PAGINAS_POPUP as readonly unknown[]).includes(x)) as PaginaPopup[])
    : POPUP_DEFECTO.paginas;
  const img = typeof p.imagenUrl === 'string' && /^https?:\/\//i.test(p.imagenUrl) ? p.imagenUrl.slice(0, 600) : null;
  const cuponId = Number(p.cuponId);
  const modo: ModoCuponPopup = p.cuponModo === 'EXISTENTE' || p.cuponModo === 'UNICO' ? p.cuponModo : 'NINGUNO';
  return {
    activo: p.activo === true,
    titulo: texto(p.titulo, 80, POPUP_DEFECTO.titulo) || POPUP_DEFECTO.titulo,
    texto: texto(p.texto, 300, POPUP_DEFECTO.texto),
    imagenUrl: img,
    disparador: p.disparador === 'SALIDA' ? 'SALIDA' : 'RETRASO',
    retrasoSeg: entre(p.retrasoSeg, 0, 120, POPUP_DEFECTO.retrasoSeg),
    frecuenciaDias: entre(p.frecuenciaDias, 1, 365, POPUP_DEFECTO.frecuenciaDias),
    soloNuevos: p.soloNuevos !== false,
    paginas,
    pedir: p.pedir === 'CELULAR' || p.pedir === 'AMBOS' ? p.pedir : 'EMAIL',
    // Sin un cupón elegido no hay regalo: el popup solo invita a suscribirse.
    cuponModo: Number.isInteger(cuponId) && cuponId > 0 ? modo : 'NINGUNO',
    cuponId: Number.isInteger(cuponId) && cuponId > 0 && modo !== 'NINGUNO' ? cuponId : null,
  };
}
