/**
 * Datos de guías anteriores que el formulario ofrece para no reescribirlos.
 *
 * GONBAQUI 16-11: cada guía tipeaba de nuevo el RUC del transportista y la
 * dirección del almacén (despachan desde SMP, no desde el domicilio fiscal).
 */
type GuiaPrevia = {
  sedeId: number | null;
  transportistaRuc: string | null;
  transportistaRazonSocial: string | null;
  transportistaMTC: string | null;
  partidaDireccion: string;
  partidaUbigeo: string;
  partidaCodigoEstablecimiento: string | null;
};

const MAX = 20;
const normalizar = (t: string) => t.trim().replace(/\s+/g, ' ').toUpperCase();

/** `guias` viene de la más reciente a la más antigua. */
export function armarSugerencias(guias: GuiaPrevia[], sedeId?: number | null) {
  const transportistas: { ruc: string; razonSocial: string; mtc: string; veces: number }[] = [];
  const porRuc = new Map<string, (typeof transportistas)[number]>();
  for (const g of guias) {
    const ruc = String(g.transportistaRuc || '').trim();
    if (!/^\d{11}$/.test(ruc)) continue;
    const previo = porRuc.get(ruc);
    if (previo) {
      previo.veces += 1;
      continue;
    }
    const t = {
      ruc,
      razonSocial: String(g.transportistaRazonSocial || '').trim(),
      mtc: String(g.transportistaMTC || '').trim(),
      veces: 1,
    };
    porRuc.set(ruc, t);
    transportistas.push(t);
  }

  const partidas: {
    direccion: string;
    ubigeo: string;
    codigoEstablecimiento: string;
    deEstaSede: boolean;
    veces: number;
  }[] = [];
  const vistas = new Map<string, (typeof partidas)[number]>();
  for (const g of guias) {
    const direccion = String(g.partidaDireccion || '').trim();
    const ubigeo = String(g.partidaUbigeo || '').trim();
    if (!direccion || !ubigeo) continue;
    const clave = `${ubigeo}|${normalizar(direccion)}`;
    const deEstaSede = sedeId != null && g.sedeId === sedeId;
    const previa = vistas.get(clave);
    if (previa) {
      previa.veces += 1;
      previa.deEstaSede ||= deEstaSede;
      continue;
    }
    const p = {
      direccion,
      ubigeo,
      codigoEstablecimiento: String(g.partidaCodigoEstablecimiento || '').trim() || '0000',
      deEstaSede,
      veces: 1,
    };
    vistas.set(clave, p);
    partidas.push(p);
  }
  // Primero las de esta sede y, en cada grupo, la más usada; a igual uso, la más
  // reciente. El formulario propone la primera: GONBAQUI 17-11 despachó una vez
  // desde otro lado y la guía siguiente ya salía con esa dirección.
  partidas.sort((a, b) => Number(b.deEstaSede) - Number(a.deEstaSede) || b.veces - a.veces);

  return { transportistas: transportistas.slice(0, MAX), partidas: partidas.slice(0, MAX) };
}
