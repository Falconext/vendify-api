import {
  Optional,
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { separarGuiaOlva } from './olva.util';
import { esCaidaDelCourier, esEstadoDeCaida, excepcionCaida, mensajeCaida, SaludCourier, TIMEOUT_COURIER_MS } from '../common/couriers/disponibilidad-courier';
import { SondeoCourier } from '../common/couriers/sondeo-courier';
import { MathyuClient } from '../common/couriers/mathyu.client';
import { guardarAgencias, leerAgencias } from '../common/couriers/respaldo-agencias';
import { PrismaService } from '../prisma/prisma.service';

/** Agencia Olva normalizada para el frontend (misma forma que ShalomAgencia). */
export interface OlvaAgencia {
  /** Código de agencia Olva — es el identificador que pide POST /shipments. */
  codigo: string;
  nombre: string;
  tipo: string;
  departamento: string;
  provincia: string;
  distrito: string;
  ubigeo: string;
  direccion?: string;
  telefono?: string;
  latitud?: number;
  longitud?: number;
  /** Sede a la que pertenece la agencia (la usa el flujo de carrito). */
  sedeId?: string;
  sedeCodigo?: string;
  label: string;
}

/** Payload de POST /shipments (entrega en agencia). Ver armar-envio.ts. */
export interface OlvaShipmentInput {
  sender: {
    documentType: 'ruc' | 'dni';
    documentNumber: string;
    firstNames: string;
    lastName: string;
    phone?: string;
    email?: string;
  };
  recipient: {
    documentNumber: string;
    documentTypeCode: '4' | '6';
    fullName: string;
    phone: string;
    email?: string;
  };
  origin: { headquarterId?: string; agencyCode?: string };
  destination: { agencyCode: string };
  package: {
    weightKg: number;
    shipmentType: number;
    sizeId: string;
    articleId: number;
    description: string;
    declaredValue: number;
  };
  whoPays: 'DESTINATION';
  deliveryType: 'O';
  pin?: string;
  confirm?: boolean;
}

/** Cotización de POST /catalog/calculate. */
export interface OlvaCotizacionInput {
  ubigeo_code_origin: string;
  ubigeo_code_destiny: string;
  /** D = domicilio, O = oficina/tienda. */
  delivery_type: 'D' | 'O';
  shipment_type: number;
  weight: number;
  partner_rate: boolean;
}

/**
 * Cliente del proveedor Olva API (https://api.olva-api.lat).
 *
 * Autenticación: header `x-api-key` (una sola API key global, en OLVA_API_KEY).
 * Igual que en Shalom, el rastreo, el catálogo de agencias y la cotización se
 * cubren con la API key; lo que separa los planes es CREAR guías, que se gatea
 * en `OlvaService` (solo Corporativo) — el proveedor no exige cuenta por negocio.
 *
 * Endpoints usados:
 *  - GET  /agencies?department&province&district&q  → catálogo de agencias
 *  - GET  /agencies/nearest?lat&lng&limit           → agencias más cercanas
 *  - GET  /tracking/{nro}?fresh&year                → estado + eventos de una guía
 *  - POST /tracking/bulk    { trackingNumbers[] }   → hasta 50 guías por llamada
 *  - POST /catalog/calculate                        → cotización antes de registrar
 *  - GET  /catalog/ubigeos                          → ubigeos de Perú
 *  - GET  /catalog/article-categories               → categorías de contenido
 *  - GET  /catalog/standard-sizes                   → tamaños estándar de paquete
 *  - GET  /person/{tipoDoc}/{nroDoc}                → datos por DNI/RUC
 *  - POST /shipments        { sender, recipient, package, … } → registrar guía
 *  - POST /shipments/bulk   { shipments[] }         → hasta 25 guías por lote
 */
@Injectable()
export class OlvaApiService {
  constructor(@Optional() private readonly prisma?: PrismaService) {}

  /** Salud del intermediario (ver disponibilidad-courier.ts). */
  private readonly salud = new SaludCourier();

  /** ¿Está caído? Para avisarlo en el panel. */
  estadoServicio() {
    return this.salud.estado();
  }

  /** Mathyu primero para agencias y rastreo (mathyu.client.ts); .lat de respaldo y para crear envíos. */
  private readonly mathyu = new MathyuClient();
  get mathyuActivo(): boolean {
    return this.mathyu.activoPara('olva');
  }
  /** El intermediario principal (Mathyu), para registrar envíos y bajar el rótulo desde OlvaService. */
  get mathyuCliente(): MathyuClient {
    return this.mathyu;
  }

  /** Sondeo para el aviso del panel (sondeo-courier.ts). */
  private readonly sondeo = new SondeoCourier(() => this.baseUrl);
  private readonly sondeoMathyu = new SondeoCourier(() => this.mathyu.baseUrl);
  /** Olva está "caído" para el panel solo si no responde ninguno de los dos intermediarios. */
  async revisarDisponibilidad() {
    const lat = await this.sondeo.revisar();
    if (!lat.caido || !this.mathyuActivo) return lat;
    const m = await this.sondeoMathyu.revisar();
    return m.caido ? lat : { caido: false, desde: null, revisadoEn: m.revisadoEn };
  }

  private readonly logger = new Logger(OlvaApiService.name);
  private agenciasCache: OlvaAgencia[] | null = null;
  private lastCacheTime = 0;
  private readonly CACHE_TTL_MS = 12 * 60 * 60 * 1000;
  // Consultas de tracking en curso por empresa+guía: el modal y el cron piden lo
  // mismo, deduplicar evita golpear dos veces a un upstream ya degradado.
  private trackInFlight = new Map<string, Promise<any>>();

  private readonly RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

  private get baseUrl(): string {
    return (process.env.OLVA_BASE_URL ?? 'https://api.olva-api.lat').replace(
      /\/$/,
      '',
    );
  }

  private get apiKey(): string {
    return process.env.OLVA_API_KEY ?? '';
  }

  private headers(): Record<string, string> {
    return { 'x-api-key': this.apiKey, 'Content-Type': 'application/json' };
  }

  /** Petición cruda al proveedor. Lanza un Error con `.olvaStatus` en fallo. */
  private async request(
    method: string,
    path: string,
    opts: { body?: object; idempotencyKey?: string } = {},
  ): Promise<Response> {
    // Corte rápido: si acaba de no responder, no se espera de nuevo (ver SaludCourier).
    if (this.salud.enPausa()) {
      const err: any = new Error(`Olva no respondió hace un momento`);
      err.courierCaido = true;
      throw err;
    }
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          ...this.headers(),
          ...(opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {}),
        },
        signal: AbortSignal.timeout(TIMEOUT_COURIER_MS),
        ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
      });
    } catch (e: any) {
      // Sin respuesta (timeout o red caída): es caída del courier, no se reintenta
      // para no pasar de TIMEOUT_COURIER_MS por intento.
      this.salud.fallo(new Date(), true);
      this.logger.error(`Olva ${method} ${path} → sin respuesta (${e?.name ?? e?.message})`);
      const err: any = new Error(`Olva no respondió`);
      err.courierCaido = true;
      throw err;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      // El proveedor devuelve { error, details, statusCode }.
      let mensaje = '';
      try {
        // El motivo real de un 422 viene en details.body, no en `error`.
        const cuerpo = JSON.parse(text);
        const motivo = cuerpo?.details?.body;
        mensaje =
          motivo?.errors?.[0]?.detail || motivo?.detail || cuerpo?.error || '';
      } catch {
        /* body no-JSON (p. ej. un PDF de error) */
      }
      this.logger.error(
        `Olva ${method} ${path} → ${res.status} ${text.slice(0, 300)}`,
      );
      if (esEstadoDeCaida(res.status)) this.salud.fallo();
      const err: any = new Error(mensaje || `Olva respondió ${res.status}`);
      err.olvaStatus = res.status;
      throw err;
    }
    this.salud.exito();
    return res;
  }

  /** Petición con reintento ante estados transitorios (backoff incremental). */
  private async requestConReintento(
    method: string,
    path: string,
    opts: { body?: object; idempotencyKey?: string } = {},
  ): Promise<Response> {
    let lastErr: any;
    for (let intento = 0; intento < 3; intento++) {
      try {
        return await this.request(method, path, opts);
      } catch (err: any) {
        lastErr = err;
        if (!(this.RETRYABLE_STATUS.has(err?.olvaStatus) || esEstadoDeCaida(err?.olvaStatus))) throw err;
        this.logger.warn(
          `Olva ${err?.olvaStatus} en ${path}: reintentando (${intento + 1}/3)…`,
        );
        await new Promise((r) => setTimeout(r, 800 * (intento + 1)));
      }
    }
    throw lastErr;
  }

  /** Traduce un error del proveedor a un mensaje claro para el usuario final. */
  private mensajeOlva(err: any, doc: string): string {
    const s = err?.olvaStatus;
    if (esCaidaDelCourier(err, 'olvaStatus')) {
      return `${mensajeCaida('OLVA', this.salud.estado().desde)} Intenta de nuevo en unos minutos.`;
    }
    if (s === 501) {
      // El proveedor devuelve 501 cuando la operación está en modo mock o el
      // upstream de Olva no está configurado para esta cuenta.
      return (
        err?.message ||
        'Esta operación no está habilitada en tu cuenta de Olva API. Contacta al administrador.'
      );
    }
    if (s === 404) {
      return `No se pudo obtener ${doc}. Verifica el N° de guía (y su año si es de un año anterior).`;
    }
    if (s === 403) {
      return (
        err?.message ||
        'Tu plan de Olva API no permite esta operación. Contacta al administrador.'
      );
    }
    if (s === 401) {
      return 'La API key de Olva no es válida o no está configurada. Contacta al administrador.';
    }
    return err?.message || `No se pudo obtener ${doc} de Olva.`;
  }

  /** `true` si hay API key configurada (si no, solo sirve el catálogo público). */
  get configurado(): boolean {
    return Boolean(this.apiKey);
  }

  // ─── Agencias ──────────────────────────────────────────────────────────────
  // GET /agencies → { success, total, data: [ { code, name, type, department,
  //                   province, district, address, ubigeo, phone, schedule,
  //                   latitude, longitude, headquarterCode, headquarterId } ] }

  private mapAgencia(a: any): OlvaAgencia {
    const nombre = String(a.name ?? a.nombre ?? '').trim();
    const departamento = String(a.department ?? a.departamento ?? '');
    const provincia = String(a.province ?? a.provincia ?? '');
    const distrito = String(a.district ?? a.distrito ?? '');
    return {
      codigo: String(a.code ?? a.codigo ?? ''),
      nombre,
      tipo: String(a.type ?? ''),
      departamento,
      provincia,
      distrito,
      ubigeo: String(a.ubigeo ?? ''),
      direccion: a.address ? String(a.address) : undefined,
      telefono: a.phone ? String(a.phone) : undefined,
      latitud: a.latitude != null ? Number(a.latitude) : undefined,
      longitud: a.longitude != null ? Number(a.longitude) : undefined,
      sedeId: a.headquarterId != null ? String(a.headquarterId) : undefined,
      sedeCodigo: a.headquarterCode ? String(a.headquarterCode) : undefined,
      label: [nombre, provincia, departamento].filter(Boolean).join(' - '),
    };
  }

  /**
   * Catálogo completo de agencias, cacheado 12 h en memoria. Sin API key cae al
   * listado público (`/public/agencies`), que devuelve la misma forma.
   */
  async getAgencias(): Promise<{
    success: boolean;
    data: OlvaAgencia[];
    total?: number;
    /** De dónde salió la lista cuando el courier no respondió. */
    respaldo?: { origen: 'memoria' | 'guardada' | 'historial'; guardadoEn: Date | null };
    /** Estado del intermediario cuando falló (para el aviso del panel). */
    caida?: { caido: boolean; desde: Date | null; mensaje: string };
  }> {
    const now = Date.now();
    if (this.agenciasCache && now - this.lastCacheTime < this.CACHE_TTL_MS) {
      return {
        success: true,
        data: this.agenciasCache,
        total: this.agenciasCache.length,
      };
    }
    // Mathyu primero: mismos nombres de campo que .lat (code, name, department…),
    // sin headquarterId; para crear el envío alcanza con agencyCode (armar-envio.ts).
    if (this.mathyuActivo) {
      try {
        const items = await this.mathyu.agenciasOlvaCrudas();
        if (items.length) {
          this.agenciasCache = items.map((a) => this.mapAgencia(a));
          this.lastCacheTime = now;
          void guardarAgencias(this.prisma, 'OLVA', this.agenciasCache).catch((e) =>
            this.logger.warn(`No se guardó el respaldo de agencias Olva (Mathyu): ${e?.message}`),
          );
          return { success: true, data: this.agenciasCache, total: this.agenciasCache.length };
        }
      } catch (e: any) {
        this.logger.warn(`Mathyu no respondió agencias Olva (${e?.message}); se intenta con .lat`);
      }
    }
    const path = this.apiKey ? '/agencies' : '/public/agencies';
    try {
      const res = await this.requestConReintento('GET', path);
      const raw = await res.json();
      const items: any[] = Array.isArray(raw) ? raw : (raw?.data ?? []);
      this.agenciasCache = items.map((a) => this.mapAgencia(a));
      this.lastCacheTime = now;
      this.logger.log(`Olva cache: ${this.agenciasCache.length} agencias`);
      // La lista buena queda guardada: sobrevive a reinicios con el courier caído.
      void guardarAgencias(this.prisma, 'OLVA', this.agenciasCache).catch((e) =>
        this.logger.warn(`No se guardó el respaldo de agencias Olva: ${e?.message}`),
      );
      return {
        success: true,
        data: this.agenciasCache,
        total: this.agenciasCache.length,
      };
    } catch (error: any) {
      this.logger.error(`Error Olva ${path}`, error?.message);
      const caida = { ...this.salud.estado(), mensaje: mensajeCaida('OLVA', this.salud.estado().desde) };
      if (this.agenciasCache)
        return { success: true, data: this.agenciasCache, respaldo: { origen: 'memoria', guardadoEn: new Date(this.lastCacheTime) }, caida };
      // Servidor recién reiniciado con el courier caído: la última lista guardada.
      const respaldo = await leerAgencias<any>(this.prisma, 'OLVA');
      if (respaldo) return { success: true, data: respaldo.data, total: respaldo.data.length, respaldo, caida };
      return { success: false, data: [], caida };
    }
  }

  /** GET /agencies/nearest → agencias ordenadas por distancia a un punto. */
  async agenciasCercanas(
    lat: number,
    lng: number,
    limit = 5,
  ): Promise<OlvaAgencia[]> {
    try {
      const qs = new URLSearchParams({
        lat: String(lat),
        lng: String(lng),
        limit: String(limit),
      }).toString();
      const res = await this.requestConReintento(
        'GET',
        `/agencies/nearest?${qs}`,
      );
      const raw = await res.json();
      const items: any[] = Array.isArray(raw) ? raw : (raw?.data ?? []);
      return items.map((a) => ({
        ...this.mapAgencia(a),
        // El endpoint agrega la distancia calculada; se conserva tal cual.
        ...(a.distanceKm != null ? { distanciaKm: Number(a.distanceKm) } : {}),
      }));
    } catch (error: any) {
      this.logger.error('Error Olva /agencies/nearest', error?.message);
      return [];
    }
  }

  // ─── Tracking ──────────────────────────────────────────────────────────────
  // POST /track { orderNumber, orderCode } → { success, data: { status, events[] } }
  //
  // Olva renombró estas rutas: `GET /tracking/{nro}` y `POST /tracking/bulk`
  // devuelven 404 "Ruta no encontrada" y pasaron a ser `POST /track` y
  // `POST /track/batch`. El cron de rastreo quedó un mes fallando en silencio,
  // con los envíos avanzando en Olva y el panel mostrando "Preparando".
  //
  // El sufijo de dos dígitos de la guía ("2741554-26") es el `orderCode`; lo
  // separa `separarGuiaOlva` y acá llega como `opts.year`.
  //
  // `fresh` ya no existe en el proveedor: se conserva en la clave de deduplicación
  // para no fusionar una consulta forzada con una normal en vuelo.

  private async obtenerTrackingRaw(
    trackingNumber: string,
    opts: { year?: string; fresh?: boolean; empresaId?: number } = {},
  ): Promise<any> {
    const dedupeKey = `${opts.empresaId ?? 'env'}:${trackingNumber}:${opts.year ?? ''}:${opts.fresh ? 1 : 0}`;
    const enCurso = this.trackInFlight.get(dedupeKey);
    if (enCurso) return enCurso;

    const promesa = this.requestConReintento('POST', '/track', {
      body: {
        orderNumber: trackingNumber,
        ...(opts.year ? { orderCode: opts.year } : {}),
      },
    }).then((res) => res.json());
    this.trackInFlight.set(dedupeKey, promesa);
    try {
      return await promesa;
    } finally {
      this.trackInFlight.delete(dedupeKey);
    }
  }

  /** Rastreo de una guía. Devuelve `{ success, data: {...} }` normalizado. */
  async track(
    trackingNumber: string,
    opts: { year?: string; fresh?: boolean; empresaId?: number } = {},
  ): Promise<any> {
    // Mathyu primero; su respuesta trae la misma forma que .lat (status, events…).
    if (this.mathyuActivo) {
      try {
        const data = await this.mathyu.trackOlvaCrudo(trackingNumber, opts.year);
        return { success: true, data, respaldo: 'mathyu' };
      } catch (e: any) {
        // Un 4xx de Mathyu es una respuesta ("no se encontró la guía"), no una
        // caída: se avisa tal cual. Una preventa recién registrada no existe en
        // el rastreo de Olva hasta que el negocio deja el paquete en la sede.
        if (e?.mathyuStatus != null && !e?.courierCaido) {
          throw new BadRequestException(
            `${e?.message || 'Olva no encontró la guía.'} Si la guía es nueva, el rastreo se activa cuando Olva reciba el paquete.`,
          );
        }
        this.logger.warn(`Mathyu no respondió Olva /track ${trackingNumber} (${e?.message}); se intenta con .lat`);
      }
    }
    try {
      const raw = await this.obtenerTrackingRaw(trackingNumber, opts);
      const data = raw?.data ?? raw ?? {};
      return { success: true, data };
    } catch (error: any) {
      this.logger.error('Error Olva /tracking', error?.message);
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(this.mensajeOlva(error, 'el tracking'));
    }
  }

  /** POST /track/batch → hasta 50 guías en una sola llamada. */
  async trackBulk(
    trackingNumbers: string[],
    opts: { year?: string; fresh?: boolean } = {},
  ): Promise<any[]> {
    if (!trackingNumbers.length) return [];
    try {
      // Cada guía puede venir entera ("2741554-26") o ya partida; el sufijo es
      // el `orderCode`. `opts.year` sirve de respaldo para las que no lo traen.
      const shipments = trackingNumbers.slice(0, 50).map((guia) => {
        const { numero, year } = separarGuiaOlva(guia);
        const orderCode = year ?? opts.year;
        return { orderNumber: numero, ...(orderCode ? { orderCode } : {}) };
      });
      const res = await this.requestConReintento('POST', '/track/batch', {
        body: { shipments },
      });
      const raw = await res.json();
      return Array.isArray(raw) ? raw : (raw?.data ?? []);
    } catch (error: any) {
      this.logger.error('Error Olva /track/batch', error?.message);
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(
        this.mensajeOlva(error, 'el tracking del lote'),
      );
    }
  }

  // ─── Cotización ────────────────────────────────────────────────────────────
  // POST /quotes { origin, destination, delivery_type, shipment_type, weight,
  //                partner_rate } — antes era `/catalog/calculate`, que hoy da 404.
  //
  // La interfaz de entrada se deja igual (los ubigeos siguen llamándose
  // `ubigeo_code_*` puertas adentro); la traducción a los nombres del proveedor
  // vive acá, que es el único lugar que habla su idioma.
  async cotizar(input: OlvaCotizacionInput): Promise<any> {
    try {
      const res = await this.requestConReintento('POST', '/quotes', {
        body: {
          origin: input.ubigeo_code_origin,
          destination: input.ubigeo_code_destiny,
          delivery_type: input.delivery_type,
          shipment_type: input.shipment_type,
          weight: input.weight,
          partner_rate: input.partner_rate,
        },
      });
      return await res.json();
    } catch (error: any) {
      this.logger.error('Error Olva /quotes', error?.message);
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(this.mensajeOlva(error, 'la cotización'));
    }
  }

  // ─── Catálogos ─────────────────────────────────────────────────────────────

  /** GET /catalog/ubigeos → ubigeos de Perú (departamento/provincia/distrito). */
  async ubigeos(): Promise<any> {
    return this.catalogo('/catalog/ubigeos', 'los ubigeos');
  }

  /** GET /catalog/article-categories → categorías permitidas del contenido. */
  async categoriasArticulo(): Promise<any> {
    return this.catalogo('/catalog/article-categories', 'las categorías');
  }

  /** GET /catalog/standard-sizes → Sobre, XXS, XS, S, M, L… con peso máximo. */
  async tamanosEstandar(): Promise<any> {
    return this.catalogo('/catalog/standard-sizes', 'los tamaños');
  }

  private async catalogo(path: string, doc: string): Promise<any> {
    try {
      const res = await this.requestConReintento('GET', path);
      return await res.json();
    } catch (error: any) {
      this.logger.error(`Error Olva ${path}`, error?.message);
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(this.mensajeOlva(error, doc));
    }
  }

  // ─── Personas ──────────────────────────────────────────────────────────────
  // GET /person/{docType}/{docNumber} → nombre, teléfono, email y dirección.
  async buscarPersona(
    docType: 'DNI' | 'RUC' | 'CE',
    docNumber: string,
  ): Promise<any> {
    try {
      const res = await this.requestConReintento(
        'GET',
        `/person/${docType}/${encodeURIComponent(docNumber)}`,
      );
      return await res.json();
    } catch (error: any) {
      this.logger.error('Error Olva /person', error?.message);
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(
        this.mensajeOlva(error, 'los datos del documento'),
      );
    }
  }

  // ─── Registro de guías ─────────────────────────────────────────────────────
  // POST /shipments → registra el envío y devuelve el número de guía asignado.
  // Va con Idempotency-Key porque se reintenta: sin ella, un 502 después de que Olva
  // ya registró dejaría una segunda guía, y las guías no se pueden anular por API.
  async crearEnvio(
    input: OlvaShipmentInput,
    idempotencyKey?: string,
  ): Promise<any> {
    try {
      const res = await this.requestConReintento('POST', '/shipments', {
        body: input,
        idempotencyKey,
      });
      return await res.json();
    } catch (error: any) {
      this.logger.error('Error Olva /shipments', error?.message);
      if (error instanceof HttpException) throw error;
      // Olva caído: 503 con código, para dejar la guía pendiente y reintentarla.
      if (esCaidaDelCourier(error, 'olvaStatus')) throw excepcionCaida('OLVA', '', this.salud.estado().desde);
      throw new BadRequestException(
        this.mensajeOlva(error, 'el registro del envío'),
      );
    }
  }

  // POST /shipments/bulk → hasta 25 envíos; un fallo individual no aborta el lote.
  async crearEnvioBulk(shipments: OlvaShipmentInput[]): Promise<any> {
    try {
      const res = await this.requestConReintento('POST', '/shipments/bulk', {
        body: { shipments: shipments.slice(0, 25) },
      });
      return await res.json();
    } catch (error: any) {
      this.logger.error('Error Olva /shipments/bulk', error?.message);
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(
        this.mensajeOlva(error, 'el registro masivo de envíos'),
      );
    }
  }
}
