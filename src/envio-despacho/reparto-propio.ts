/**
 * Reparto propio (PUNTO FERRETERO, fase 3) — las reglas, sin base de datos.
 *
 * Reparto propio = despacho con `transportista === 'PROPIOS'`. Hay dos
 * personas nuevas en la historia:
 *
 *  - El JEFE de reparto (admin o usuario con `jefeReparto`): ve el día
 *    completo, asigna pedidos a los motorizados, reprograma y confirma que
 *    recibió el dinero de los contraentrega.
 *  - El MOTORIZADO: entra con su usuario (ligado a un `Repartidor`) o con el
 *    enlace de siempre. Marca que salió, que entregó o que NO pudo entregar, y
 *    declara lo que cobró.
 *
 * Todo es opt-in: una empresa que no marca a nadie como jefe ni motorizado no
 * ve ningún cambio.
 *
 * Aquí viven las decisiones que no deben divergir entre el panel del jefe, el
 * panel del motorizado y el enlace público: qué situación tiene un pedido,
 * qué puede marcar el motorizado, por qué no se entregó y cuánto se cobra.
 */

export const TRANSPORTISTA_PROPIO = 'PROPIOS';

// ───────────────────────────── Quién es quién ─────────────────────────────

export interface UsuarioDeReparto {
  rol?: string | null;
  empresaId?: number | null;
  jefeReparto?: boolean | null;
  repartidorId?: number | null;
}

const rolDe = (user?: UsuarioDeReparto | null) =>
  String(user?.rol ?? '').toUpperCase();

/** Ve el panel del jefe y asigna: el admin, o quien el admin marcó como jefe. */
export function esJefeDeReparto(user?: UsuarioDeReparto | null): boolean {
  const rol = rolDe(user);
  if (rol === 'ADMIN_EMPRESA' || rol === 'ADMIN_SISTEMA') return true;
  return rol === 'USUARIO_EMPRESA' && !!user?.jefeReparto;
}

/** Tiene un repartidor ligado: puede usar "Mis entregas". */
export function esMotorizado(user?: UsuarioDeReparto | null): boolean {
  return Number(user?.repartidorId) > 0;
}

// ───────────────────────────── Situación ─────────────────────────────

export const SITUACIONES_REPARTO = [
  'SIN_ASIGNAR',
  'ASIGNADO',
  'EN_CAMINO',
  'ENTREGADO',
  'NO_ENTREGADO',
  'DEVUELTO',
] as const;
export type SituacionReparto = (typeof SITUACIONES_REPARTO)[number];

/**
 * Estados del despacho que para el reparto propio significan "está en la
 * calle". EN_AGENCIA y EN_DESTINO no se usan en un reparto propio, pero si
 * alguien los puso a mano el paquete ya salió: no es "sin asignar".
 */
const ESTADOS_EN_CALLE = ['EN_CAMINO', 'EN_AGENCIA', 'EN_DESTINO'];
const ESTADOS_CERRADOS = ['ENTREGADO', 'DEVUELTO'];

export interface DespachoParaSituacion {
  estado?: string | null;
  repartidorId?: number | null;
  noEntregadoEn?: Date | string | null;
}

/**
 * En qué va un pedido, como lo lee el jefe de reparto.
 *
 * "No entregado" no es un estado del enum `EstadoDespacho` (lo leen la app
 * móvil y otros paneles, y agregarle un valor los rompe): es un despacho que
 * volvió a CONFIRMADO con la marca `noEntregadoEn`.
 *
 * El orden importa: lo cerrado gana a todo, lo que está en la calle gana a la
 * marca vieja de un intento fallido, y un intento fallido se sigue viendo
 * como tal aunque le hayan quitado el repartidor.
 */
export function situacionDeReparto(d: DespachoParaSituacion): SituacionReparto {
  const estado = String(d?.estado ?? '').toUpperCase();
  if (estado === 'ENTREGADO') return 'ENTREGADO';
  if (estado === 'DEVUELTO') return 'DEVUELTO';
  if (ESTADOS_EN_CALLE.includes(estado)) return 'EN_CAMINO';
  if (d?.noEntregadoEn) return 'NO_ENTREGADO';
  if (!(Number(d?.repartidorId) > 0)) return 'SIN_ASIGNAR';
  return 'ASIGNADO';
}

/**
 * El mismo criterio de `situacionDeReparto`, como filtro de Prisma sobre
 * `EnvioDespacho`. Van juntos a propósito: si el filtro y la etiqueta de la
 * fila se calcularan por separado, el contador diría 5 y la lista mostraría 4.
 */
export function filtroDeSituacion(
  situacion: string | null | undefined,
): Record<string, unknown> | null {
  const abierto = { notIn: [...ESTADOS_CERRADOS, ...ESTADOS_EN_CALLE] };
  switch (String(situacion ?? '').toUpperCase()) {
    case 'ENTREGADO':
      return { estado: 'ENTREGADO' };
    case 'DEVUELTO':
      return { estado: 'DEVUELTO' };
    case 'EN_CAMINO':
      return { estado: { in: ESTADOS_EN_CALLE } };
    case 'NO_ENTREGADO':
      return { estado: abierto, noEntregadoEn: { not: null } };
    case 'SIN_ASIGNAR':
      return { estado: abierto, noEntregadoEn: null, repartidorId: null };
    case 'ASIGNADO':
      return {
        estado: abierto,
        noEntregadoEn: null,
        repartidorId: { not: null },
      };
    default:
      return null;
  }
}

// ───────────────────── Lo que puede marcar el motorizado ─────────────────────

export const ACCIONES_DEL_MOTORIZADO = [
  'EN_CAMINO',
  'ENTREGADO',
  'NO_ENTREGADO',
] as const;
export type AccionDelMotorizado = (typeof ACCIONES_DEL_MOTORIZADO)[number];

/**
 * ¿Puede el motorizado hacer esto con el pedido como está ahora?
 *
 * Devuelve `null` si puede, o el mensaje que se le muestra si no. Vale igual
 * para su usuario y para el enlace público.
 *
 *  - "Salí" solo desde un pedido que todavía no salió.
 *  - "Entregué" desde cualquier pedido abierto (hay quien entrega sin haber
 *    marcado la salida).
 *  - "No pude entregar" solo si de verdad salió: sin eso sería una forma de
 *    devolver al almacén un pedido que nunca se intentó.
 *  - Un pedido entregado o devuelto está cerrado: lo corrige el negocio desde
 *    el panel, con el nombre de quien lo hace.
 */
export function errorDeTransicion(
  estadoActual: string | null | undefined,
  accion: string,
): string | null {
  const actual = String(estadoActual ?? '').toUpperCase();
  if (actual === 'ENTREGADO') {
    return 'Este pedido ya figura como entregado. Si hay un error, avísale a tu jefe de reparto.';
  }
  if (actual === 'DEVUELTO') {
    return 'Este pedido ya figura como devuelto. Si hay un error, avísale a tu jefe de reparto.';
  }
  const porSalir = actual === 'PREPARANDO' || actual === 'CONFIRMADO';
  switch (accion) {
    case 'EN_CAMINO':
      if (actual === 'EN_CAMINO') return 'Este pedido ya está marcado en camino.';
      return porSalir
        ? null
        : 'Este pedido no se puede marcar en camino en el estado en que está.';
    case 'ENTREGADO':
      return porSalir || actual === 'EN_CAMINO'
        ? null
        : 'Este pedido no se puede marcar como entregado en el estado en que está.';
    case 'NO_ENTREGADO':
      return actual === 'EN_CAMINO'
        ? null
        : 'Primero marca que saliste con el pedido ("En camino"); recién ahí puedes indicar que no se pudo entregar.';
    default:
      return 'Esa acción no está disponible para el repartidor.';
  }
}

// ───────────────────────── Motivos de no entrega ─────────────────────────

export const MOTIVOS_NO_ENTREGA: Record<string, string> = {
  CLIENTE_AUSENTE: 'Cliente ausente',
  DIRECCION_INCORRECTA: 'Dirección incorrecta',
  RECHAZO_PEDIDO: 'El cliente rechazó el pedido',
  NO_TENIA_PAGO: 'El cliente no tenía el pago',
  REPROGRAMO_CLIENTE: 'El cliente pidió reprogramar',
  OTRO: 'Otro motivo',
};

const NOTA_MAX = 300;

export interface MotivoNoEntrega {
  /** Código del catálogo. */
  motivo: string;
  /** Aclaración libre (obligatoria con OTRO). */
  nota: string | null;
  /** Lo que lee una persona: "Cliente ausente — tocó 3 veces". */
  texto: string;
  /** Lo que se guarda en `noEntregadoMotivo`: "CODIGO" o "CODIGO: nota". */
  guardado: string;
}

/**
 * Valida el motivo que manda el motorizado. Devuelve el motivo listo o
 * `{ error }` con el mensaje para mostrarle.
 */
export function leerMotivoNoEntrega(
  motivo: unknown,
  nota?: unknown,
): MotivoNoEntrega | { error: string } {
  const codigo = String(motivo ?? '')
    .trim()
    .toUpperCase();
  if (!codigo) return { error: 'Indica por qué no se pudo entregar.' };
  if (!Object.prototype.hasOwnProperty.call(MOTIVOS_NO_ENTREGA, codigo)) {
    return { error: 'El motivo indicado no es válido. Elige uno de la lista.' };
  }
  const aclaracion =
    String(nota ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, NOTA_MAX) || null;
  if (codigo === 'OTRO' && !aclaracion) {
    return { error: 'Escribe qué pasó: con "Otro motivo" la nota es obligatoria.' };
  }
  return {
    motivo: codigo,
    nota: aclaracion,
    texto: textoDeMotivo(codigo, aclaracion),
    guardado: aclaracion ? `${codigo}: ${aclaracion}` : codigo,
  };
}

function textoDeMotivo(codigo: string, nota: string | null): string {
  if (codigo === 'OTRO') return nota || MOTIVOS_NO_ENTREGA.OTRO;
  const etiqueta = MOTIVOS_NO_ENTREGA[codigo] ?? codigo;
  return nota ? `${etiqueta} — ${nota}` : etiqueta;
}

/** Lee lo guardado en `noEntregadoMotivo` ("CODIGO" o "CODIGO: nota"). */
export function motivoGuardado(
  guardado: string | null | undefined,
): { motivo: string; motivoTexto: string } | null {
  const valor = String(guardado ?? '').trim();
  if (!valor) return null;
  const corte = valor.indexOf(':');
  const codigo = (corte === -1 ? valor : valor.slice(0, corte)).trim().toUpperCase();
  const nota = corte === -1 ? null : valor.slice(corte + 1).trim() || null;
  // Un valor que no es del catálogo (dato viejo o escrito a mano) se muestra tal cual.
  if (!Object.prototype.hasOwnProperty.call(MOTIVOS_NO_ENTREGA, codigo)) {
    return { motivo: 'OTRO', motivoTexto: valor };
  }
  return { motivo: codigo, motivoTexto: textoDeMotivo(codigo, nota) };
}

// ───────────────────────────── Cobro ─────────────────────────────

export const MEDIOS_COBRO_REPARTO = [
  'EFECTIVO',
  'YAPE',
  'PLIN',
  'TRANSFERENCIA',
  'POS',
] as const;
export type MedioCobroReparto = (typeof MEDIOS_COBRO_REPARTO)[number];

export function esMedioDeCobro(medio: unknown): medio is MedioCobroReparto {
  return (MEDIOS_COBRO_REPARTO as readonly string[]).includes(
    String(medio ?? '').toUpperCase(),
  );
}

/** Dinero al céntimo. */
export function redondear2(valor: unknown): number {
  const n = Number(valor);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export interface NotaParaCobro {
  mtoImpVenta?: unknown;
  saldo?: unknown;
  estadoPago?: unknown;
  tipoMoneda?: string | null;
  tipoCambio?: unknown;
}

/** El motorizado cobra en soles: una venta en dólares se pasa al TC del comprobante. */
export function factorASoles(c: NotaParaCobro | null | undefined): number {
  return c?.tipoMoneda === 'USD' && Number(c?.tipoCambio) > 0
    ? Number(c.tipoCambio)
    : 1;
}

/**
 * Lo que falta pagar de una nota, en su propia moneda.
 *
 * Notas antiguas quedaron en PENDIENTE_PAGO con saldo 0 sin estar cobradas:
 * ahí lo que se debe es el total (mismo criterio que `actualizarSaldo`).
 */
export function saldoDeNota(c: NotaParaCobro | null | undefined): number {
  const saldo = Math.max(Number(c?.saldo ?? 0) || 0, 0);
  if (saldo <= 0 && String(c?.estadoPago ?? '') === 'PENDIENTE_PAGO') {
    return redondear2(c?.mtoImpVenta);
  }
  return redondear2(saldo);
}

export interface PaqueteParaCobro {
  montoCOD?: unknown;
  tipoVentaReparto?: string | null;
  cobroConfirmadoEn?: Date | string | null;
}

/** Total y saldo del paquete en soles: la nota principal más las que viajan con ella. */
export function totalesDelPaquete(notas: Array<NotaParaCobro | null | undefined>): {
  total: number;
  saldoPendiente: number;
} {
  let total = 0;
  let saldo = 0;
  for (const c of notas) {
    if (!c) continue;
    const factor = factorASoles(c);
    total += Number(c.mtoImpVenta ?? 0) * factor;
    saldo += saldoDeNota(c) * factor;
  }
  return { total: redondear2(total), saldoPendiente: redondear2(saldo) };
}

/**
 * Cuánto tiene que cobrar el motorizado al entregar, en soles.
 *
 *  - Cobro ya confirmado por el jefe: 0, no se cobra dos veces.
 *  - Con un monto escrito en el despacho (`montoCOD`): ese, tal cual lo ve hoy
 *    en su enlace.
 *  - Contraentrega sin monto: lo que falta pagar de la venta. Una venta ya
 *    pagada queda en 0: nunca se manda a cobrar el total de nuevo.
 *  - Lo demás (solo entrega, cambio, recojo): 0.
 */
export function aCobrarDe(
  despacho: PaqueteParaCobro,
  saldoPendienteSoles: number,
): number {
  if (despacho?.cobroConfirmadoEn) return 0;
  const cod = Number(despacho?.montoCOD ?? 0);
  if (cod > 0) return redondear2(cod);
  const tipo = String(despacho?.tipoVentaReparto ?? '').toUpperCase();
  if (tipo === 'CONTRAENTREGA' || tipo === 'CONTRAENTREGA_CAMBIO') {
    return redondear2(Math.max(saldoPendienteSoles, 0));
  }
  return 0;
}

/**
 * Reparte un cobro entre las notas del paquete, en orden: primero la
 * principal, después las que viajan con ella. Montos y saldos en la misma
 * moneda. `sobrante` > 0 = se quiso cobrar más de lo que se debe.
 */
export function repartirCobro(
  monto: number,
  notas: Array<{ comprobanteId: number; saldo: number }>,
): { partes: Array<{ comprobanteId: number; monto: number }>; sobrante: number } {
  let resto = redondear2(monto);
  const partes: Array<{ comprobanteId: number; monto: number }> = [];
  for (const n of notas) {
    if (resto <= 0) break;
    const saldo = redondear2(n.saldo);
    if (saldo <= 0) continue;
    const parte = Math.min(resto, saldo);
    partes.push({ comprobanteId: n.comprobanteId, monto: redondear2(parte) });
    resto = redondear2(resto - parte);
  }
  return { partes, sobrante: resto };
}

export interface CobroGuardado {
  cobroDeclaradoMonto?: unknown;
  cobroDeclaradoMedio?: string | null;
  cobroDeclaradoReferencia?: string | null;
  cobroDeclaradoEn?: Date | null;
  cobroDeclaradoPor?: string | null;
  cobroConfirmadoEn?: Date | null;
  cobroConfirmadoPor?: string | null;
}

/** El cobro del despacho como lo devuelve el API, o null si no hay nada declarado ni confirmado. */
export function cobroDe(d: CobroGuardado) {
  if (!d?.cobroDeclaradoEn && !d?.cobroConfirmadoEn) return null;
  return {
    monto: redondear2(d.cobroDeclaradoMonto),
    medio: d.cobroDeclaradoMedio ?? null,
    referencia: d.cobroDeclaradoReferencia ?? null,
    declaradoEn: d.cobroDeclaradoEn ?? null,
    declaradoPor: d.cobroDeclaradoPor ?? null,
    confirmadoEn: d.cobroConfirmadoEn ?? null,
    confirmadoPor: d.cobroConfirmadoPor ?? null,
  };
}

export interface NoEntregadoGuardado {
  noEntregadoEn?: Date | null;
  noEntregadoMotivo?: string | null;
  intentosEntrega?: number | null;
}

/** El intento fallido vigente, o null si el pedido no está marcado como no entregado. */
export function noEntregadoDe(d: NoEntregadoGuardado) {
  if (!d?.noEntregadoEn) return null;
  const m = motivoGuardado(d.noEntregadoMotivo);
  return {
    en: d.noEntregadoEn,
    motivo: m?.motivo ?? 'OTRO',
    motivoTexto: m?.motivoTexto ?? 'Sin motivo registrado',
    intentos: Number(d.intentosEntrega ?? 0),
  };
}

/** "NV01-00000012". */
export function referenciaDeNota(c: {
  serie?: string | null;
  correlativo?: number | string | null;
}): string {
  return `${c?.serie ?? ''}-${String(c?.correlativo ?? '').padStart(8, '0')}`;
}

/**
 * Lo que lleva el motorizado: los productos de TODAS las notas del paquete
 * (la principal y las que viajan con ella), sin las anuladas. El mismo
 * producto en dos notas sale en una sola línea con la cantidad sumada.
 */
export function itemsDelPaquete(
  notas: Array<
    | {
        estadoEnvioSunat?: unknown;
        estadoPago?: unknown;
        detalles?: Array<{ cantidad?: unknown; descripcion?: string | null }> | null;
      }
    | null
    | undefined
  >,
): Array<{ cantidad: number; descripcion: string }> {
  const items: Array<{ cantidad: number; descripcion: string }> = [];
  const porNombre = new Map<string, { cantidad: number; descripcion: string }>();
  for (const n of notas) {
    if (!n) continue;
    if (String(n.estadoEnvioSunat) === 'ANULADO' || String(n.estadoPago) === 'ANULADO') continue;
    for (const x of n.detalles ?? []) {
      const descripcion = String(x?.descripcion ?? '').trim();
      const cantidad = Number(x?.cantidad) || 0;
      const clave = descripcion.toLowerCase();
      const ya = porNombre.get(clave);
      if (ya) {
        ya.cantidad = redondear2(ya.cantidad + cantidad);
        continue;
      }
      const item = { cantidad, descripcion };
      porNombre.set(clave, item);
      items.push(item);
    }
  }
  return items;
}

// ───────────────────────── Acciones hechas sin señal ─────────────────────────

/** Lo más atrás que se acepta la hora de una acción que llegó tarde (sin señal). */
export const ATRASO_MAXIMO_ACCION_MS = 48 * 60 * 60 * 1000;

const instanteValido = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const t = new Date(v as any).getTime();
  return Number.isNaN(t) ? null : t;
};

/**
 * La hora en que el motorizado de verdad hizo algo (salió, entregó, firmó,
 * sacó la foto), aunque haya llegado después desde la cola del celular.
 *
 * El celular manda `hechoEn` (su hora al hacerlo) y `enviadoEn` (su hora al
 * mandarlo). Lo que pasó entre una y otra es exacto aunque su reloj esté
 * corrido, así que la hora real es `ahora − (enviadoEn − hechoEn)`: el mismo
 * criterio del arreglo de reloj del rastreo (`desfaseDelLote`).
 *
 *  - Sin `enviadoEn` se confía en `hechoEn` tal cual (reloj del celular).
 *  - Nunca en el futuro y nunca más de 48 h atrás (se acota al borde).
 *  - Sin `hechoEn`, o con algo que no es una fecha: ahora, como siempre.
 */
export function horaRealDeAccion(
  hechoEn: unknown,
  enviadoEn: unknown,
  ahora: Date = new Date(),
): Date {
  const ya = ahora.getTime();
  const hecho = instanteValido(hechoEn);
  if (hecho === null) return new Date(ya);
  const envio = instanteValido(enviadoEn);
  const real = envio === null ? hecho : ya - Math.max(0, envio - hecho);
  return new Date(Math.min(ya, Math.max(ya - ATRASO_MAXIMO_ACCION_MS, real)));
}

/**
 * ¿Esta acción del motorizado ya quedó hecha? La cola del celular reenvía lo
 * que no supo si llegó (se cortó la señal antes de la respuesta): repetirlo
 * debe responder bien con el pedido, no con un error que lo deja trabado.
 *
 * Solo lo que es exactamente lo mismo: "en camino" sobre un pedido en camino,
 * "entregado" sobre uno entregado y "no entregado" con el mismo motivo sobre
 * uno que ya quedó marcado así (y no volvió a salir). Lo demás sigue las
 * reglas de `errorDeTransicion` (p. ej. "entregado" sobre un devuelto).
 */
export function yaEstabaHecho(
  d: { estado?: string | null; noEntregadoEn?: Date | string | null; noEntregadoMotivo?: string | null },
  accion: string,
  motivoNoEntrega?: string | null,
): boolean {
  const actual = String(d?.estado ?? '').toUpperCase();
  switch (String(accion ?? '').toUpperCase()) {
    case 'EN_CAMINO':
      return actual === 'EN_CAMINO';
    case 'ENTREGADO':
      return actual === 'ENTREGADO';
    case 'NO_ENTREGADO':
      return (
        (actual === 'CONFIRMADO' || actual === 'PREPARANDO') &&
        !!d?.noEntregadoEn &&
        !!motivoNoEntrega &&
        String(d?.noEntregadoMotivo ?? '') === String(motivoNoEntrega)
      );
    default:
      return false;
  }
}
