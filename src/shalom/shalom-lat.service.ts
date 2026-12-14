import { BadRequestException, HttpException, Injectable, Logger, Optional } from '@nestjs/common';
import { esCaidaDelCourier, esEstadoDeCaida, excepcionCaida, mensajeCaida, SaludCourier, TIMEOUT_COURIER_MS } from '../common/couriers/disponibilidad-courier';
import { mensajeIngresoRechazado } from './ingreso-shalom';
import { SondeoCourier } from '../common/couriers/sondeo-courier';
import { MathyuClient } from '../common/couriers/mathyu.client';
import { guardarAgencias, leerAgencias, agenciaDesdeEtiqueta } from '../common/couriers/respaldo-agencias';
import { PrismaService } from '../prisma/prisma.service';
import { errorLatNoDisponible, esLatSinPlan } from './respaldo-lat';

export interface ShalomAgencia {
  terId: string;
  nombre: string;
  departamento: string;
  provincia: string;
  distrito: string;
  estado: string;
  aereo: boolean;
  label: string;
  /** Nombre y etiqueta que se mostraban antes: despachos ya guardados los traen como texto. */
  nombreAnterior?: string;
  labelAnterior?: string;
  direccion?: string;
  /** Ubigeo INEI de la agencia, si la fuente lo trae. La guía de remisión lo pide de llegada. */
  ubigeo?: string;
  telefono?: string;
  latitud?: string;
  longitud?: string;
}

// Payload para registrar UNA guía en Shalom Pro (POST /account/register).
// Requiere una instancia (cuenta Shalom Pro del negocio) registrada vía /instances.
//
// OJO: la forma real NO es la del ejemplo de la documentación pública (que usa
// `destinatario: {dni, nombre, ...}` y `productos: []`). Verificado contra el API:
// los campos son planos, `origen`/`destino`/`phone` son enteros.
export interface ShalomOrderInput {
  instanceId: string;
  /** ter_id de la agencia de origen. */
  origen: number;
  /** ter_id de la agencia de destino. */
  destino: number;
  /** DNI del destinatario. */
  documento: string;
  /** Nombre completo del destinatario. */
  name: string;
  /** Nombres (sin apellidos). */
  firstname: string;
  /** Apellidos. */
  lastname: string;
  /** Celular como entero. */
  phone: number;
  /**
   * Descripción del paquete en texto libre (p. ej. "PAQUETE XS", "SOBRE").
   * OBLIGATORIO en la práctica: sin contenido (ni este ni `tipo_producto`)
   * responde 200 con {success:false, message:"Seleccione un producto"} y no
   * crea nada. A diferencia de `tipo_producto`, este SÍ dispara el cálculo
   * automático de tarifa de Shalom — usar este campo, no `tipo_producto`.
   * Vocabulario verificado: SOBRE, PAQUETE XXS/XS/S/M/L (universal, no
   * depende del catálogo interno de cada cuenta).
   */
  content?: string;
  /**
   * Id numérico de producto/paquete de Shalom. NO USAR para cobrar: fija el
   * contenido de la orden, pero Shalom nunca calcula el monto con este campo
   * (queda en S/ 0.00 sin importar las medidas que se manden, verificado
   * contra la API real). Se mantiene solo por compatibilidad.
   */
  tipo_producto?: number;
  /** Peso en kg, como string. */
  peso?: string;
  /** Cantidad de bultos. */
  cantidad?: number;
  alto?: string;
  ancho?: string;
  largo?: string;
  /** Quién paga el flete (p. ej. "DESTINATARIO"). */
  tipo_pago?: string;
  remitente?: string;
  /**
   * Tipo de contenido declarado. Shalom lo exige en toda orden. Solo acepta
   * estos cuatro literales, con tilde y capitalización exactas — los alias
   * cortos del proveedor legacy (docs/ropa/art/electro) los rechaza.
   */
  declaracion_jurada?: ShalomDeclaracion;
  /** Clave de retiro de 4 dígitos que presenta el destinatario en agencia. */
  clave?: string;
}

export type ShalomDeclaracion =
  | 'Documentos'
  | 'Ropa'
  | 'Artículos de uso personal'
  | 'Electrodomésticos';

// Payload para el registro masivo (POST /account/register-bulk).
export interface ShalomBulkInput {
  instanceId: string;
  securityCode?: string;
  shipments: any[];
}

// Datos para registrar la cuenta Shalom Pro del negocio como instancia.
export interface ShalomInstanciaInput {
  name: string;
  username: string;
  password: string;
}

/**
 * Cliente del proveedor Shalom API (https://api.shalom-api.lat) — versión NUEVA.
 *
 * Autenticación: header `x-api-key` (una sola API key global, en SHALOM_LAT_API_KEY).
 * Para TRACKING, AGENCIAS y COTIZACIÓN **no se necesita** cuenta de
 * Shalom Pro ni credenciales del negocio: basta la API key. Crear envíos
 * (POST /account/register) requiere credenciales del cliente vía /instances, y
 * el RÓTULO (`/track/label`) y el COMPROBANTE (`/track/voucher`) exigen el
 * `instanceId` de esa cuenta en el querystring (sin él responde 400 "querystring
 * must have required property 'instanceId'").
 *
 * Endpoints usados:
 *  - GET  /agencies                              → lista de agencias
 *  - POST /track            { orderNumber, orderCode }        → tracking + timeline
 *  - GET  /track/voucher?orderNumber=&orderCode=&instanceId=  → comprobante (PDF)
 *  - GET  /track/label?orderNumber=&orderCode=&instanceId=    → etiqueta (PDF)
 *  - POST /account/quote    { origin, destination }          → cotización
 *  - POST /instances        { name, username, password }     → conectar cuenta Pro
 *  - POST /instances/login  { instanceId }                    → reabrir sesión Pro
 *  - POST /account/register { instanceId, origen, destino, … } → crear guía (Pro)
 *  - POST /account/register-bulk                              → crear guías en lote
 *  - POST /account/pending-shipments { instanceId }           → pendientes de la cuenta
 *  - GET  /account/dni/:dni                                   → validar destinatario
 */
@Injectable()
export class ShalomLatService {
  constructor(@Optional() private readonly prisma?: PrismaService) {}

  /** Salud del intermediario (ver disponibilidad-courier.ts). */
  private readonly salud = new SaludCourier();
  /** Intermediario principal desde el 20-11 (mathyu.client.ts); .lat queda de respaldo. */
  private readonly mathyu = new MathyuClient();

  /** ¿Está caído? Para avisarlo en el panel. */
  estadoServicio() {
    return this.salud.estado();
  }

  /** Sondeo para el aviso del panel (sondeo-courier.ts). */
  private readonly sondeo = new SondeoCourier(() => this.baseUrl);
  private readonly sondeoMathyu = new SondeoCourier(() => this.mathyu.baseUrl);
  /** Shalom está "caído" para el panel solo si no responde ninguno de los dos intermediarios. */
  async revisarDisponibilidad() {
    const lat = await this.sondeo.revisar();
    if (!lat.caido || !this.mathyu.activo) return lat;
    const m = await this.sondeoMathyu.revisar();
    return m.caido ? lat : { caido: false, desde: null, revisadoEn: m.revisadoEn };
  }

  /**
   * ¿Mathyu falla también en una lectura? Se usa antes de mandar por .lat una
   * guía que Mathyu no pudo crear (respaldo-lat.ts): si las agencias responden,
   * la caída no es general y la guía se queda pendiente.
   */
  async mathyuNoResponde(): Promise<boolean> {
    try {
      await this.mathyu.agenciasShalom();
      return false;
    } catch (e: any) {
      return Boolean(e?.courierCaido) || e?.mathyuStatus == null;
    }
  }

  /** El intermediario principal (Mathyu), para crear guías y bajar documentos desde ShalomService. */
  get mathyuCliente(): MathyuClient {
    return this.mathyu;
  }

  private readonly logger = new Logger(ShalomLatService.name);
  private agenciasCache: ShalomAgencia[] | null = null;
  private lastCacheTime = 0;
  private readonly CACHE_TTL_MS = 12 * 60 * 60 * 1000;
  // Consultas de /track en curso, por empresa+orden: track() y las descargas
  // piden lo mismo; deduplicar evita disparar varias cadenas contra un upstream
  // ya degradado.
  private trackInFlight = new Map<string, Promise<any>>();

  // Estados transitorios que vale la pena reintentar.
  private readonly RETRYABLE_STATUS = new Set([404, 429, 500, 502, 503, 504]);

  private get baseUrl(): string {
    return (
      process.env.SHALOM_LAT_BASE_URL ?? 'https://api.shalom-api.lat'
    ).replace(/\/$/, '');
  }
  private get apiKey(): string {
    return process.env.SHALOM_LAT_API_KEY ?? '';
  }

  /** Headers base: API key + JSON. */
  private headers(): Record<string, string> {
    return { 'x-api-key': this.apiKey, 'Content-Type': 'application/json' };
  }

  /**
   * .lat sin plan: hasta cuándo no se le pregunta (06-12: 403 "El plan ha
   * expirado" a todo). El negocio dejó .lat; queda solo como respaldo y, sin
   * plan, ni eso. `SHALOM_LAT=off` lo apaga del todo.
   */
  private latSinPlanHasta = 0;
  private readonly PAUSA_LAT_SIN_PLAN_MS = 30 * 60_000;

  /** ¿Se puede usar .lat ahora? */
  latDisponible(ahora = Date.now()): boolean {
    if (String(process.env.SHALOM_LAT ?? '').toLowerCase() === 'off') return false;
    return ahora >= this.latSinPlanHasta;
  }

  /** Petición cruda al proveedor. Lanza un Error con `.shalomStatus` en fallo. */
  private async request(
    method: string,
    path: string,
    opts: { body?: object } = {},
  ): Promise<Response> {
    if (!this.latDisponible()) throw errorLatNoDisponible();
    // Corte rápido: si acaba de no responder, no se espera de nuevo (ver SaludCourier).
    if (this.salud.enPausa()) {
      const err: any = new Error(`Shalom no respondió hace un momento`);
      err.courierCaido = true;
      throw err;
    }
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: this.headers(),
        signal: AbortSignal.timeout(TIMEOUT_COURIER_MS),
        ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
      });
    } catch (e: any) {
      // Sin respuesta (timeout o red caída): es caída del courier, no se reintenta
      // para no pasar de TIMEOUT_COURIER_MS por intento.
      this.salud.fallo(new Date(), true);
      this.logger.error(`Shalom ${method} ${path} → sin respuesta (${e?.name ?? e?.message})`);
      const err: any = new Error(`Shalom no respondió`);
      err.courierCaido = true;
      throw err;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      // El proveedor devuelve { error: "mensaje" } o { error: "Bad Request",
      // message: "el detalle" }: el detalle es lo único útil para el usuario.
      let mensaje = '';
      try {
        const cuerpo = JSON.parse(text);
        mensaje = cuerpo?.message || cuerpo?.error || '';
      } catch {
        /* body no-JSON (p. ej. un PDF de error) */
      }
      this.logger.error(
        `Shalom ${method} ${path} → ${res.status} ${text.slice(0, 300)}`,
      );
      if (esEstadoDeCaida(res.status)) this.salud.fallo();
      const err: any = new Error(mensaje || `Shalom respondió ${res.status}`);
      err.shalomStatus = res.status;
      if (esLatSinPlan(err)) {
        // No es Shalom caído ni datos mal: .lat dejó de estar contratado.
        if (this.latDisponible()) {
          this.logger.warn(`shalom-api.lat sin plan ("${mensaje}"): no se usa por ${this.PAUSA_LAT_SIN_PLAN_MS / 60_000} min`);
        }
        this.latSinPlanHasta = Date.now() + this.PAUSA_LAT_SIN_PLAN_MS;
        throw errorLatNoDisponible();
      }
      throw err;
    }
    this.salud.exito();
    return res;
  }

  /** Petición con reintento ante estados transitorios (backoff incremental). */
  private async requestConReintento(
    method: string,
    path: string,
    opts: { body?: object } = {},
  ): Promise<Response> {
    let lastErr: any;
    for (let intento = 0; intento < 3; intento++) {
      try {
        return await this.request(method, path, opts);
      } catch (err: any) {
        lastErr = err;
        if (!(this.RETRYABLE_STATUS.has(err?.shalomStatus) || esEstadoDeCaida(err?.shalomStatus))) throw err;
        this.logger.warn(
          `Shalom ${err?.shalomStatus} en ${path}: reintentando (${intento + 1}/3)…`,
        );
        await new Promise((r) => setTimeout(r, 800 * (intento + 1)));
      }
    }
    throw lastErr;
  }

  /** Traduce un error del proveedor a un mensaje claro para el usuario final. */
  private mensajeShalom(err: any, doc: string): string {
    const s = err?.shalomStatus;
    // .lat sin plan: nunca se muestra su "El plan ha expirado".
    if (esLatSinPlan(err)) {
      return `No se pudo completar ${doc}: Shalom no responde por esa vía ahora. Intenta de nuevo más tarde.`;
    }
    if (esCaidaDelCourier(err, 'shalomStatus')) {
      return `${mensajeCaida('SHALOM', this.salud.estado().desde)} Intenta de nuevo en unos minutos.`;
    }
    if (s === 404) {
      return `No se pudo obtener ${doc}. Verifica el N° de orden y la clave, o intenta de nuevo en unos minutos.`;
    }
    if (s === 403) {
      // 403 casi siempre es un límite del plan contratado con el proveedor
      // (p. ej. "Tu plan permite 0 instancias"): su texto es más útil que el nuestro.
      return (
        err?.message ||
        'Tu plan de Shalom API no permite esta operación. Contacta al administrador.'
      );
    }
    if (s === 409) {
      return 'La sesión de tu cuenta Shalom Pro venció. Vuelve a conectarla en Configuración para descargar el documento.';
    }
    if (s === 401) {
      return mensajeIngresoRechazado(err?.message);
    }
    return err?.message || `No se pudo obtener ${doc} de Shalom.`;
  }

  /** Agencias Shalom ya usadas en despachos (id + etiqueta guardada): último recurso. */
  private async agenciasDelHistorial(): Promise<ShalomAgencia[]> {
    if (!this.prisma) return [];
    const filas = await this.prisma.$queryRaw<{ terId: string; etiqueta: string }[]>`
      SELECT DISTINCT ON ("shalomAgenciaDestinoId") "shalomAgenciaDestinoId" AS "terId", "agenciaDestino" AS etiqueta
      FROM "EnvioDespacho"
      WHERE "shalomAgenciaDestinoId" IS NOT NULL AND "shalomAgenciaDestinoId" <> ''
        AND "agenciaDestino" IS NOT NULL AND "agenciaDestino" <> ''
      ORDER BY "shalomAgenciaDestinoId", "id" DESC`.catch(() => []);
    return filas.map((f) => agenciaDesdeEtiqueta(f.terId, f.etiqueta)).filter((a) => a.terId && a.nombre)
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  // ─── Agencias ──────────────────────────────────────────────────────────────
  // Mathyu (principal) con reintentos; .lat solo si sigue disponible. La última
  // lista buena se guarda (CatalogoCourier) y se usa cuando ninguno responde.
  //
  // 06-12 18:20: "Shalom no responde ahora y no hay lista guardada" con 572
  // agencias guardadas: el panel corta a los 12 s y aquí se esperaba a Mathyu
  // hasta 25 s (más .lat) antes de mirar la lista guardada. Ahora, si hay una
  // lista, se espera a Mathyu como mucho ESPERA_CON_RESPALDO_MS y luego se
  // responde con ella mientras Mathyu sigue en segundo plano.

  /** Pedido a Mathyu en curso (lo comparten el panel, la guía y el reintento de fondo). */
  private agenciasEnCurso: Promise<ShalomAgencia[]> | null = null;
  /** Tras un fallo, la lista guardada sale al instante por un rato (sin esperar de nuevo). */
  private agenciasPausaHasta = 0;
  /** Primer fallo seguido de las agencias (para el aviso del panel). */
  private agenciasFalloDesde: Date | null = null;
  private readonly PAUSA_AGENCIAS_MS = 60_000;
  private readonly ESPERA_CON_RESPALDO_MS = 8_000;
  private readonly TIMEOUT_AGENCIAS_MATHYU_MS = 15_000;
  private readonly REINTENTOS_AGENCIAS_MATHYU = 3;
  /** Pausa entre intentos a Mathyu (backoff corto). Se puede bajar en pruebas. */
  pausaReintentoAgenciasMs = (intento: number) => 500 * 3 ** intento;

  async getAgencias(): Promise<{
    success: boolean;
    data: ShalomAgencia[];
    total?: number;
    /** De dónde salió la lista cuando el courier no respondió. */
    respaldo?: { origen: 'memoria' | 'guardada' | 'historial'; guardadoEn: Date | null };
    /** Estado del intermediario cuando falló (para el aviso del panel). */
    caida?: { caido: boolean; desde: Date | null; mensaje: string };
  }> {
    const now = Date.now();
    const lista = (data: ShalomAgencia[]) => ({ success: true, data, total: data.length });
    if (this.agenciasCache && now - this.lastCacheTime < this.CACHE_TTL_MS) return lista(this.agenciasCache);

    // Servidor recién reiniciado: la lista guardada, si es de las últimas 12 h,
    // vale igual que una recién pedida.
    const guardada = this.agenciasCache ? null : await leerAgencias<ShalomAgencia>(this.prisma, 'SHALOM').catch(() => null);
    const guardadaEn = guardada?.guardadoEn ? new Date(guardada.guardadoEn).getTime() : 0;
    if (guardada && guardadaEn && now - guardadaEn < this.CACHE_TTL_MS) {
      this.agenciasCache = guardada.data;
      this.lastCacheTime = guardadaEn;
      return lista(guardada.data);
    }
    const respaldo: { data: ShalomAgencia[]; origen: 'memoria' | 'guardada'; guardadoEn: Date | null } | null =
      this.agenciasCache
        ? { data: this.agenciasCache, origen: 'memoria', guardadoEn: new Date(this.lastCacheTime) }
        : guardada
          ? { data: guardada.data, origen: 'guardada', guardadoEn: guardada.guardadoEn }
          : null;
    const conRespaldo = (r: { data: ShalomAgencia[]; origen: 'memoria' | 'guardada' | 'historial'; guardadoEn: Date | null }) => ({
      success: true,
      data: r.data,
      total: r.data.length,
      respaldo: { origen: r.origen, guardadoEn: r.guardadoEn },
      caida: this.caidaAgencias(),
    });

    // Mathyu acaba de fallar: se responde con la lista que hay, sin volver a
    // esperar; el reintento sigue en segundo plano.
    if (respaldo && now < this.agenciasPausaHasta) {
      void this.refrescarAgencias().catch(() => undefined);
      return conRespaldo(respaldo);
    }
    try {
      return lista(await this.refrescarAgencias(respaldo ? this.ESPERA_CON_RESPALDO_MS : undefined));
    } catch (error: any) {
      this.agenciasPausaHasta = Date.now() + this.PAUSA_AGENCIAS_MS;
      if (!this.agenciasFalloDesde) this.agenciasFalloDesde = new Date();
      this.logger.warn(`Agencias Shalom: sin respuesta de los intermediarios (${error?.message})${respaldo ? `; se usa la lista ${respaldo.origen}` : ''}`);
      if (respaldo) return conRespaldo(respaldo);
      // Nunca se guardó una lista: las agencias que ya se usaron en despachos.
      const historial = await this.agenciasDelHistorial();
      if (historial.length) return conRespaldo({ data: historial, origen: 'historial', guardadoEn: null });
      return { success: false, data: [], caida: this.caidaAgencias() };
    }
  }

  private caidaAgencias() {
    const desde = this.agenciasFalloDesde ?? this.salud.estado().desde;
    return { caido: true, desde, mensaje: mensajeCaida('SHALOM', desde) };
  }

  /**
   * Pide la lista (una sola consulta a la vez). Con `esperaMs`, deja de
   * esperar a ese tope pero la consulta sigue: si llega, queda en memoria y
   * guardada para el siguiente pedido.
   */
  private refrescarAgencias(esperaMs?: number): Promise<ShalomAgencia[]> {
    if (!this.agenciasEnCurso) {
      this.agenciasEnCurso = this.cargarAgencias().finally(() => {
        this.agenciasEnCurso = null;
      });
      // Si nadie la espera (se cortó por tiempo), su error no queda suelto.
      this.agenciasEnCurso.catch(() => undefined);
    }
    const enCurso = this.agenciasEnCurso;
    if (!esperaMs) return enCurso;
    let timer: NodeJS.Timeout | undefined;
    const tope = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Shalom no respondió en ${Math.round(esperaMs / 1000)} s`)), esperaMs);
    });
    return Promise.race([enCurso, tope]).finally(() => clearTimeout(timer));
  }

  /** Mathyu con reintentos cortos; si no, .lat (si todavía está disponible). */
  private async cargarAgencias(): Promise<ShalomAgencia[]> {
    let ultimoError: any = null;
    if (this.mathyu.activo) {
      for (let intento = 0; intento < this.REINTENTOS_AGENCIAS_MATHYU; intento++) {
        try {
          const lista = await this.mathyu.agenciasShalom(this.TIMEOUT_AGENCIAS_MATHYU_MS);
          if (lista.length) return this.recordarAgencias(lista, 'Mathyu');
          ultimoError = new Error('Mathyu devolvió la lista de agencias vacía');
        } catch (e: any) {
          ultimoError = e;
          // Un 4xx (key, plan) no se arregla reintentando.
          if (e?.mathyuStatus != null && !e?.courierCaido) break;
        }
        if (intento < this.REINTENTOS_AGENCIAS_MATHYU - 1) {
          await new Promise((r) => setTimeout(r, this.pausaReintentoAgenciasMs(intento)));
        }
      }
      this.logger.warn(`Mathyu no respondió agencias Shalom (${ultimoError?.message})`);
    }
    if (this.latDisponible()) {
      try {
        return this.recordarAgencias(await this.agenciasLat(), '.lat');
      } catch (e: any) {
        if (esLatSinPlan(e)) this.logger.warn('Agencias Shalom: .lat no disponible (sin plan); no se usa');
        else this.logger.error('Error Shalom agencias (.lat)', e?.message);
        ultimoError = ultimoError ?? e;
      }
    }
    throw ultimoError ?? new Error('No hay intermediario de Shalom configurado');
  }

  /** Lista buena: queda en memoria y guardada (sobrevive a reinicios con el courier caído). */
  private recordarAgencias(lista: ShalomAgencia[], fuente: string): ShalomAgencia[] {
    this.agenciasCache = lista;
    this.lastCacheTime = Date.now();
    this.agenciasPausaHasta = 0;
    this.agenciasFalloDesde = null;
    void guardarAgencias(this.prisma, 'SHALOM', lista).catch((e) =>
      this.logger.warn(`No se guardó el respaldo de agencias Shalom (${fuente}): ${e?.message}`),
    );
    return lista;
  }

  // GET /agencies (.lat) → { success, total, data: [ { ter_id, lugar, zona,
  //   provincia, departamento, direccion, telefono, latitud, longitud } ] }
  private async agenciasLat(): Promise<ShalomAgencia[]> {
    // Sin key privada se puede usar el listado público (misma forma).
    const path = this.apiKey ? '/agencies' : '/public/agencies';
    {
      const res = await this.requestConReintento('GET', path);
      const raw = await res.json();
      const items: any[] = Array.isArray(raw)
        ? raw
        : (raw?.data ?? raw?.resultados ?? raw?.agencias ?? []);
      const lista = items.map((a): ShalomAgencia => {
        // `lugar_over` es el nombre con el que Shalom registra la agencia en sus
        // guías y rótulos (CARABAYLLO ESTABLO); `lugar` es otro texto (CARABAYLLO)
        // que confundía entre sus 7 agencias de ese distrito.
        // Trae espacios dobles y duros, y a veces vacíos: `??` no alcanza.
        const primero = (...valores: unknown[]) =>
          valores.map((v) => String(v ?? '').replace(/\s+/g, ' ').trim()).find((v) => v !== '') ?? '';
        const nombre = primero(a.lugar_over, a.lugar, a.nombre);
        const nombreAnterior = primero(a.lugar, a.lugar_over, a.nombre);
        const dep = String(a.departamento ?? '');
        const prov = String(a.provincia ?? '');
        const dist = String(a.zona ?? a.distrito ?? '');
        return {
          terId: String(a.ter_id ?? a.id ?? a.terminal_id ?? ''),
          nombre,
          departamento: dep,
          provincia: prov,
          distrito: dist,
          estado: String(a.estado ?? ''),
          aereo: Boolean(a.aereo),
          label: [nombre, prov, dep].filter(Boolean).join(' - '),
          nombreAnterior,
          labelAnterior: [nombreAnterior, prov, dep].filter(Boolean).join(' - '),
          direccion: a.direccion ? String(a.direccion) : undefined,
          telefono: a.telefono ? String(a.telefono) : undefined,
          latitud: a.latitud ? String(a.latitud) : undefined,
          longitud: a.longitud ? String(a.longitud) : undefined,
        };
      });
      this.logger.log(`Shalom (.lat): ${lista.length} agencias`);
      return lista;
    }
  }

  // ─── Tracking ────────────────────────────────────────────────────────────────
  // POST /track { orderNumber, orderCode } → orden completa + timeline de estados.
  private async obtenerTrackingRaw(
    orderNumber: string,
    orderCode: string,
    empresaId?: number,
  ): Promise<any> {
    const dedupeKey = `${empresaId ?? 'env'}:${orderNumber}:${orderCode}`;
    const enCurso = this.trackInFlight.get(dedupeKey);
    if (enCurso) return enCurso;

    const promesa = this.requestConReintento('POST', '/track', {
      body: { orderNumber, orderCode },
    }).then((res) => res.json());
    this.trackInFlight.set(dedupeKey, promesa);
    try {
      return await promesa;
    } finally {
      this.trackInFlight.delete(dedupeKey);
    }
  }

  async track(
    orderNumber: string,
    orderCode: string,
    empresaId?: number,
  ): Promise<any> {
    // Mathyu primero; si no responde, .lat. Sin `ose_id` en la respuesta de
    // Mathyu: ese dato queda guardado en el despacho al crear la guía.
    let errorMathyu: any = null;
    if (this.mathyu.activo) {
      try {
        return await this.mathyu.trackShalom(orderNumber, orderCode);
      } catch (e: any) {
        // Un 4xx de Mathyu es una respuesta (guía no encontrada, código mal), no una caída.
        if (e?.mathyuStatus != null && !e?.courierCaido) {
          throw new BadRequestException(e?.message || 'Shalom no encontró la guía. Verifica el N° de orden y el código.');
        }
        errorMathyu = e;
        this.logger.warn(`Mathyu no respondió /track ${orderNumber} (${e?.message})${this.latDisponible() ? '; se intenta con .lat' : ''}`);
      }
    }
    // Sin .lat (sin plan desde el 06-12): el error que vale es el de Mathyu.
    if (errorMathyu && !this.latDisponible()) throw this.errorRastreoMathyu(errorMathyu);
    try {
      const raw = await this.obtenerTrackingRaw(orderNumber, orderCode, empresaId);
      // Verificado con orden real: la API devuelve
      //   { search: { success, message, data: { ose_id, contenido, origen, destino,
      //     destinatario, entregado, ... } },
      //     statuses: { success, message, data: { registrado, origen, transito,
      //     destino, entregado, ... (cada uno { fecha }) } } }
      // Tanto el frontend (ShalomTrackingModal) como derivarEstadoShalom ya
      // desenvuelven `.data`, así que devolvemos la forma anidada tal cual y solo
      // elevamos `ose_id` (que el frontend usa para descargar comprobante/etiqueta).
      // `?? raw?.xxx` mantiene compatibilidad si el proveedor devolviera la forma plana.
      const searchData = raw?.search?.data ?? raw?.search ?? {};
      const oseId =
        searchData?.ose_id ?? raw?.ose_id ?? raw?.order?.ose_id ?? null;
      return {
        success: true,
        search: raw?.search ?? {},
        statuses: raw?.statuses ?? {},
        order: searchData,
        ose_id: oseId,
      };
    } catch (error: any) {
      // .lat sin plan no tapa lo que dijo Mathyu.
      if (errorMathyu && esLatSinPlan(error)) throw this.errorRastreoMathyu(errorMathyu);
      this.logger.error('Error Shalom /track', error?.message);
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(this.mensajeShalom(error, 'el tracking'));
    }
  }

  /** Mathyu no pudo rastrear (5xx o sin respuesta): su mensaje, si lo dio, va al usuario. */
  private errorRastreoMathyu(e: any) {
    const detalle = e?.mathyuStatus != null && e?.message ? ` Shalom dice: ${e.message}.` : '';
    return excepcionCaida('SHALOM', `${detalle} Intenta de nuevo en unos minutos.`.trim());
  }

  // ─── Documentos ──────────────────────────────────────────────────────────────
  // GET /track/voucher → comprobante (PDF). GET /track/label → etiqueta (PDF).
  private async fetchDocumento(
    path: string,
    orderNumber: string,
    orderCode: string,
    instanceId?: string,
    oseId?: string,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    const qs = new URLSearchParams({
      ...(oseId ? { ose_id: oseId } : { orderNumber, orderCode }),
      ...(instanceId ? { instanceId } : {}),
    }).toString();
    const res = await this.requestConReintento('GET', `${path}?${qs}`);
    const contentType = res.headers.get('content-type') || 'application/pdf';
    const buffer = Buffer.from(await res.arrayBuffer());
    return { buffer, contentType };
  }

  // Comprobante del envío (GET /track/voucher). Exige `instanceId`: Shalom lo
  // entrega con la sesión de la cuenta Pro. `ose_id` también sirve para guías
  // recién creadas, que aún no salen en el rastreo público.
  async ticketImage(
    orderNumber: string,
    orderCode: string,
    instanceId: string,
    oseId?: string,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    try {
      return await this.fetchDocumento('/track/voucher', orderNumber, orderCode, instanceId, oseId);
    } catch (err: any) {
      if (err instanceof HttpException) throw err;
      // Sin .lat: ShalomService decide qué decir (dónde bajarlo a mano).
      if (esLatSinPlan(err)) throw errorLatNoDisponible();
      throw new BadRequestException(this.mensajeShalom(err, 'el comprobante'));
    }
  }

  // Etiqueta / rótulo del envío (GET /track/label?instanceId=... → PDF).
  // Igual que /track/voucher, este endpoint exige `instanceId` en el
  // querystring (400 "querystring must have required property 'instanceId'"
  // si se omite) — verificado contra la API real.
  async label(
    orderNumber: string,
    orderCode: string,
    instanceId?: string,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    try {
      return await this.fetchDocumento('/track/label', orderNumber, orderCode, instanceId);
    } catch (err: any) {
      if (err instanceof HttpException) throw err;
      // Sin .lat: ShalomService decide qué decir (dónde bajarlo a mano).
      if (esLatSinPlan(err)) throw errorLatNoDisponible();
      throw new BadRequestException(this.mensajeShalom(err, 'la etiqueta'));
    }
  }

  // ─── Cotización de tarifa ──────────────────────────────────────────────────
  // POST /account/quote { origin, destination }
  async quote(origin: number, destination: number): Promise<any> {
    try {
      const res = await this.requestConReintento('POST', '/account/quote', {
        body: { origin: Number(origin), destination: Number(destination) },
      });
      return await res.json();
    } catch (error: any) {
      this.logger.error('Error Shalom /account/quote', error?.message);
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(this.mensajeShalom(error, 'la cotización'));
    }
  }

  // ─── Instancias (cuenta Shalom Pro del negocio) ────────────────────────────
  // Crear guías NO está cubierto por la API key global: el proveedor necesita la
  // cuenta Shalom Pro del negocio registrada como "instancia" (mantiene la sesión
  // con navegador headless). Solo se usa en planes que lo habilitan.

  /** POST /instances → registra la cuenta Shalom Pro y devuelve el instanceId. */
  async crearInstancia(input: ShalomInstanciaInput): Promise<any> {
    try {
      const res = await this.requestConReintento('POST', '/instances', {
        body: {
          name: input.name,
          username: input.username,
          password: input.password,
        },
      });
      return await res.json();
    } catch (error: any) {
      this.logger.error('Error Shalom /instances', error?.message);
      if (error instanceof HttpException) throw error;
      // El cupo de instancias es de NUESTRO contrato con el proveedor, no del
      // plan del empresario: mostrarle "Tu plan permite N instancias" lo manda a
      // revisar su propio plan. El mensaje crudo queda en el log de arriba.
      if (/instancias?/i.test(String(error?.message ?? '')) &&
          /l[ií]mite|permite/i.test(String(error?.message ?? ''))) {
        throw new BadRequestException(
          'La generación de guías no está disponible en este momento. Contacta a soporte.',
        );
      }
      throw new BadRequestException(
        this.mensajeShalom(error, 'la conexión con tu cuenta Shalom Pro'),
      );
    }
  }

  /**
   * DELETE /instances { instanceId } → elimina la instancia en el proveedor.
   * Importante: el cupo de instancias del plan se cuenta por instancias vivas,
   * así que sin esto desconectar en el panel dejaría el cupo ocupado para siempre.
   */
  async eliminarInstancia(instanceId: string): Promise<any> {
    try {
      const res = await this.requestConReintento('DELETE', '/instances', {
        body: { instanceId },
      });
      return await res.json().catch(() => ({ success: true }));
    } catch (error: any) {
      this.logger.error('Error Shalom DELETE /instances', error?.message);
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(
        this.mensajeShalom(error, 'la desconexión de tu cuenta Shalom Pro'),
      );
    }
  }

  /**
   * POST /instances/login → fuerza el login y regraba la sesión. No hace falta
   * en el flujo normal (el proveedor auto-recupera la sesión si guardó las
   * credenciales); se usa para el botón "reconectar".
   */
  async loginInstancia(
    instanceId: string,
    username?: string,
    password?: string,
  ): Promise<any> {
    try {
      const res = await this.requestConReintento('POST', '/instances/login', {
        body: {
          instanceId,
          ...(username ? { username } : {}),
          ...(password ? { password } : {}),
        },
      });
      return await res.json();
    } catch (error: any) {
      this.logger.error('Error Shalom /instances/login', error?.message);
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(
        this.mensajeShalom(error, 'el inicio de sesión en Shalom Pro'),
      );
    }
  }

  // ─── Crear envío ────────────────────────────────────────────────────────────
  // POST /account/register { instanceId, origen, destino, destinatario, productos }
  // Resuelve destinatario por DNI, calcula la tarifa y confirma la orden.
  async createOrder(input: ShalomOrderInput): Promise<any> {
    try {
      const res = await this.requestConReintento('POST', '/account/register', {
        body: { ...input },
      });
      return await res.json();
    } catch (error: any) {
      this.logger.error('Error Shalom /account/register', error?.message);
      if (error instanceof HttpException) throw error;
      // Shalom caído: 503 con código, para dejar la guía pendiente y reintentarla.
      if (esCaidaDelCourier(error, 'shalomStatus')) throw excepcionCaida('SHALOM', '', this.salud.estado().desde);
      // Solo se llega aquí con Mathyu caído: sin .lat, la guía queda pendiente.
      if (esLatSinPlan(error)) throw excepcionCaida('SHALOM', 'La guía quedó pendiente y se reintenta sola.');
      throw new BadRequestException(this.mensajeShalom(error, 'el registro del envío'));
    }
  }

  // POST /account/register-bulk { instanceId, securityCode, shipments[] }
  async createOrderBulk(input: ShalomBulkInput): Promise<any> {
    try {
      const res = await this.requestConReintento(
        'POST',
        '/account/register-bulk',
        { body: { ...input } },
      );
      return await res.json();
    } catch (error: any) {
      this.logger.error('Error Shalom /account/register-bulk', error?.message);
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(
        this.mensajeShalom(error, 'el registro masivo de envíos'),
      );
    }
  }

  /** POST /account/pending-shipments → envíos pendientes de la cuenta conectada. */
  async pendingShipments(instanceId: string): Promise<any> {
    try {
      const res = await this.requestConReintento(
        'POST',
        '/account/pending-shipments',
        { body: { instanceId } },
      );
      return await res.json();
    } catch (error: any) {
      this.logger.error('Error Shalom /account/pending-shipments', error?.message);
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(
        this.mensajeShalom(error, 'los envíos pendientes'),
      );
    }
  }

  private catalogoCache = new Map<
    string,
    { data: Record<string, string>; time: number }
  >();
  private readonly CATALOGO_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

  /**
   * Catálogo de productos de la cuenta (nombres reales, ej. "MINI PAQUETERIA
   * XS"). Shalom no tiene endpoint para esto (todas las rutas /products dan
   * 404), pero al registrar con un id que existe en el sistema y NO en la
   * cuenta responde "Ingrese un producto válido" y adjunta la lista completa.
   * La sonda usa documento falso a propósito: falla la validación y por eso
   * NO crea ninguna orden. Es propia de la cuenta (no de la ruta), así que se
   * cachea por instancia.
   */
  async catalogoProductos(
    instanceId: string,
    origen: number,
    destino: number,
  ): Promise<Record<string, string>> {
    const cacheado = this.catalogoCache.get(instanceId);
    if (cacheado && Date.now() - cacheado.time < this.CATALOGO_CACHE_TTL_MS) {
      return cacheado.data;
    }
    const res = await fetch(`${this.baseUrl}/account/register`, {
      method: 'POST',
      headers: this.headers(),
      signal: AbortSignal.timeout(TIMEOUT_COURIER_MS),
      body: JSON.stringify({
        instanceId,
        origen,
        destino,
        documento: '00000000',
        name: 'X',
        firstname: 'X',
        lastname: 'X',
        phone: 900000000,
        // Id que existe en Shalom pero no en ninguna cuenta: dispara el listado.
        tipo_producto: 4,
        cantidad: 1,
      }),
    });
    const body = await res.json().catch(() => ({}));
    const data = body?.data;
    const catalogo =
      data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    if (Object.keys(catalogo).length) {
      this.catalogoCache.set(instanceId, { data: catalogo, time: Date.now() });
    }
    return catalogo;
  }

  /** GET /account/dni/:dni → valida el documento del destinatario (RENIEC). */
  async consultarDni(dni: string): Promise<any> {
    try {
      const res = await this.requestConReintento(
        'GET',
        `/account/dni/${encodeURIComponent(dni)}`,
      );
      return await res.json();
    } catch (error: any) {
      this.logger.error('Error Shalom /account/dni', error?.message);
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(this.mensajeShalom(error, 'el DNI'));
    }
  }
}
