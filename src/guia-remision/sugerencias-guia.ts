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

  const partidas: { direccion: string; ubigeo: string; codigoEstablecimiento: string; deEstaSede: boolean }[] = [];
  const vistas = new Set<string>();
  for (const g of guias) {
    const direccion = String(g.partidaDireccion || '').trim();
    const ubigeo = String(g.partidaUbigeo || '').trim();
    if (!direccion || !ubigeo) continue;
    const clave = `${ubigeo}|${normalizar(direccion)}`;
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    partidas.push({
      direccion,
      ubigeo,
      codigoEstablecimiento: String(g.partidaCodigoEstablecimiento || '').trim() || '0000',
      deEstaSede: sedeId != null && g.sedeId === sedeId,
    });
  }
  // Orden estable: primero las de esta sede, cada grupo por uso más reciente.
  partidas.sort((a, b) => Number(b.deEstaSede) - Number(a.deEstaSede));

  return { transportistas: transportistas.slice(0, MAX), partidas: partidas.slice(0, MAX) };
}
