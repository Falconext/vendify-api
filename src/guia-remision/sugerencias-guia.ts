/**
 * Datos de guías anteriores que el formulario ofrece para no reescribirlos.
 *
 * GONBAQUI 16-11: cada guía tipeaba de nuevo el RUC del transportista y la
 * dirección del almacén (despachan desde SMP, no desde el domicilio fiscal).
 * 19-11: lo mismo con el vehículo y el conductor del transporte privado (placa,
 * TUC, DNI, nombres, licencia), escritos completos en cada guía de última hora.
 */
import { normalizarPlaca, PLACA_VALIDA } from './placa-guia';
type GuiaPrevia = {
  sedeId: number | null;
  transportistaRuc: string | null;
  transportistaRazonSocial: string | null;
  transportistaMTC: string | null;
  partidaDireccion: string;
  partidaUbigeo: string;
  partidaCodigoEstablecimiento: string | null;
  llegadaDireccion?: string | null;
  llegadaUbigeo?: string | null;
  llegadaCodigoEstablecimiento?: string | null;
  destinatarioNumDoc?: string | null;
  vehiculoPlaca?: string | null;
  vehiculoAutorizacion?: string | null;
  vehiculoNroAutorizacion?: string | null;
  vehiculoEntidadEmisora?: string | null;
  vehiculosSecundarios?: unknown;
  conductorTipoDoc?: string | null;
  conductorNumDoc?: string | null;
  conductorNombre?: string | null;
  conductorApellidos?: string | null;
  conductorLicencia?: string | null;
  conductoresSecundarios?: unknown;
};

/** Registrados en el módulo de Logística: entran después de los usados en guías. */
export type Flota = {
  vehiculos: { placa: string; marca?: string | null; modelo?: string | null }[];
  conductores: { dni?: string | null; nombre: string; apellido: string; nroLicencia?: string | null }[];
};

export type VehiculoSugerido = {
  placa: string;
  autorizacion: string;
  nroAutorizacion: string;
  entidadEmisora: string;
  descripcion: string;
  /** DNI del conductor con el que más salió, para proponerlo junto al vehículo. */
  conductorHabitual: string;
  veces: number;
};

export type ConductorSugerido = {
  tipoDoc: string;
  numDoc: string;
  nombres: string;
  apellidos: string;
  licencia: string;
  veces: number;
};

const MAX = 20;
const normalizar = (t: string) => t.trim().replace(/\s+/g, ' ').toUpperCase();
const texto = (t: unknown) => String(t ?? '').trim();
/** Placa como la guarda SUNAT: sin guion ni espacios ("ABC-123" = "ABC123"). */
const placaDe = (t: unknown) => normalizarPlaca(t);
const lista = (v: unknown): any[] => (Array.isArray(v) ? v : []);

function armarFlota(guias: GuiaPrevia[], flota?: Flota) {
  const vehiculos: VehiculoSugerido[] = [];
  const porPlaca = new Map<string, VehiculoSugerido & { conductores: Map<string, number> }>();
  const sumarVehiculo = (v: Partial<VehiculoSugerido> & { placa: string }, conductor?: string) => {
    const placa = placaDe(v.placa);
    // Solo placas que SUNAT acepta (6 a 8): sugerir una corta daría el 2567.
    if (!PLACA_VALIDA.test(placa)) return;
    let previo = porPlaca.get(placa);
    if (!previo) {
      previo = {
        placa, autorizacion: '', nroAutorizacion: '', entidadEmisora: '', descripcion: '',
        conductorHabitual: '', veces: 0, conductores: new Map(),
      };
      porPlaca.set(placa, previo);
      vehiculos.push(previo);
    }
    previo.veces += v.veces ?? 1;
    // El dato más reciente gana: `guias` viene de la más nueva a la más antigua.
    previo.autorizacion ||= texto(v.autorizacion).toUpperCase();
    previo.nroAutorizacion ||= texto(v.nroAutorizacion);
    previo.entidadEmisora ||= texto(v.entidadEmisora);
    previo.descripcion ||= texto(v.descripcion);
    if (conductor) previo.conductores.set(conductor, (previo.conductores.get(conductor) ?? 0) + 1);
  };

  const conductores: ConductorSugerido[] = [];
  const porDoc = new Map<string, ConductorSugerido>();
  const sumarConductor = (c: Partial<ConductorSugerido> & { numDoc: string }, veces = 1) => {
    const numDoc = texto(c.numDoc).toUpperCase();
    if (numDoc.length < 8) return;
    const previo = porDoc.get(numDoc);
    if (previo) {
      previo.veces += veces;
      previo.nombres ||= texto(c.nombres).toUpperCase();
      previo.apellidos ||= texto(c.apellidos).toUpperCase();
      previo.licencia ||= texto(c.licencia).toUpperCase();
      return;
    }
    const n: ConductorSugerido = {
      tipoDoc: texto(c.tipoDoc) || '1', numDoc,
      nombres: texto(c.nombres).toUpperCase(), apellidos: texto(c.apellidos).toUpperCase(),
      licencia: texto(c.licencia).toUpperCase(), veces,
    };
    porDoc.set(numDoc, n);
    conductores.push(n);
  };

  for (const g of guias) {
    const dni = texto(g.conductorNumDoc).toUpperCase();
    sumarVehiculo({
      placa: texto(g.vehiculoPlaca), autorizacion: texto(g.vehiculoAutorizacion),
      nroAutorizacion: texto(g.vehiculoNroAutorizacion), entidadEmisora: texto(g.vehiculoEntidadEmisora),
    }, dni.length >= 8 ? dni : undefined);
    for (const v of lista(g.vehiculosSecundarios)) sumarVehiculo({ placa: texto(v?.placa), autorizacion: texto(v?.tuce) });
    sumarConductor({
      tipoDoc: texto(g.conductorTipoDoc), numDoc: dni, nombres: texto(g.conductorNombre),
      apellidos: texto(g.conductorApellidos), licencia: texto(g.conductorLicencia),
    });
    for (const c of lista(g.conductoresSecundarios)) {
      sumarConductor({ tipoDoc: texto(c?.tipoDoc), numDoc: texto(c?.numDoc), nombres: texto(c?.nombres), apellidos: texto(c?.apellidos), licencia: texto(c?.licencia) });
    }
  }
  // Los de Logística cuentan 0 usos: van detrás de los ya usados en guías.
  for (const v of flota?.vehiculos ?? []) {
    sumarVehiculo({ placa: v.placa, descripcion: [v.marca, v.modelo].map(texto).filter(Boolean).join(' '), veces: 0 });
  }
  for (const c of flota?.conductores ?? []) {
    sumarConductor({ numDoc: texto(c.dni), nombres: c.nombre, apellidos: c.apellido, licencia: texto(c.nroLicencia) }, 0);
  }

  for (const v of porPlaca.values()) {
    let mejor = '';
    let usos = 0;
    for (const [dni, n] of v.conductores) if (n > usos) { mejor = dni; usos = n; }
    v.conductorHabitual = mejor;
  }
  // El más usado primero; a igual uso, el más reciente (orden de llegada).
  const porUso = <T extends { veces: number }>(xs: T[]) => xs
    .map((x, i) => ({ x, i }))
    .sort((a, b) => b.x.veces - a.x.veces || a.i - b.i)
    .map(({ x }) => x);
  return {
    vehiculos: porUso(vehiculos).slice(0, MAX).map(({ conductores: _c, ...v }: any) => v as VehiculoSugerido),
    conductores: porUso(conductores).slice(0, MAX),
  };
}

/** `guias` viene de la más reciente a la más antigua. */
export function armarSugerencias(guias: GuiaPrevia[], sedeId?: number | null, flota?: Flota) {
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

  return {
    transportistas: transportistas.slice(0, MAX),
    partidas: partidas.slice(0, MAX),
    llegadas: armarLlegadas(guias),
    ...armarFlota(guias, flota),
  };
}

/**
 * Puntos de llegada ya usados, para elegirlos en vez de escribirlos (pedido
 * 22-11: el mismo destino, p. ej. "COLEGIO SR DE LOS MILAGROS", se repite).
 * Cada uno lleva los documentos de los destinatarios que lo usaron: el
 * formulario muestra primero los del destinatario elegido.
 */
export function armarLlegadas(guias: GuiaPrevia[]) {
  const llegadas: {
    direccion: string;
    ubigeo: string;
    codigoEstablecimiento: string;
    destinatarios: string[];
    veces: number;
  }[] = [];
  const vistas = new Map<string, (typeof llegadas)[number]>();
  for (const g of guias) {
    const direccion = texto(g.llegadaDireccion);
    const ubigeo = texto(g.llegadaUbigeo);
    if (!direccion || !/^\d{6}$/.test(ubigeo)) continue;
    const doc = texto(g.destinatarioNumDoc);
    const clave = `${ubigeo}|${normalizar(direccion)}`;
    const previa = vistas.get(clave);
    if (previa) {
      previa.veces += 1;
      if (doc && !previa.destinatarios.includes(doc)) previa.destinatarios.push(doc);
      continue;
    }
    const l = {
      direccion,
      ubigeo,
      codigoEstablecimiento: texto(g.llegadaCodigoEstablecimiento),
      destinatarios: doc ? [doc] : [],
      veces: 1,
    };
    vistas.set(clave, l);
    llegadas.push(l);
  }
  // La más usada primero; a igual uso, la más reciente (las guías vienen de la más nueva).
  llegadas.sort((a, b) => b.veces - a.veces);
  return llegadas.slice(0, MAX);
}
