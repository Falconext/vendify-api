import { Logger } from '@nestjs/common';
import { normalizarLimite } from '../../shalom/limites-agencia';
import { esEstadoDeCaida } from './disponibilidad-courier';

/**
 * Mathyu's Solutions (apis.mathyusolutions.com): intermediario principal de
 * Shalom y Olva desde el 20-11.
 *
 * El 19-11 api.shalom-api.lat y api.olva-api.lat estuvieron caídos el día
 * entero mientras Shalom y Olva funcionaban, y Krezka se quedó sin agencias,
 * rastreo ni guías. Mathyu lee los couriers por su cuenta: probado esa noche
 * con guías reales (crear en 3 s, rótulo y ticket correctos, rastreo al
 * instante) mientras .lat seguía caído. Por eso va primero; .lat queda de
 * respaldo en todo (shalom-lat.service.ts, olva-api.service.ts).
 *
 * Una key por producto (MATHYU_SHALOM_API_KEY, MATHYU_OLVA_API_KEY); una key
 * "de todas las APIs" puede ir en MATHYU_API_KEY para los dos. Sin key de un
 * producto, ese producto sigue solo por .lat.
 *
 * Cuenta Shalom Pro: Mathyu guarda UNA cuenta de pro.shalom.pe por key
 * (`PUT /shalom/pro/account`), no una por negocio como las "instancias" de
 * .lat. Como cada negocio tiene su propia cuenta, antes de crear una guía o
 * bajar un documento se conecta la cuenta de ese negocio, y todo eso pasa en
 * fila (una operación a la vez) para que dos negocios a la vez no se crucen, y
 * siempre se verifica con Mathyu cuál está conectada antes de usarla.
 */
export const MATHYU_BASE_URL_DEFAULT = 'https://mathyu-apis-vzuxpxsama-rj.a.run.app/v1';
/** El primer rastreo de una guía les toma ~14 s (van a Shalom en vivo). */
export const TIMEOUT_MATHYU_MS = 25_000;
/** Crear una guía tomó 3 s en las pruebas; se deja holgura por si Shalom se pone lento. */
export const TIMEOUT_GUIA_MATHYU_MS = 90_000;

export type ProductoMathyu = 'shalom' | 'olva';

export interface MathyuAgenciaShalom {
  code: string;
  name: string;
  department: string;
  province: string;
  district: string;
  address?: string;
  ubigeo?: string;
  latitude?: number;
  longitude?: number;
  airService?: boolean;
  receivesShipments?: boolean;
  sendsShipments?: boolean;
  /** Hasta qué recibe / envía la agencia, según Shalom (limites-agencia.ts). */
  receiveLimit?: unknown;
  sendLimit?: unknown;
}

export interface MathyuTracking {
  carrier: string;
  trackingNumber: string;
  status: string;
  delivered: boolean;
  deliveredAt: string | null;
  destination?: string | null;
  events: { status: string; rawStatus: string; at: string; location?: string }[];
}

export interface CredencialesPro {
  email: string;
  password: string;
  /**
   * Identificador de la cuenta en Mathyu (plan Plataforma: una por negocio).
   * Sin él se usa la cuenta única de antes, que se cambia en cada guía.
   */
  cuenta?: string;
}

/** Cómo se llama en Mathyu la cuenta Shalom Pro de un negocio. */
export const cuentaMathyu = (empresaId: number): string => `emp-${empresaId}`;

/**
 * Plan Plataforma (02-12): cada negocio tiene su cuenta conectada y cada guía
 * dice con cuál se crea. `MATHYU_MULTICUENTA=off` vuelve a la cuenta única.
 */
const multicuenta = (): boolean => process.env.MATHYU_MULTICUENTA !== 'off';

/**
 * Tamaños que acepta `POST /shalom/shipments` (los validó el 20-11). `custom`
 * = "Otra medida" de Shalom Pro, con peso y medidas (habilitado 03-12).
 */
export type PaqueteMathyu = 'envelope' | 'xxs' | 'xs' | 's' | 'm' | 'l' | 'custom';

/** Peso (kg) y medidas (cm) del bulto; obligatorios con `package: 'custom'`. */
export interface MedidasBultoMathyu {
  weightKg?: number;
  lengthCm?: number;
  widthCm?: number;
  heightCm?: number;
}

export type DeclaracionMathyu =
  | 'documents'
  | 'clothes'
  | 'appliances'
  | 'shoes'
  | 'parts'
  | 'toys'
  | 'cosmetics'
  | 'tools';

export interface GuiaShalomInput extends MedidasBultoMathyu {
  origin: string;
  destination: string;
  package: PaqueteMathyu;
  payer: 'sender' | 'recipient';
  quantity?: number;
  air?: boolean;
  /** Clave de retiro de 4 dígitos. Si no va, Mathyu genera una. */
  securityCode?: string;
  /**
   * Declaración jurada ("Usted declara enviar"). Shalom Pro la exige desde el
   * 04-12 ("Debe seleccionar una opción de declaración jurada"); según Mathyu
   * es solo para cuentas de persona natural.
   */
  declaration?: DeclaracionMathyu;
  recipient: {
    document: string;
    name: string;
    paternalSurname: string;
    maternalSurname?: string;
    phone: string;
  };
}

/** Respuesta real de `POST /shalom/shipments` (guía 104643741, 20-11). */
export interface GuiaShalomCreada {
  orderNumber: string;
  series?: string;
  orderCode: string;
  securityCode?: string;
  oseId: string;
  price?: number;
  currency?: string;
  service?: string;
  package?: string;
  quantity?: number;
  payer?: string;
  origin?: { code: string; name: string };
  destination?: { code: string; name: string };
}

/** Tamaño del despacho (SOBRE|XXS|XS|S|M|L) → tamaño de Mathyu. */
export function paqueteMathyu(tamanoKey: string | null | undefined): PaqueteMathyu {
  const k = String(tamanoKey ?? '').toUpperCase();
  if (k === 'SOBRE') return 'envelope';
  if (k === 'OTRA') return 'custom';
  if (k === 'XXS' || k === 'XS' || k === 'S' || k === 'M' || k === 'L') return k.toLowerCase() as PaqueteMathyu;
  return 'xs';
}

/** La forma de agencia que usa el resto del sistema (ShalomAgencia de shalom-lat.service). */
export function agenciaShalomDesdeMathyu(a: MathyuAgenciaShalom) {
  const limpio = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const nombre = limpio(a.name);
  const dep = limpio(a.department);
  const prov = limpio(a.province);
  return {
    terId: String(a.code ?? ''),
    nombre,
    departamento: dep,
    provincia: prov,
    distrito: limpio(a.district),
    estado: a.receivesShipments === false ? 'INACTIVO' : 'ACTIVO',
    aereo: Boolean(a.airService),
    label: [nombre, prov, dep].filter(Boolean).join(' - '),
    nombreAnterior: nombre,
    labelAnterior: [nombre, prov, dep].filter(Boolean).join(' - '),
    direccion: a.address ? limpio(a.address) : undefined,
    latitud: a.latitude != null ? String(a.latitude) : undefined,
    longitud: a.longitude != null ? String(a.longitude) : undefined,
    limiteRecibe: normalizarLimite(a.receiveLimit),
    limiteEnvia: normalizarLimite(a.sendLimit),
  };
}

/** Fecha de una etapa a la que Mathyu no le puso hora (sigue contando como alcanzada). */
export const ETAPA_SIN_FECHA = 'sin fecha';

/**
 * Etapa del sistema de un evento de Mathyu. El 10-12 Mathyu pasó de
 * `rawStatus: destino` a `en_destino` (y `en_origen`, `en_transito`): el
 * pedido se quedaba en "registrado" y al cliente no le llegaba el aviso de
 * "llegó a la agencia" (i-Touch, 10-12); el de entregado sí salía porque ese
 * viene también en la bandera `delivered`.
 */
export function etapaDeEventoMathyu(ev: { status?: string; rawStatus?: string }): string | null {
  const crudo = String(ev?.rawStatus ?? '').trim().toLowerCase().replace(/^en[_\s-]+/, '');
  const conocida: Record<string, string> = {
    registrado: 'registrado',
    origen: 'origen',
    transito: 'transito',
    tránsito: 'transito',
    destino: 'destino',
    reparto: 'destino',
    entregado: 'entregado',
  };
  return conocida[crudo] ?? ETAPA_POR_STATUS[String(ev?.status ?? '').toUpperCase()] ?? null;
}

/**
 * Mathyu devuelve una lista de eventos ({ rawStatus: registrado|origen|transito|
 * destino|entregado, at }); el sistema espera la forma de .lat: `statuses.data`
 * con una entrada { fecha } por etapa y `search.data.entregado`
 * (derivarEstadoShalom y ShalomTrackingModal leen eso). Sin `ose_id`: ese
 * dato ya queda guardado en el despacho al crear la guía.
 */
export function trackingShalomDesdeMathyu(raw: MathyuTracking) {
  const etapas: Record<string, { fecha: string }> = {};
  for (const ev of raw?.events ?? []) {
    const etapa = etapaDeEventoMathyu(ev);
    if (!etapa) continue;
    // Desde el 10-12 algunos eventos llegan sin `at`: la etapa igual cuenta
    // (sin fecha, derivarEstadoShalom la ignoraba y el pedido no avanzaba).
    const fecha = String(ev.at ?? '').trim() || ETAPA_SIN_FECHA;
    // Si una etapa viene repetida, se queda la fecha más reciente.
    if (!etapas[etapa] || etapas[etapa].fecha === ETAPA_SIN_FECHA || (fecha !== ETAPA_SIN_FECHA && fecha > etapas[etapa].fecha)) {
      etapas[etapa] = { fecha };
    }
  }
  // Sin eventos que se entiendan, al menos el estado general de la guía.
  const general = ETAPA_POR_STATUS[String(raw?.status ?? '').toUpperCase()];
  if (general && general !== 'entregado' && !Object.keys(etapas).length) etapas[general] = { fecha: ETAPA_SIN_FECHA };
  const entregado = Boolean(raw?.delivered) || Boolean(etapas.entregado);
  if (entregado && !etapas.entregado && raw?.deliveredAt) etapas.entregado = { fecha: raw.deliveredAt };
  const search = { success: true, data: { entregado, fuente: 'mathyu' } };
  const statuses = { success: true, data: etapas };
  return { success: true, search, statuses, order: search.data, ose_id: null, respaldo: 'mathyu' as const };
}

/** Sede de Olva desde la que sale el envío (`GET /olva/shipments/origins`, 23 el 20-11). */
export interface MathyuSedeOlva {
  id: string;
  name: string;
  address?: string;
  ubigeo: string;
  department: string;
  province: string;
  district: string;
  payments: string[];
}

/** Cuerpo de `POST /olva/shipments` (registro público de preventa, sin cuenta Olva). */
export interface GuiaOlvaInput {
  origin: string;
  payment: 'store' | 'destination' | 'pagoefectivo';
  sender: { documentType: 'ruc' | 'dni'; document: string; firstNames: string; lastName?: string; phone?: string; email?: string };
  recipient: { documentType: 'ruc' | 'dni'; document: string; firstNames: string; lastName?: string; phone: string; email?: string };
  destination: { type: 'store'; officeId: string };
  package: { weightKg: number; lengthCm: number; widthCm: number; heightCm: number; categoryId: number; declaredValue: number };
}

/** Respuesta real (preventa 202600808103, 20-11). El rastreo arranca cuando Olva recibe el paquete en la sede. */
export interface GuiaOlvaCreada {
  orderNumber: string;
  tracking?: { orderNumber: string; orderCode: string } | null;
  cartId: string;
  payment?: string;
  total?: number;
  currency?: string;
  pin?: string | null;
  origin?: { id: string; name: string };
  destination?: { type: string; name: string; ubigeo?: string };
  label?: string;
}

/** Estado normalizado de Mathyu → etapa de Shalom del sistema. */
const ETAPA_POR_STATUS: Record<string, 'registrado' | 'transito' | 'destino' | 'entregado'> = {
  REGISTERED: 'registrado',
  IN_TRANSIT: 'transito',
  AT_DESTINATION: 'destino',
  OUT_FOR_DELIVERY: 'destino',
  DELIVERED: 'entregado',
};

const mismoCorreo = (a: unknown, b: string): boolean => String(a ?? '').toLowerCase() === b.toLowerCase();
const correoTapado = (email: string): string => email.replace(/(.{2}).+(@.+)/, '$1***$2');

export class MathyuClient {
  private readonly logger = new Logger(MathyuClient.name);
  /** Fila de operaciones que dependen de la cuenta conectada. */
  private fila: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly pedir: (url: string, init: RequestInit) => Promise<Response> = (u, i) => fetch(u, i),
  ) {}

  key(producto: ProductoMathyu): string {
    const propia = producto === 'shalom' ? process.env.MATHYU_SHALOM_API_KEY : process.env.MATHYU_OLVA_API_KEY;
    return propia || process.env.MATHYU_API_KEY || '';
  }

  /** ¿Hay key para ese producto? Sin key, ese producto sigue solo por .lat. */
  activoPara(producto: ProductoMathyu): boolean {
    return Boolean(this.key(producto));
  }
  get activo(): boolean {
    return this.activoPara('shalom');
  }

  get baseUrl(): string {
    return (process.env.MATHYU_BASE_URL ?? MATHYU_BASE_URL_DEFAULT).replace(/\/$/, '');
  }

  private async request(
    producto: ProductoMathyu,
    method: string,
    path: string,
    body?: object,
    timeoutMs = TIMEOUT_MATHYU_MS,
  ): Promise<Response> {
    const res = await this.pedir(`${this.baseUrl}${path}`, {
      method,
      headers: { 'x-api-key': this.key(producto), 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let mensaje = '';
      let detalles: any[] = [];
      try {
        const cuerpo = JSON.parse(text);
        mensaje = cuerpo?.message || '';
        detalles = Array.isArray(cuerpo?.errors) ? cuerpo.errors : [];
      } catch { /* no-JSON */ }
      // Los 400 de validación traen el detalle por campo: eso es lo útil.
      const porCampo = detalles.map((d) => d?.message).filter(Boolean).join('; ');
      const err: any = new Error(porCampo || mensaje || `Mathyu respondió ${res.status}`);
      err.mathyuStatus = res.status;
      err.courierCaido = esEstadoDeCaida(res.status);
      throw err;
    }
    return res;
  }

  private async json<T>(producto: ProductoMathyu, method: string, path: string, body?: object, timeoutMs?: number): Promise<T> {
    const res = await this.request(producto, method, path, body, timeoutMs);
    return (await res.json()) as T;
  }

  // ─── Shalom: solo lectura ──────────────────────────────────────────────────

  /** Lista completa de agencias Shalom (570 el 19-11), con el mismo `code` = ter_id de Shalom. */
  async agenciasShalom(timeoutMs?: number) {
    const raw = await this.json<MathyuAgenciaShalom[] | { data: MathyuAgenciaShalom[] }>('shalom', 'GET', '/shalom/agencies', undefined, timeoutMs);
    const items = Array.isArray(raw) ? raw : (raw?.data ?? []);
    this.logger.log(`Mathyu: ${items.length} agencias Shalom`);
    return items.map(agenciaShalomDesdeMathyu);
  }

  /** Rastreo de una guía Shalom por número + código de orden. */
  async trackShalom(orderNumber: string, orderCode: string) {
    const raw = await this.json<MathyuTracking>('shalom', 'POST', '/shalom/track', { orderNumber, orderCode });
    return trackingShalomDesdeMathyu(raw);
  }

  /**
   * Vigila la guía: Mathyu avisa por webhook cada cambio (mathyu-webhook.ts)
   * hasta que se entrega, se devuelve o pasan 60 días. Repetirla no cuenta
   * doble en el cupo. Devuelve el tracking actual si la respuesta lo trae: un
   * cambio que ocurrió antes de suscribir llega acá y NO por webhook.
   */
  async suscribirShalom(orderNumber: string, orderCode: string) {
    const raw = await this.json<any>('shalom', 'POST', '/shalom/tracking/subscriptions', { orderNumber, orderCode });
    const conEventos = [raw, raw?.data, raw?.tracking, raw?.current, raw?.data?.tracking].find(
      (x) => Array.isArray(x?.events),
    );
    // Sin historial en la respuesta, al menos el estado: así no hace falta
    // gastar otra consulta de Shalom en /track.
    const status = String(raw?.status ?? raw?.data?.status ?? '').toUpperCase();
    return { tracking: conEventos ? trackingShalomDesdeMathyu(conEventos) : null, estado: ETAPA_POR_STATUS[status] ?? null };
  }

  // ─── Shalom Pro: cuenta del negocio ────────────────────────────────────────

  /**
   * Corre `fn` con la cuenta Shalom Pro del negocio lista en Mathyu.
   *
   * Plan Plataforma: cada negocio tiene su propia cuenta (`creds.cuenta`) y
   * solo se conecta la primera vez, si cambió el correo o si se pide
   * (`reconectar`, al guardar la contraseña). `fn` recibe el identificador
   * para mandarlo en la operación.
   *
   * Sin `cuenta` (o con `MATHYU_MULTICUENTA=off`) queda la cuenta única de
   * antes: se pregunta cuál está conectada y se cambia si es otra. Recordarlo
   * en memoria no alcanza, porque otro servidor con la misma key pudo
   * cambiarla y la guía saldría en la cuenta Shalom de otro negocio.
   * Las operaciones van en fila dentro de este servidor.
   */
  private conCuenta<T>(creds: CredencialesPro, fn: (cuenta: string | null) => Promise<T>, reconectar = false): Promise<T> {
    const turno = this.fila.then(async () => {
      if (multicuenta() && creds.cuenta) {
        const lista = await this.json<{ account?: string; email?: string }[]>('shalom', 'GET', '/shalom/pro/accounts');
        const actual = (Array.isArray(lista) ? lista : []).find((a) => a?.account === creds.cuenta);
        if (reconectar || !actual || !mismoCorreo(actual.email, creds.email)) {
          await this.json('shalom', 'PUT', `/shalom/pro/accounts/${encodeURIComponent(creds.cuenta)}`, { email: creds.email, password: creds.password }, TIMEOUT_GUIA_MATHYU_MS);
          this.logger.log(`Mathyu: cuenta Shalom Pro ${creds.cuenta} conectada (${correoTapado(creds.email)})`);
        }
        return fn(creds.cuenta);
      }
      const actual = await this.json<{ email?: string }>('shalom', 'GET', '/shalom/pro/account').catch((e: any) => {
        // 404 = no hay cuenta conectada; cualquier otro error se propaga.
        if (e?.mathyuStatus === 404) return null;
        throw e;
      });
      if (!mismoCorreo(actual?.email, creds.email)) {
        await this.json('shalom', 'PUT', '/shalom/pro/account', { email: creds.email, password: creds.password }, TIMEOUT_GUIA_MATHYU_MS);
        this.logger.log(`Mathyu: cuenta Shalom Pro conectada (${correoTapado(creds.email)})`);
      }
      return fn(null);
    });
    // La fila sigue aunque este turno falle.
    this.fila = turno.catch(() => undefined);
    return turno;
  }

  /**
   * Conecta la cuenta Shalom Pro en Mathyu sin hacer nada más: sirve para
   * comprobar el correo y la contraseña al guardarlos en Configuración. Con
   * cuenta propia se vuelve a ingresar siempre: el correo puede ser el mismo
   * y la contraseña, nueva.
   */
  conectarCuentaShalom(creds: CredencialesPro): Promise<void> {
    return this.conCuenta(creds, async () => undefined, true);
  }

  /**
   * Flete de un bulto en soles para una ruta, el mismo que Shalom Pro cobra al
   * crear la guía (`POST /shalom/shipments/quote`). Cuesta una consulta.
   */
  cotizarShalom(
    creds: CredencialesPro,
    input: { origin: string; destination: string; package: PaqueteMathyu } & MedidasBultoMathyu,
  ): Promise<{ price?: number; currency?: string; package?: string }> {
    return this.conCuenta(creds, (cuenta) =>
      this.json<any>('shalom', 'POST', '/shalom/shipments/quote', cuenta ? { ...input, account: cuenta } : input, TIMEOUT_GUIA_MATHYU_MS),
    );
  }

  /** Crea una guía real en la cuenta Shalom Pro del negocio. */
  crearGuiaShalom(creds: CredencialesPro, input: GuiaShalomInput): Promise<GuiaShalomCreada> {
    return this.conCuenta(creds, (cuenta) =>
      this.json<GuiaShalomCreada>('shalom', 'POST', '/shalom/shipments', cuenta ? { ...input, account: cuenta } : input, TIMEOUT_GUIA_MATHYU_MS),
    );
  }

  /** Rótulo (`label`) o ticket (`ticket`) en PDF de una guía creada por Mathyu. */
  documentoShalom(creds: CredencialesPro, oseId: string, tipo: 'label' | 'ticket'): Promise<{ buffer: Buffer; contentType: string }> {
    return this.conCuenta(creds, async (cuenta) => {
      const deCuenta = cuenta ? `?account=${encodeURIComponent(cuenta)}` : '';
      const res = await this.request('shalom', 'GET', `/shalom/shipments/${encodeURIComponent(oseId)}/${tipo}${deCuenta}`, undefined, TIMEOUT_GUIA_MATHYU_MS);
      return { buffer: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get('content-type') || 'application/pdf' };
    });
  }

  // ─── Olva: solo lectura ────────────────────────────────────────────────────

  /** Agencias Olva en crudo: traen los mismos nombres de campo que .lat (code, name, department…). */
  async agenciasOlvaCrudas(): Promise<any[]> {
    const raw = await this.json<any>('olva', 'GET', '/olva/agencies');
    const items: any[] = Array.isArray(raw) ? raw : (raw?.data ?? []);
    this.logger.log(`Mathyu: ${items.length} agencias Olva`);
    return items;
  }

  /** Rastreo Olva en crudo: misma forma que .lat ({ status, events[], deliveredAt… }). */
  trackOlvaCrudo(orderNumber: string, orderCode?: string): Promise<any> {
    return this.json<any>('olva', 'POST', '/olva/track', { orderNumber, ...(orderCode ? { orderCode } : {}) });
  }

  // ─── Olva: envíos (preventa pública) ───────────────────────────────────────

  private sedesOlvaCache: { lista: MathyuSedeOlva[]; en: number } | null = null;

  /** Sedes de origen de Olva, cacheadas 12 h. */
  async sedesOlva(): Promise<MathyuSedeOlva[]> {
    if (this.sedesOlvaCache && Date.now() - this.sedesOlvaCache.en < 12 * 3_600_000) return this.sedesOlvaCache.lista;
    const raw = await this.json<any>('olva', 'GET', '/olva/shipments/origins');
    const lista: MathyuSedeOlva[] = Array.isArray(raw) ? raw : (raw?.data ?? []);
    this.sedesOlvaCache = { lista, en: Date.now() };
    return lista;
  }

  /** Registra la preventa en Olva (tomó 14 s en la prueba). */
  crearGuiaOlva(input: GuiaOlvaInput): Promise<GuiaOlvaCreada> {
    return this.json<GuiaOlvaCreada>('olva', 'POST', '/olva/shipments', input, TIMEOUT_GUIA_MATHYU_MS);
  }

  /** Rótulo oficial de Olva (PDF) de una preventa. */
  async labelOlva(cartId: string): Promise<{ buffer: Buffer; contentType: string }> {
    const res = await this.request('olva', 'GET', `/olva/shipments/${encodeURIComponent(cartId)}/label`, undefined, TIMEOUT_GUIA_MATHYU_MS);
    return { buffer: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get('content-type') || 'application/pdf' };
  }
}
