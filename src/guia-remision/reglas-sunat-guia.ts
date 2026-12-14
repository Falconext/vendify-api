/**
 * Lo que una guía de remitente necesita para que SUNAT la acepte, según el
 * motivo y la modalidad de transporte.
 *
 * Devuelve la lista de lo que falta en palabras del empresario, para mostrarla
 * entera antes de emitir en vez de gastar el número en un rechazo de SUNAT y
 * enterarse de un error a la vez. El conductor del transporte privado sigue en
 * datos-conductor.ts; vehículo, TUC y conductor de la GRE-T, en el servicio.
 *
 * Vive aparte del servicio para poder probarse sin Prisma, y el formulario
 * (pos-web) tiene una copia igual.
 */
import { LICENCIA_VALIDA } from './datos-conductor';

export interface GuiaParaReglas {
  tipoGuia?: string | null;
  tipoTraslado?: string | null;
  modoTransporte?: string | null;
  remitenteRuc?: string | null;
  destinatarioTipoDoc?: string | null;
  destinatarioNumDoc?: string | null;
  destinatarioRazonSocial?: string | null;
  compradorNumDoc?: string | null;
  compradorRazonSocial?: string | null;
  transportistaRuc?: string | null;
  transportistaRazonSocial?: string | null;
  datosTransportista?: boolean | null;
  trasladoTotal?: boolean | null;
  transporteSubcontratado?: boolean | null;
  subcontratadorNumDoc?: string | null;
  subcontratadorRazonSocial?: string | null;
  pagadorFlete?: string | null;
  vehiculoPlaca?: string | null;
  conductorNumDoc?: string | null;
  conductorNombre?: string | null;
  conductorApellidos?: string | null;
  conductorLicencia?: string | null;
  partidaUbigeo?: string | null;
  partidaDireccion?: string | null;
  partidaCodigoEstablecimiento?: string | null;
  llegadaUbigeo?: string | null;
  llegadaDireccion?: string | null;
  llegadaCodigoEstablecimiento?: string | null;
  pesoTotal?: number | string | null;
  observaciones?: string | null;
  documentosRelacionados?: unknown;
  detalles?: Array<{ descripcion?: string | null; cantidad?: number | string | null }> | null;
}

const limpio = (v?: string | null) => String(v ?? '').trim();

/**
 * Motivos que SUNAT solo acepta con la DAM o la Declaración Simplificada:
 * sin ella rechaza con 3440 (08, 09) o 3493 (19). Probado en demo.ropa.
 */
const MOTIVOS_ADUANA = ['08', '09', '19'];
const DOCS_ADUANA = ['50', '52'];
/** Documentos con los que la GRE-T acepta "traslado total" (validador SUNAT). */
const DOCS_TRASLADO_TOTAL_GRET = ['01', '03', '04', '12', '48', '50', '52'];

const tieneDocAduana = (g: GuiaParaReglas) =>
  (Array.isArray(g.documentosRelacionados) ? (g.documentosRelacionados as any[]) : []).some(
    (d) => DOCS_ADUANA.includes(limpio(d?.tipo)) && limpio(d?.numero),
  );

/** GRE-T: subcontratación, pagador del flete y traslado total. */
function faltantesGuiaTransportista(g: GuiaParaReglas): string[] {
  const f: string[] = [];
  if (g.transporteSubcontratado) {
    const ruc = limpio(g.subcontratadorNumDoc);
    if (!/^\d{11}$/.test(ruc)) f.push('el RUC de la empresa que subcontrata (11 dígitos)');
    else if (ruc === limpio(g.remitenteRuc))
      f.push('una empresa que subcontrata distinta a la tuya');
    if (!limpio(g.subcontratadorRazonSocial)) f.push('la razón social de la empresa que subcontrata');
  } else if (g.pagadorFlete === 'SUBCONTRATADOR') {
    f.push('marcar "Transporte subcontratado": el flete solo lo paga un subcontratador si el traslado es subcontratado');
  }
  // En la GRE-T "traslado total" es llevar todo lo del documento relacionado
  // (factura, boleta, liquidación, ticket, DAM o DS): sin él no hay de qué.
  const docs = Array.isArray(g.documentosRelacionados) ? (g.documentosRelacionados as any[]) : [];
  if (g.trasladoTotal && !docs.some((d) => DOCS_TRASLADO_TOTAL_GRET.includes(limpio(d?.tipo)) && limpio(d?.numero)))
    f.push('el comprobante, la DAM o la DS en Documentos relacionados (marcaste "Traslado total")');
  return f;
}

export function faltantesGuiaSunat(g: GuiaParaReglas): string[] {
  if (g.tipoGuia === 'TRANSPORTISTA') return faltantesGuiaTransportista(g);
  const f: string[] = [];
  const motivo = limpio(g.tipoTraslado);

  // ── Destinatario ─────────────────────────────────────────────────────────
  const tipoDoc = limpio(g.destinatarioTipoDoc);
  const numDoc = limpio(g.destinatarioNumDoc);
  if (!numDoc) f.push('el documento del destinatario');
  else if (tipoDoc === '6' && !/^\d{11}$/.test(numDoc))
    f.push('un RUC del destinatario de 11 dígitos');
  else if (tipoDoc === '1' && !/^\d{8}$/.test(numDoc))
    f.push('un DNI del destinatario de 8 dígitos');
  if (!limpio(g.destinatarioRazonSocial)) f.push('el nombre o razón social del destinatario');

  // Recojo de bienes transformados: los bienes vuelven a tu empresa. Con otro
  // destinatario SUNAT rechaza con 2554 (probado en demo.ropa, T001-22).
  if (motivo === '07' && numDoc && limpio(g.remitenteRuc) && numDoc !== limpio(g.remitenteRuc))
    f.push('que el destinatario sea tu propia empresa: en "recojo de bienes transformados" los bienes vuelven a ti');

  // ── Ruta ─────────────────────────────────────────────────────────────────
  for (const [punto, ubigeo, direccion, codigo] of [
    ['partida', g.partidaUbigeo, g.partidaDireccion, g.partidaCodigoEstablecimiento],
    ['llegada', g.llegadaUbigeo, g.llegadaDireccion, g.llegadaCodigoEstablecimiento],
  ] as const) {
    if (!/^\d{6}$/.test(limpio(ubigeo))) f.push(`el ubigeo del punto de ${punto}`);
    if (limpio(direccion).length < 3) f.push(`la dirección del punto de ${punto}`);
    const cod = limpio(codigo);
    if (cod && !/^\d{4}$/.test(cod))
      f.push(`un código de establecimiento de ${punto} de 4 dígitos (0000 es el domicilio fiscal)`);
  }

  // ── Carga ────────────────────────────────────────────────────────────────
  if (!(Number(g.pesoTotal) > 0)) f.push('el peso bruto total');
  const detalles = Array.isArray(g.detalles) ? g.detalles : [];
  if (!detalles.length) f.push('al menos un bien a trasladar');
  else if (detalles.some((d) => !limpio(d?.descripcion) || !(Number(d?.cantidad) > 0)))
    f.push('descripción y cantidad mayor a 0 en todos los bienes');

  // ── Aduana ───────────────────────────────────────────────────────────────
  if (MOTIVOS_ADUANA.includes(motivo) && !tieneDocAduana(g))
    f.push('la DAM o la Declaración Simplificada en Documentos relacionados (importación, exportación y mercancía extranjera la exigen)');
  if (g.trasladoTotal && !MOTIVOS_ADUANA.includes(motivo))
    f.push('quitar "Traslado total (DAM o DS)": solo aplica con DAM o DS (importación, exportación o mercancía extranjera)');

  // ── Transporte público ───────────────────────────────────────────────────
  if (g.modoTransporte === '01') {
    const ruc = limpio(g.transportistaRuc);
    if (!/^\d{11}$/.test(ruc)) f.push('el RUC del transportista (11 dígitos)');
    else if (ruc === limpio(g.remitenteRuc))
      f.push('un transportista distinto a tu empresa: si trasladas tú mismo, usa Transporte privado');
    if (!limpio(g.transportistaRazonSocial)) f.push('la razón social del transportista');

    // Con "Datos del transportista" el remitente declara el vehículo y el
    // conductor que pone el transportista: SUNAT los pide completos.
    if (g.datosTransportista) {
      const falta: string[] = [];
      if (!limpio(g.vehiculoPlaca)) falta.push('placa');
      if (!limpio(g.conductorNumDoc)) falta.push('DNI del conductor');
      if (!limpio(g.conductorNombre)) falta.push('nombres del conductor');
      if (!limpio(g.conductorApellidos)) falta.push('apellidos del conductor');
      if (!limpio(g.conductorLicencia)) falta.push('licencia del conductor');
      else if (!LICENCIA_VALIDA.test(limpio(g.conductorLicencia).toUpperCase()))
        falta.push('licencia del conductor de 9 o 10 letras y números');
      if (falta.length)
        f.push(`del vehículo del transportista (marcaste "Datos del transportista"): ${falta.join(', ')}`);
    }
  } else if (g.datosTransportista) {
    f.push('quitar "Datos del transportista": solo aplica a transporte público');
  }

  return f;
}

/** Mensaje único con todo lo que falta, o null si la guía está completa. */
export function mensajeFaltantesGuia(g: GuiaParaReglas): string | null {
  const f = faltantesGuiaSunat(g);
  if (!f.length) return null;
  return `Antes de enviar a SUNAT falta: ${f.join('; ')}.`;
}
