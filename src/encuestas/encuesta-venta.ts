/**
 * Encuestas de satisfacción (PUNTO FERRETERO, fase 4).
 *
 * Tras cada venta el cliente recibe un enlace, califica a su asesor y su
 * experiencia de compra (1 a 5) y, si quiere, deja un comentario.
 * Administración ve los resultados por asesor.
 *
 * Acá vive lo PURO, para probarlo sin base:
 *
 *  - qué venta se encuesta y cuándo (`decisionAutomatica`);
 *  - a nombre de qué asesor queda (`vendedorDeLaVenta`);
 *  - el texto del WhatsApp (`mensajeEncuesta`);
 *  - la única puerta de lo que escribe el cliente (`validarRespuesta`);
 *  - el resumen por asesor (`resumirEncuestas`).
 *
 * Reglas que no se negocian:
 *
 *  - Es opt-in (`Empresa.encuestaActiva`) y NUNCA se encuestan ventas
 *    anteriores a `encuestaDesde`, que se sella al activar.
 *  - Una encuesta por venta, y una por cadena: si la nota de venta ya se
 *    encuestó, su boleta no vuelve a preguntar.
 *  - El enlace es la única credencial (mismas reglas que
 *    `envio-despacho/acceso-repartidor.ts`) y lo que muestra no sirve para
 *    nada más: ni ids, ni montos, ni teléfono.
 */
import { BadRequestException } from '@nestjs/common';
import { randomBytes } from 'crypto';

/** NV, factura y boleta. No NP, COT, OT ni notas de crédito: no son ventas cerradas. */
export const TIPOS_ENCUESTABLES = ['NV', '01', '03'];
/** Una venta anulada o rechazada no se encuesta. */
export const ESTADOS_NO_ENCUESTABLES = ['ANULADO', 'RECHAZADO'];

/** El enlace vence a los 30 días. */
export const VIGENCIA_ENCUESTA_MS = 30 * 24 * 60 * 60 * 1000;
/** El envío automático solo mira ventas de los últimos 3 días. */
export const VENTANA_ENVIO_MS = 3 * 24 * 60 * 60 * 1000;
/** Sin despacho: se pregunta una hora después de vender, no en la caja. */
export const ESPERA_SIN_DESPACHO_MS = 60 * 60 * 1000;
/** Tope por empresa en cada corrida: el número por QR no es para masivos. */
export const MAX_ENVIOS_POR_CORRIDA = 10;
export const MAX_COMENTARIO = 500;
/** Nota desde la que se avisa a administración. */
export const NOTA_BAJA = 2;

export type EnvioEstadoEncuesta = 'PENDIENTE' | 'ENVIADA' | 'MANUAL' | 'SIN_NUMERO' | 'ERROR';

/** 32 bytes de aleatorio real, en base64url porque viaja en un WhatsApp. */
export function nuevoTokenEncuesta(): string {
  return randomBytes(32).toString('base64url');
}

export function expiraEncuesta(ahora: Date = new Date()): Date {
  return new Date(ahora.getTime() + VIGENCIA_ENCUESTA_MS);
}

/** ¿El enlace sigue abierto? Sin fila y vencido son lo mismo para quien pregunta. */
export function encuestaVigente(
  e: { expiraEn: Date } | null | undefined,
  ahora: Date = new Date(),
): boolean {
  return !!e && e.expiraEn.getTime() > ahora.getTime();
}

interface ConEncuesta {
  encuesta?: { id: number } | null;
}

interface DespachoDeVenta {
  estado: string;
  celularDest?: string | null;
}

interface OrigenDeVenta extends ConEncuesta {
  usuarioId?: number | null;
  vendedorCampoId?: number | null;
  vendedorCampoNombre?: string | null;
  usuario?: { nombre: string | null } | null;
}

/** Lo que hace falta saber de una venta para decidir su encuesta. */
export interface VentaParaEncuesta extends ConEncuesta {
  tipoDoc: string;
  estadoEnvioSunat?: string | null;
  fechaEmision: Date;
  creadoEn: Date;
  usuarioId?: number | null;
  vendedorCampoId?: number | null;
  vendedorCampoNombre?: string | null;
  usuario?: { nombre: string | null } | null;
  cliente?: { nombre?: string | null; telefono?: string | null } | null;
  /** De dónde salió: la NP del asesor, o la NV de una boleta. */
  comprobanteOrigen?: OrigenDeVenta | null;
  /** Boleta/factura que junta varias notas: las demás notas. */
  origenesExtra?: Array<{ origen?: ConEncuesta | null }> | null;
  /** En qué formal terminó esta nota. */
  comprobantesDerivados?: Array<ConEncuesta & { estadoEnvioSunat?: string | null }> | null;
  consolidadoEn?: { formal?: (ConEncuesta & { estadoEnvioSunat?: string | null }) | null } | null;
  envioDespacho?: DespachoDeVenta | null;
  /** Viaja en el paquete de otra nota: manda el estado de ese despacho. */
  despachoAgrupado?: { despacho?: DespachoDeVenta | null } | null;
}

/**
 * El asesor al que se califica.
 *
 * `vendedorCampoId ?? origen.vendedorCampoId ?? origen.usuarioId ?? usuarioId`:
 * cuando administración convierte el pedido del asesor, el dueño de la venta
 * es el asesor, no quien apretó "convertir".
 */
export function vendedorDeLaVenta(
  v: Pick<
    VentaParaEncuesta,
    'usuarioId' | 'vendedorCampoId' | 'vendedorCampoNombre' | 'usuario' | 'comprobanteOrigen'
  >,
): { id: number | null; nombre: string | null } {
  const o = v.comprobanteOrigen;
  const limpio = (s?: string | null) => s?.trim() || null;
  if (v.vendedorCampoId != null) {
    return { id: v.vendedorCampoId, nombre: limpio(v.vendedorCampoNombre) };
  }
  if (o?.vendedorCampoId != null) {
    return { id: o.vendedorCampoId, nombre: limpio(o.vendedorCampoNombre) };
  }
  if (o?.usuarioId != null) {
    return { id: o.usuarioId, nombre: limpio(o.usuario?.nombre) };
  }
  return { id: v.usuarioId ?? null, nombre: limpio(v.usuario?.nombre) };
}

/** Celular peruano de 9 dígitos, o null. */
export function celularValido(telefono: unknown): string | null {
  const d = String(telefono ?? '').replace(/\D/g, '').slice(-9);
  return /^9\d{8}$/.test(d) ? d : null;
}

const despachoDe = (v: VentaParaEncuesta): DespachoDeVenta | null =>
  v.envioDespacho ?? v.despachoAgrupado?.despacho ?? null;

/** El celular al que se manda: el del destinatario del envío y, si no, el del cliente. */
export function telefonoDeLaVenta(v: VentaParaEncuesta): string | null {
  return celularValido(v.envioDespacho?.celularDest) ?? celularValido(v.cliente?.telefono);
}

/**
 * La encuesta que ya existe en la cadena de la venta (la propia, la de su
 * origen o la del formal en que terminó), o null. Una sola por cadena.
 */
export function encuestaDeLaCadena(v: VentaParaEncuesta): number | null {
  return (
    v.encuesta?.id ??
    v.comprobanteOrigen?.encuesta?.id ??
    v.origenesExtra?.find((x) => x.origen?.encuesta)?.origen?.encuesta?.id ??
    v.comprobantesDerivados?.find((d) => d.encuesta)?.encuesta?.id ??
    v.consolidadoEn?.formal?.encuesta?.id ??
    null
  );
}

/** Por qué esta venta no admite encuesta, o null si se puede. */
export function motivoNoEncuestable(
  v: Pick<VentaParaEncuesta, 'tipoDoc' | 'estadoEnvioSunat'>,
): string | null {
  if (!TIPOS_ENCUESTABLES.includes(v.tipoDoc)) {
    return 'La encuesta es solo para notas de venta, boletas y facturas.';
  }
  if (ESTADOS_NO_ENCUESTABLES.includes(String(v.estadoEnvioSunat ?? ''))) {
    return 'Esta venta está anulada: no se le manda encuesta.';
  }
  return null;
}

/** ¿La nota ya terminó en una boleta/factura vigente? Entonces pregunta el formal. */
const yaConvertida = (v: VentaParaEncuesta): boolean =>
  !!v.comprobantesDerivados?.some(
    (d) => !ESTADOS_NO_ENCUESTABLES.includes(String(d.estadoEnvioSunat ?? '')),
  ) ||
  (!!v.consolidadoEn?.formal &&
    !ESTADOS_NO_ENCUESTABLES.includes(String(v.consolidadoEn.formal.estadoEnvioSunat ?? '')));

export type DecisionEncuesta = 'ENVIAR' | 'ESPERAR' | 'SIN_NUMERO' | 'NO';

/**
 * Qué hace el envío automático con una venta.
 *
 *  - `NO`: no cuenta (tipo, anulada, anterior a `desde`, vieja, ya encuestada
 *    en su cadena, o nota que ya se facturó).
 *  - `ESPERAR`: tiene despacho y todavía no se entregó, o no tiene despacho y
 *    no pasó la hora.
 *  - `SIN_NUMERO`: está lista pero no hay un celular que sirva.
 *  - `ENVIAR`.
 *
 * "Anterior a `desde`" se mide con las DOS fechas: `fechaEmision` convive con
 * dos formas (hora real y día a secas) y una venta se puede fechar hacia
 * atrás, así que tiene que haber sido emitida Y registrada después de activar.
 * El tiempo transcurrido se mide con `creadoEn`, que no se puede fechar.
 */
export function decisionAutomatica(
  v: VentaParaEncuesta,
  o: { desde: Date | null | undefined; ahora?: Date },
): DecisionEncuesta {
  const ahora = o.ahora ?? new Date();
  if (!o.desde) return 'NO';
  if (motivoNoEncuestable(v)) return 'NO';
  const desde = o.desde.getTime();
  if (v.fechaEmision.getTime() < desde || v.creadoEn.getTime() < desde) return 'NO';
  if (v.creadoEn.getTime() < ahora.getTime() - VENTANA_ENVIO_MS) return 'NO';
  if (encuestaDeLaCadena(v) != null) return 'NO';
  if (yaConvertida(v)) return 'NO';

  const despacho = despachoDe(v);
  if (despacho) {
    if (despacho.estado === 'DEVUELTO') return 'NO';
    if (despacho.estado !== 'ENTREGADO') return 'ESPERAR';
  } else if (v.creadoEn.getTime() > ahora.getTime() - ESPERA_SIN_DESPACHO_MS) {
    return 'ESPERAR';
  }
  return telefonoDeLaVenta(v) ? 'ENVIAR' : 'SIN_NUMERO';
}

/** "NV01-00000012". */
export const referenciaDe = (c: { serie: string; correlativo: number }): string =>
  `${c.serie}-${String(c.correlativo).padStart(8, '0')}`;

/** Primer nombre para saludar; '' si es el cliente genérico ("CLIENTES VARIOS"). */
export function primerNombre(nombre: string | null | undefined): string {
  const limpio = String(nombre ?? '').trim();
  if (!limpio || /^clientes?\b/i.test(limpio) || /^p[uú]blico\b/i.test(limpio)) return '';
  const p = limpio.split(/\s+/)[0];
  // Razón social o un número: no es un nombre de pila.
  if (!/^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{2,}$/.test(p)) return '';
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}

export const MENSAJE_ENCUESTA_POR_DEFECTO = [
  'Hola {{nombre}} 👋 Gracias por tu compra en *{{empresa}}*.',
  '',
  '¿Nos ayudas con 2 preguntas sobre la atención de {{asesor}}? Es menos de un minuto:',
  '{{enlace}}',
].join('\n');

export const MAX_MENSAJE_ENCUESTA = 600;

export interface VariablesMensaje {
  nombre?: string | null;
  empresa?: string | null;
  asesor?: string | null;
  enlace: string;
}

/**
 * El WhatsApp de la encuesta, con las variables puestas.
 *
 * Si el negocio escribió su texto y se olvidó de `{{enlace}}`, el enlace va
 * igual al final: un mensaje de encuesta sin enlace no sirve de nada.
 */
export function mensajeEncuesta(plantilla: string | null | undefined, v: VariablesMensaje): string {
  const base = plantilla?.trim() || MENSAJE_ENCUESTA_POR_DEFECTO;
  const valores: Record<string, string> = {
    nombre: primerNombre(v.nombre),
    empresa: v.empresa?.trim() || 'la tienda',
    asesor: v.asesor?.trim() || 'nuestro equipo',
    enlace: v.enlace,
  };
  // "S.A.C." seguido del punto de la frase ("en *{{empresa}}*.") salía "S.A.C..":
  // si la plantilla ya pone un punto justo después, el del nombre se quita.
  let texto = base.replace(
    /\{\{\s*(nombre|empresa|asesor|enlace)\s*\}\}([*_~]?\.)?/gi,
    (_m, k: string, puntoDespues?: string) => {
      const valor = valores[k.toLowerCase()];
      if (!puntoDespues) return valor;
      return `${k.toLowerCase() === 'enlace' ? valor : valor.replace(/\.+$/, '')}${puntoDespues}`;
    },
  );
  if (!/\{\{\s*enlace\s*\}\}/i.test(base)) texto = `${texto.trimEnd()}\n${v.enlace}`;
  // Sin nombre de pila queda "Hola  👋" o "Hola ,": se limpia el hueco.
  return texto
    .replace(/[ \t]+([,.!:;])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

/** Texto propio del negocio, limpio; null = usar el de fábrica. */
export function normalizarMensajeConfig(valor: unknown): string | null {
  if (valor === null || valor === undefined) return null;
  if (typeof valor !== 'string') throw new BadRequestException('El mensaje no es válido.');
  const texto = valor.replace(/\r\n/g, '\n').trim();
  if (!texto || texto === MENSAJE_ENCUESTA_POR_DEFECTO) return null;
  if (texto.length > MAX_MENSAJE_ENCUESTA) {
    throw new BadRequestException(`El mensaje no puede pasar de ${MAX_MENSAJE_ENCUESTA} caracteres.`);
  }
  return texto;
}

/** Lo que manda la página pública. Todo llega como texto suelto. */
export interface RespuestaEntrada {
  notaAsesor?: unknown;
  notaExperiencia?: unknown;
  comentario?: unknown;
}

const nota = (valor: unknown, mensaje: string): number => {
  // Solo número o texto de un dígito: `true`, `[3]` o `"3.0"` no son una nota.
  const n =
    typeof valor === 'number'
      ? valor
      : typeof valor === 'string' && /^[1-5]$/.test(valor.trim())
        ? Number(valor.trim())
        : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new BadRequestException(mensaje);
  return n;
};

/**
 * Valida lo que escribió el cliente.
 *
 * Es la única puerta: el endpoint es público, así que nada de lo que llega se
 * guarda sin pasar por acá.
 */
export function validarRespuesta(entrada: RespuestaEntrada | null | undefined): {
  notaAsesor: number;
  notaExperiencia: number;
  comentario: string | null;
} {
  const e = entrada && typeof entrada === 'object' ? entrada : {};
  const notaAsesor = nota(e.notaAsesor, 'Califica a tu asesor con 1 a 5 estrellas.');
  const notaExperiencia = nota(
    e.notaExperiencia,
    'Califica tu experiencia de compra con 1 a 5 estrellas.',
  );
  let comentario: string | null = null;
  if (e.comentario !== undefined && e.comentario !== null && e.comentario !== '') {
    if (typeof e.comentario !== 'string') {
      throw new BadRequestException('El comentario no es válido.');
    }
    // Sin caracteres de control (salvo el salto de línea): va a un Excel y a un aviso.
    const texto = e.comentario
      .replace(/\r\n?/g, '\n')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (texto.length > MAX_COMENTARIO) {
      throw new BadRequestException(
        `El comentario no puede pasar de ${MAX_COMENTARIO} caracteres.`,
      );
    }
    comentario = texto || null;
  }
  return { notaAsesor, notaExperiencia, comentario };
}

/** ¿Hay que avisar a administración? Nota ≤ 2 en cualquiera de las dos. */
export const esRespuestaBaja = (r: {
  notaAsesor?: number | null;
  notaExperiencia?: number | null;
}): boolean =>
  (r.notaAsesor != null && r.notaAsesor <= NOTA_BAJA) ||
  (r.notaExperiencia != null && r.notaExperiencia <= NOTA_BAJA);

export interface FilaResumen {
  vendedorId: number | null;
  vendedorNombre: string | null;
  envioEstado: string;
  notaAsesor: number | null;
  notaExperiencia: number | null;
  respondidaEn: Date | null;
}

export interface ResumenVendedor {
  vendedorId: number | null;
  nombre: string;
  enviadas: number;
  respondidas: number;
  promedioAsesor: number | null;
  promedioExperiencia: number | null;
  bajas: number;
}

export interface ResumenEncuestas {
  enviadas: number;
  respondidas: number;
  /** 0 a 100, con un decimal. */
  tasaRespuesta: number;
  promedioAsesor: number | null;
  promedioExperiencia: number | null;
  porVendedor: ResumenVendedor[];
}

const promedio = (suma: number, n: number): number | null =>
  n ? Math.round((suma / n) * 100) / 100 : null;

/**
 * "Enviada" = le llegó al cliente: salió sola (ENVIADA), se mandó a mano
 * (MANUAL) o igual la respondió. Las que fallaron o no tenían número no
 * cuentan: bajarían la tasa de respuesta de un asesor por algo que no es suyo.
 */
const cuentaComoEnviada = (f: FilaResumen): boolean =>
  f.envioEstado === 'ENVIADA' || f.envioEstado === 'MANUAL' || f.respondidaEn != null;

/** Totales y tabla por asesor, ordenada por quién tiene más respuestas. */
export function resumirEncuestas(filas: FilaResumen[]): ResumenEncuestas {
  type Acum = ResumenVendedor & { sumaAsesor: number; sumaExperiencia: number };
  const porVendedor = new Map<string, Acum>();
  const total = { enviadas: 0, respondidas: 0, sumaAsesor: 0, sumaExperiencia: 0 };

  for (const f of filas) {
    if (!cuentaComoEnviada(f)) continue;
    const clave = f.vendedorId != null ? `id:${f.vendedorId}` : 'sin';
    let a = porVendedor.get(clave);
    if (!a) {
      a = {
        vendedorId: f.vendedorId,
        nombre: f.vendedorId != null ? f.vendedorNombre?.trim() || 'Sin nombre' : 'Sin asesor',
        enviadas: 0,
        respondidas: 0,
        promedioAsesor: null,
        promedioExperiencia: null,
        bajas: 0,
        sumaAsesor: 0,
        sumaExperiencia: 0,
      };
      porVendedor.set(clave, a);
    }
    // El nombre se copia al crear la encuesta: si alguna fila lo trae, sirve.
    if (a.nombre === 'Sin nombre' && f.vendedorNombre?.trim()) a.nombre = f.vendedorNombre.trim();
    a.enviadas += 1;
    total.enviadas += 1;
    if (f.respondidaEn != null && f.notaAsesor != null && f.notaExperiencia != null) {
      a.respondidas += 1;
      a.sumaAsesor += f.notaAsesor;
      a.sumaExperiencia += f.notaExperiencia;
      if (esRespuestaBaja(f)) a.bajas += 1;
      total.respondidas += 1;
      total.sumaAsesor += f.notaAsesor;
      total.sumaExperiencia += f.notaExperiencia;
    }
  }

  return {
    enviadas: total.enviadas,
    respondidas: total.respondidas,
    tasaRespuesta: total.enviadas
      ? Math.round((total.respondidas / total.enviadas) * 1000) / 10
      : 0,
    promedioAsesor: promedio(total.sumaAsesor, total.respondidas),
    promedioExperiencia: promedio(total.sumaExperiencia, total.respondidas),
    porVendedor: [...porVendedor.values()]
      .map(({ sumaAsesor, sumaExperiencia, ...v }) => ({
        ...v,
        promedioAsesor: promedio(sumaAsesor, v.respondidas),
        promedioExperiencia: promedio(sumaExperiencia, v.respondidas),
      }))
      .sort(
        (a, b) =>
          b.respondidas - a.respondidas ||
          b.enviadas - a.enviadas ||
          a.nombre.localeCompare(b.nombre, 'es'),
      ),
  };
}

/** Día de calendario en Lima ("2026-11-28") → inicio y fin de ese día. */
export function rangoDeFechas(
  desde?: string | null,
  hasta?: string | null,
): { gte?: Date; lte?: Date } {
  const dia = (s: string | null | undefined, fin: boolean): Date | undefined => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? '').trim());
    if (!m) return undefined;
    const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${fin ? '23:59:59.999' : '00:00:00.000'}-05:00`);
    return Number.isNaN(d.getTime()) ? undefined : d;
  };
  const gte = dia(desde, false);
  const lte = dia(hasta, true);
  return { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) };
}

/**
 * Dónde vive la página pública. El enlace sale en un WhatsApp, así que tiene
 * que ser el dominio de la marca con la que trabaja el negocio.
 */
export function urlBaseEncuesta(
  _empresa?: { brand?: string | null } | null,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const base = env.APP_WEB_URL || env.FRONTEND_URL || 'https://app.vendify.pe';
  return base.replace(/\/+$/, '');
}

export const urlEncuesta = (base: string, token: string): string =>
  `${base.replace(/\/+$/, '')}/encuesta/${token}`;
