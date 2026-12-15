import { nombreDeOtraAgencia } from '../envio-despacho/agencia-transporte';
import { fueraDeLimite, fueraDeOtraMedida } from './limites-agencia';
import { tamanoShalomPara } from '../envio-despacho/paquete-sugerido';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { MENSAJE_SIN_GUIA_SHALOM, nroOrdenShalomValido } from './nro-orden-shalom';
import { PrismaService } from '../prisma/prisma.service';
import { guardarSecreto, leerSecreto } from '../common/utils/secreto.util';
import {
  ShalomAgencia,
  ShalomDeclaracion,
  ShalomLatService,
} from './shalom-lat.service';
import {
  derivarEstadoShalom,
  planPermiteShalom,
  planPermiteShalomPro,
  ShalomDerivado,
  ShalomEstado,
} from './shalom.util';
import { ConectarInstanciaDto, CrearGuiaDto } from './dto/shalom.dto';
import { destinatarioNoCuadra } from './destinatario-guia';
import { destinoDelEnvio } from '../envio-despacho/destino-envio';
import { direccionDeDomicilio } from '../envio-despacho/direccion-domicilio';
import { medidasParaGuiaShalom } from '../envio-despacho/envio-peso-medidas';
import { lineasDelRotulo } from './rotulo-datos';
import { esCaidaDelCourier, excepcionCaida } from '../common/couriers/disponibilidad-courier';
import { cuentaMathyu, paqueteMathyu } from '../common/couriers/mathyu.client';
import { declaracionShalom } from '../common/couriers/declaracion-shalom';
import { limpiarPendiente, marcarPendiente } from '../common/couriers/guia-pendiente';
import { mensajeDocumentoNoDisponible, puedeSalirPorLat } from './respaldo-lat';
import { esBloqueoDeIngresoShalom, esAvisoDeBloqueo, mensajeIngresoRechazado, mensajeRechazoMathyu, esLimiteDelIntermediario } from './ingreso-shalom';
import { notaGuiaGenerada } from './nota-guia';
import { exigirPuedeCambiarGuia, tieneDatosCourierProtegidos } from '../envio-despacho/datos-courier-protegidos';
import { conPersona } from '../repartidor/persona-repartidor';

export type { ShalomAgencia, ShalomOrderInput } from './shalom-lat.service';

/**
 * Producto por defecto cuando el despacho no trae uno elegido. OJO: el id es
 * POR CUENTA de Shalom Pro — 1090 es "MINI PAQUETERIA XS" en la cuenta con la
 * que se verificó. Cada empresa debería elegirlo en el despacho (selector
 * alimentado por GET /shalom/productos, el catálogo real de su cuenta), o
 * fijarlo con SHALOM_TIPO_PRODUCTO.
 */
const PRODUCTO_DEFECTO_ID = 1090;

/**
 * Tamaños estándar que Shalom reconoce por texto libre en `content` al crear
 * el envío. Mapean el nombre de un producto del catálogo de la cuenta (ej.
 * "MINI PAQUETERIA XS") al literal universal que hay que mandar.
 *
 * IMPORTANTE — verificado 2026-09-14 contra el PANEL REAL de Shalom Pro
 * (pro.shalom.pe/enviospendientes/list, no contra nuestro propio /track ni
 * contra el /track del proveedor: ambos "hacen eco" de lo que nosotros
 * pedimos y NO reflejan si Shalom realmente lo confirmó):
 *   - Mandar `tipo_producto` (el id numérico de catálogo), con o sin `costo`
 *     explícito, deja la orden en el sistema real de Shalom con contenido
 *     "N/A" y monto S/0.00 — sin importar el id, el costo o la validez del
 *     DNI/celular del destinatario. Confirmado con más de 10 órdenes reales.
 *   - Mandar `content` (texto libre, EXACTAMENTE uno de estos literales)
 *     SÍ dispara el cálculo automático de tarifa de Shalom y el contenido
 *     queda correcto en su panel real. Único campo verificado que funciona.
 * Por eso `crearGuiaDesdeDespacho` manda siempre `content`, nunca
 * `tipo_producto`. Se pierde el nombre de marca del catálogo de la cuenta
 * (ej. "MINI PAQUETERIA XS") a cambio de que el envío exista de verdad.
 */
const TARIFA_POR_TAMANO: Record<
  string,
  { patron: RegExp; tarifaKey: string; content: string }
> = {
  SOBRE: { patron: /SOBRE/, tarifaKey: 'sobre', content: 'SOBRE' },
  XXS: { patron: /\bXXS\b/, tarifaKey: 'cajapaquetexxs', content: 'PAQUETE XXS' },
  XS: { patron: /\bXS\b/, tarifaKey: 'cajapaquetexs', content: 'PAQUETE XS' },
  S: { patron: /\bS\b/, tarifaKey: 'cajapaquetes', content: 'PAQUETE S' },
  M: { patron: /\bM\b/, tarifaKey: 'cajapaquetem', content: 'PAQUETE M' },
  L: { patron: /\bL\b/, tarifaKey: 'cajapaquetel', content: 'PAQUETE L' },
  // "Otra medida": más de 10 kg o más grande que el L. Solo por Mathyu
  // (`package: 'custom'` con peso y medidas); la tarifa se cotiza aparte.
  OTRA: { patron: /OTRA MEDIDA/, tarifaKey: '', content: 'OTRA MEDIDA' },
};
const TAMANO_DEFECTO = TARIFA_POR_TAMANO.XS;

/**
 * Tamaños universales para el selector del despacho, con un id numérico
 * estable (EnvioDespacho.shalomTipoProducto es Int). Los ids altos no chocan
 * con los del catálogo por cuenta (ej. 1090), que se siguen aceptando por
 * compatibilidad con despachos antiguos.
 */
export const TAMANOS_SHALOM: { id: number; key: string; nombre: string }[] = [
  { id: 900001, key: 'SOBRE', nombre: 'SOBRE (documentos)' },
  { id: 900002, key: 'XXS', nombre: 'PAQUETE XXS (muy pequeño)' },
  { id: 900003, key: 'XS', nombre: 'PAQUETE XS (pequeño)' },
  { id: 900004, key: 'S', nombre: 'PAQUETE S' },
  { id: 900005, key: 'M', nombre: 'PAQUETE M' },
  { id: 900006, key: 'L', nombre: 'PAQUETE L (grande)' },
  { id: 900007, key: 'OTRA', nombre: 'OTRA MEDIDA (más de 10 kg o más grande que el L)' },
];
/** Shalom rechaza como clave de retiro cualquier año del calendario (1900–2099). */
export const esAnioCalendario = (clave: string) => /^(19|20)\d{2}$/.test(clave);
const tamanoPorId = (id: number) => TAMANOS_SHALOM.find((t) => t.id === id);
const tamanoPorKey = (key?: string | null) =>
  TAMANOS_SHALOM.find((t) => t.key === String(key ?? '').toUpperCase());

/** Clasifica el nombre de un producto de catálogo (ej. "MINI PAQUETERIA XS")
 * en uno de los tamaños de tarifa de Shalom. El orden importa: XXS antes que
 * XS, porque "XXS" contiene "XS" como subcadena. */
function tamanoDesdeNombre(nombre: string): (typeof TARIFA_POR_TAMANO)[string] {
  const n = nombre.toUpperCase();
  for (const key of ['SOBRE', 'XXS', 'XS', 'S', 'M', 'L']) {
    if (TARIFA_POR_TAMANO[key].patron.test(n)) return TARIFA_POR_TAMANO[key];
  }
  return TAMANO_DEFECTO;
}

/**
 * Tipo de contenido declarado que exige Shalom. Solo acepta estos cuatro
 * literales exactos; se deduce de lo que el despacho ya describe y, si no
 * calza con ninguno, cae en el genérico.
 */
function declararContenido(...textos: Array<string | null | undefined>): ShalomDeclaracion {
  const t = textos.map((v) => String(v ?? '').toLowerCase()).join(' ');
  if (/documento|sobre|papel/.test(t)) return 'Documentos';
  if (/ropa|prenda|textil|polo|zapat/.test(t)) return 'Ropa';
  if (/electro|equipo|artefacto|tv|laptop|celular/.test(t)) return 'Electrodomésticos';
  return 'Artículos de uso personal';
}

/**
 * La declaración jurada no se pudo mandar: Shalom no la acepta en una cuenta
 * de empresa, o Mathyu la exige junto con una guía de remisión (demo.ropa,
 * 04-12: "La declaración jurada va con al menos una guía de remisión
 * (referralGuides)"). En los dos casos se registra sin ella, como antes.
 */
const esDeclaracionNoAceptada = (mensaje: unknown): boolean => {
  const texto = String(mensaje ?? '');
  return /declaraci[oó]n jurada/i.test(texto) && /persona natural|referralGuides|gu[ií]a de remisi[oó]n/i.test(texto);
};

/** Primer valor con contenido real. Trata '' y '   ' como ausentes. */
function primeroNoVacio(...valores: Array<string | null | undefined>): string {
  for (const v of valores) {
    const t = String(v ?? '').trim();
    if (t) return t;
  }
  return '';
}

/**
 * El documento solo sirve si es uno de verdad: DNI (8 dígitos), RUC (11) o
 * carné/pasaporte (9 a 12 letras y números). Las ventas por WhatsApp crean el
 * cliente con documento "0" o "10000000" (CLIENTES VARIOS), y mandarlo a
 * Shalom devolvía un error interno que se leía "Shalom no está disponible"
 * (JAIMITO EL CARTERO, demo.ropa, 21-10).
 */
/**
 * Nombres y apellidos sin RENIEC (carné de extranjería, o RENIEC caído). El
 * sistema guarda "APELLIDOS, NOMBRES"; si no hay coma se asume el orden con que
 * se escribe a mano, "Nombres Paterno Materno". Antes, sin coma, todo quedaba en
 * nombres y Shalom recibía los apellidos vacíos (clienta con CE, 09-11).
 */
export function partirNombreSinReniec(nombreCompleto: string): {
  nombres: string;
  apellidoPaterno: string;
  apellidoMaterno: string;
} {
  const limpio = String(nombreCompleto ?? '').replace(/\s+/g, ' ').trim();
  if (limpio.includes(',')) {
    const [apeRaw, ...resto] = limpio.split(',');
    const apellidos = apeRaw.trim().split(' ').filter(Boolean);
    return {
      nombres: resto.join(' ').trim(),
      apellidoPaterno: apellidos[0] ?? '',
      apellidoMaterno: apellidos.slice(1).join(' '),
    };
  }
  const p = limpio.split(' ').filter(Boolean);
  if (p.length >= 3) {
    return {
      nombres: p.slice(0, -2).join(' '),
      apellidoPaterno: p[p.length - 2],
      apellidoMaterno: p[p.length - 1],
    };
  }
  return { nombres: p[0] ?? '', apellidoPaterno: p[1] ?? '', apellidoMaterno: '' };
}

export function documentoParaGuia(v: string | null | undefined): string {
  const t = String(v ?? '').trim().toUpperCase();
  if (/^\d{8}$/.test(t)) return /^(\d)\1{7}$/.test(t) || /^10{7}$/.test(t) ? '' : t;
  if (/^\d{11}$/.test(t)) return t;
  if (/^[A-Z0-9]{9,12}$/.test(t) && /\d/.test(t)) return t;
  return '';
}

/**
 * Servicio Shalom de falconext-mype. Todas las empresas usan el proveedor
 * api.shalom-api.lat (`ShalomLatService`), autenticado con una API key global:
 * tracking, agencias y cotización NO requieren cuenta Shalom Pro; comprobante y
 * etiqueta sí, porque Shalom los entrega con esa sesión. El proveedor legacy
 * (api.shalom-api-peru.com) quedó retirado.
 *
 * Los documentos (comprobante/etiqueta) se devuelven como `{ buffer, contentType }`
 * (la API nueva puede devolver PNG o PDF).
 */
@Injectable()
export class ShalomService {
  private readonly logger = new Logger(ShalomService.name);
  // El snapshot de tracking persistido se considera fresco durante 10 min: en
  // ese lapso el modal responde al instante sin volver a golpear a Shalom.
  private readonly TRACK_CACHE_TTL_MS = 10 * 60 * 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly lat: ShalomLatService,
  ) {}

  /**
   * Quién avanza el despacho cuando una lectura de Shalom trae una etapa
   * nueva. Lo registra VerificarEnviosShalomService al arrancar (inyectarlo
   * acá cerraría un ciclo de módulos). Así toda lectura guardada —modal de
   * rastreo, corrida, aviso o suscripción de Mathyu— mueve el panel y avisa:
   * antes solo la corrida lo hacía, y el negocio veía "En destino" en el modal
   * con el pedido todavía "En camino" (i-Touch, 27-11).
   */
  private avanceEtapa?: (envioId: number, etapa: ShalomEstado | null) => Promise<boolean>;

  alAvanzarEtapa(fn: (envioId: number, etapa: ShalomEstado | null) => Promise<boolean>): void {
    this.avanceEtapa = fn;
  }

  /** ¿Mathyu está configurado? Sin él no hay suscripciones ni avisos. */
  mathyuActivo(): boolean {
    return Boolean(this.lat.mathyuCliente?.activo);
  }

  // Toda falconext-mype usa el proveedor NUEVO (api.shalom-api.lat): tracking,
  // agencias, comprobante, etiqueta y cotización solo requieren la API key global
  // (sin cuenta Shalom Pro). El proveedor legacy (api.shalom-api-peru.com) quedó
  // retirado; `oseId` ya no se usa (la nueva API indexa por orderNumber+orderCode).
  /**
   * ¿Avisar en el despacho que Shalom no responde? Lo que falla puede ser solo
   * .lat (cotización, catálogo, RENIEC) mientras las guías salen por Mathyu: el
   * 21-11 MARELL vio "Shalom no está respondiendo desde las 2:16" y hizo la
   * guía a mano. Con Mathyu activo, solo se avisa si tampoco responde Mathyu.
   */
  async estadoServicio() {
    const salud = this.lat.estadoServicio();
    if (!salud.caido || !this.lat.mathyuCliente?.activo) return salud;
    const ahora = await this.lat.revisarDisponibilidad();
    return ahora.caido ? salud : { caido: false, desde: null };
  }

  revisarDisponibilidad() {
    return this.lat.revisarDisponibilidad();
  }

  async getAgencias(_empresaId?: number) {
    return this.lat.getAgencias();
  }

  async track(orderNumber: string, orderCode: string, empresaId?: number) {
    return this.lat.track(orderNumber, orderCode, empresaId);
  }

  async quote(origin: number, destination: number, _empresaId?: number) {
    return this.lat.quote(origin, destination);
  }


  /**
   * Documento por Mathyu (rótulo o ticket) cuando el negocio tiene sus
   * credenciales Shalom Pro y la guía tiene `ose_id`: el que da Mathyu al
   * crearla, el que trajo un rastreo viejo de .lat (shalomTrackingJson) o el
   * que manda el panel. El que sirve queda guardado en el despacho.
   *
   * Mathyu NO tiene cómo buscar el ose_id por N° de orden + clave (ni su
   * rastreo ni sus suscripciones lo traen) y solo entrega documentos de guías
   * creadas con su API: una guía hecha a mano en pro.shalom.pe no sale por
   * aquí (orden 106722228 de ELEINN, 06-12: 404 "No encontramos esa guía
   * entre las que creaste con la API").
   */
  private async documentoPorMathyu(
    tipo: 'label' | 'ticket',
    orderNumber: string,
    orderCode: string,
    empresaId: number,
    oseId?: number | string,
  ): Promise<{ buffer: Buffer; contentType: string } | null> {
    if (!this.lat.mathyuCliente?.activo) return null;
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { id: true, shalomEmail: true, shalomPassword: true },
    });
    const creds = empresa ? this.credencialesPro(empresa) : null;
    if (!creds) return null;
    const envio = await this.prisma.envioDespacho.findFirst({
      where: { nroOrden: orderNumber, claveOrden: orderCode, comprobante: { empresaId } },
      select: { id: true, shalomOseId: true, shalomTrackingJson: true },
    });
    const ose = oseNumerico(oseId) ?? oseNumerico(envio?.shalomOseId) ?? oseDelTracking(envio?.shalomTrackingJson);
    if (!ose) {
      this.logger.warn(`Sin ose_id para bajar ${tipo} de la guía ${orderNumber} (empresa ${empresaId}): no se creó por Mathyu`);
      return null;
    }
    try {
      const doc = await this.lat.mathyuCliente.documentoShalom(creds, ose, tipo);
      if (envio && envio.shalomOseId !== ose) {
        await this.prisma.envioDespacho
          .update({ where: { id: envio.id }, data: { shalomOseId: ose } })
          .catch((e: any) => this.logger.warn(`No se guardó el ose_id ${ose} del envío ${envio.id}: ${e?.message}`));
      }
      return doc;
    } catch (e: any) {
      this.logger.warn(`Mathyu no entregó ${tipo} de ${orderNumber} (${e?.message})`);
      return null;
    }
  }

  /**
   * Comprobante o rótulo oficial de Shalom: Mathyu; luego .lat solo si sigue
   * disponible. Si nada lo entrega, se dice dónde bajarlo (nunca el "El plan
   * ha expirado" de .lat).
   */
  private async documentoShalom(
    tipo: 'label' | 'ticket',
    orderNumber: string,
    orderCode: string,
    empresaId?: number,
    oseId?: number | string,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    if (empresaId) {
      const m = await this.documentoPorMathyu(tipo, orderNumber, orderCode, empresaId, oseId);
      if (m) return m;
    }
    const empresa = empresaId
      ? await this.prisma.empresa.findUnique({
          where: { id: empresaId },
          select: { shalomInstanceId: true, shalomEmail: true, shalomPassword: true },
        })
      : null;
    const conCuentaPro = Boolean(empresa?.shalomInstanceId) || Boolean(empresa && this.credencialesPro(empresa));
    if (!conCuentaPro) {
      throw new BadRequestException(
        `Conecta tu cuenta Shalom Pro para descargar ${tipo === 'ticket' ? 'el comprobante' : 'el rótulo'}.`,
      );
    }
    const latDisponible = this.lat.latDisponible?.() !== false;
    if (empresa?.shalomInstanceId && latDisponible) {
      try {
        // .lat exige `instanceId` en el querystring (400 sin él).
        return tipo === 'ticket'
          ? await this.lat.ticketImage(orderNumber, orderCode, empresa.shalomInstanceId, oseNumerico(oseId) ?? undefined)
          : await this.lat.label(orderNumber, orderCode, empresa.shalomInstanceId);
      } catch (e: any) {
        if (!e?.latNoDisponible) throw e;
        this.logger.warn(`.lat no disponible para ${tipo} de ${orderNumber}`);
      }
    }
    throw new BadRequestException(mensajeDocumentoNoDisponible(tipo, orderNumber, orderCode));
  }

  ticketImage(
    orderNumber: string,
    orderCode: string,
    empresaId?: number,
    oseId?: number | string,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    return this.documentoShalom('ticket', orderNumber, orderCode, empresaId, oseId);
  }

  label(
    orderNumber: string,
    orderCode: string,
    empresaId?: number,
    oseId?: number | string,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    return this.documentoShalom('label', orderNumber, orderCode, empresaId, oseId);
  }

  /**
   * Datos del rótulo (destinatario + destino) para imprimir con el formato
   * propio de la empresa, en vez del PDF oficial de Shalom (con su marca,
   * mascota, etc.). El despacho solo guarda el destino como texto plano
   * ("EL CRUCE LA JOYA - AREQUIPA - AREQUIPA"); el desglose departamento /
   * provincia / distrito y la dirección física de la agencia salen del
   * catálogo de agencias de Shalom (cacheado 12h), cruzando por
   * `shalomAgenciaDestinoId` (el ter_id que se guardó al crear la guía).
   */
  async datosRotulo(comprobanteId: number, empresaId: number) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { shalomClaveEnRotulo: true, nombreComercial: true, razonSocial: true },
    });
    const envio = await this.prisma.envioDespacho.findFirst({
      where: { comprobanteId, comprobante: { empresaId } },
      select: {
        nroOrden: true,
        claveOrden: true,
        claveEnvio: true,
        celularDest: true,
        transportista: true,
        agenciaTransporte: true,
        nombreDestinatario: true,
        dniDestinatario: true,
        tipoEnvio: true,
        agenciaDestino: true,
        direccionDestino: true,
        distrito: true,
        provincia: true,
        referencia: true,
        shalomAgenciaDestinoId: true,
        repartidorPersona: true,
        repartidor: { select: { nombre: true, color: true } },
        comprobante: {
          select: {
            serie: true,
            correlativo: true,
            fechaEmision: true,
            saldo: true,
            cliente: { select: { nombre: true, nroDoc: true, telefono: true } },
            detalles: { select: { descripcion: true, cantidad: true }, orderBy: { id: 'asc' } },
          },
        },
      },
    });
    if (!envio) {
      throw new NotFoundException(
        'Este comprobante no tiene un despacho registrado.',
      );
    }

    let ubicacion = '';
    let agenciaNombre = envio.agenciaDestino ?? '';
    // A domicilio manda lo escrito en el formulario (ver direccion-domicilio.ts).
    let direccion =
      (envio.tipoEnvio === 'DOMICILIO' ? direccionDeDomicilio(envio) : '') || (envio.direccionDestino ?? '');
    if (envio.tipoEnvio !== 'DOMICILIO' && envio.shalomAgenciaDestinoId) {
      const agencias = (await this.lat.getAgencias()).data ?? [];
      const agencia = agencias.find(
        (a) => a.terId === envio.shalomAgenciaDestinoId,
      );
      if (agencia) {
        ubicacion = [agencia.departamento, agencia.provincia, agencia.distrito]
          .filter(Boolean)
          .join(' - ');
        agenciaNombre = agencia.nombre || agenciaNombre;
        direccion = agencia.direccion || direccion;
      }
    }

    return {
      nroOrden: envio.nroOrden,
      claveOrden: envio.claveOrden,
      // La clave de retiro solo si la empresa lo pidió: el rótulo va por fuera
      // del paquete, junto al DNI, y así cualquiera que lo vea tiene los dos
      // datos del retiro (24-10). La clave se le manda al cliente por WhatsApp.
      claveEnvio:
        empresa?.shalomClaveEnRotulo && /SHALOM/.test(String(envio.transportista ?? '')) ? envio.claveEnvio : null,
      celular: primeroNoVacio(envio.celularDest, envio.comprobante?.cliente?.telefono),
      // Otra agencia: el rótulo dice cuál (Cavassa Cargo…), no el código.
      transportista: nombreDeOtraAgencia(envio.transportista, envio.agenciaTransporte) ?? envio.transportista,
      referencia: envio.comprobante ? `${envio.comprobante.serie}-${String(envio.comprobante.correlativo).padStart(8, '0')}` : '',
      nombreDestinatario: primeroNoVacio(
        envio.nombreDestinatario,
        envio.comprobante?.cliente?.nombre,
      ),
      dniDestinatario: primeroNoVacio(
        envio.dniDestinatario,
        envio.comprobante?.cliente?.nroDoc,
      ),
      ubicacion,
      agenciaNombre,
      direccion,
      // De quién es el paquete, quién lo lleva y qué lleva (para alistar), y en
      // Lima cuánto cobrar (el courier lo pide).
      empresaNombre: (empresa?.nombreComercial || empresa?.razonSocial || '').trim(),
      repartidor: conPersona(envio.repartidor?.nombre, envio.repartidorPersona),
      repartidorColor: envio.repartidor?.color ?? null,
      destino: destinoDelEnvio(envio),
      distrito: envio.distrito ?? '',
      // Entrega a domicilio: provincia y cómo llegar. `referencia` ya es el
      // N° de pedido en este rótulo, por eso va con otro nombre.
      tipoEnvio: envio.tipoEnvio ?? null,
      provincia: envio.provincia ?? '',
      referenciaDireccion: envio.tipoEnvio === 'DOMICILIO' ? (envio.referencia ?? '') : '',
      // En una agencia (Shalom) el monto no va: solo en el reparto en Lima.
      porCobrar:
        destinoDelEnvio(envio) === 'LOCAL'
          ? Math.max(0, Math.round(Number(envio.comprobante?.saldo ?? 0) * 100) / 100)
          : null,
      productos: lineasDelRotulo(envio.comprobante?.detalles ?? []),
      fecha: envio.comprobante?.fechaEmision ?? null,
    };
  }

  // ─── Persistencia / caché de tracking ────────────────────────────────────

  /** Inicio del día calendario (TZ del proceso = America/Lima) desplazado N días. */
  private inicioDia(desplazamientoDias = 0): Date {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + desplazamientoDias);
    return d;
  }

  /** Claves de retiro configuradas por la empresa ("1010,1011" → ['1010','1011']). */
  private parsearClavesConfiguradas(raw?: string | null): string[] {
    return String(raw ?? '')
      .split(/[,;\s]+/)
      .map((c) => c.trim())
      .filter((c) => /^\d{4}$/.test(c));
  }

  /**
   * Situación de las claves de retiro de la empresa: cuáles se usaron ayer
   * (Shalom las rechaza hoy), cuál se está usando hoy y cuáles configuró.
   */
  async estadoClavesRetiro(empresaId: number) {
    const [empresa, guiasRecientes] = await Promise.all([
      this.prisma.empresa.findUnique({
        where: { id: empresaId },
        select: { shalomClavesRetiro: true },
      }),
      this.prisma.envioDespacho.findMany({
        where: {
          claveEnvio: { not: null },
          shalomGuiaCreadaEn: { gte: this.inicioDia(-1) },
          comprobante: { empresaId },
        },
        select: { claveEnvio: true, shalomGuiaCreadaEn: true },
        orderBy: { shalomGuiaCreadaEn: 'desc' },
      }),
    ]);
    const hoy = this.inicioDia(0);
    const usadasAyer = Array.from(
      new Set(
        guiasRecientes
          .filter((g) => g.shalomGuiaCreadaEn && g.shalomGuiaCreadaEn < hoy)
          .map((g) => String(g.claveEnvio)),
      ),
    );
    // Clave del día = la más usada en las guías de hoy (empate → la más
    // reciente). Así un intento aislado con otra clave (o un reemplazo por
    // rechazo de Shalom) no cambia la clave que ya llevan las demás guías.
    const conteoHoy = new Map<string, number>();
    for (const g of guiasRecientes) {
      if (!g.shalomGuiaCreadaEn || g.shalomGuiaCreadaEn < hoy) continue;
      const c = String(g.claveEnvio);
      conteoHoy.set(c, (conteoHoy.get(c) ?? 0) + 1);
    }
    let claveHoy: string | null = null;
    let mejor = 0;
    for (const [c, n] of conteoHoy) {
      if (n > mejor) { mejor = n; claveHoy = c; }
    }
    const configuradas = this.parsearClavesConfiguradas(empresa?.shalomClavesRetiro);
    return { usadasAyer, claveHoy: claveHoy ? String(claveHoy) : null, configuradas };
  }

  /**
   * Clave sugerida para la próxima guía y de dónde sale. Regla única que cubre
   * a quien alterna dos claves fijas, a quien inventa una por día y a quien no
   * quiere pensar en claves:
   *   1. si hoy ya se generó una guía → la misma clave (clave del día);
   *   2. si no, la primera clave configurada que no se usó ayer;
   *   3. si no hay configuradas (o todas se usaron ayer) → aleatoria.
   */
  async claveSugerida(empresaId: number) {
    const estado = await this.estadoClavesRetiro(empresaId);
    const ayer = new Set(estado.usadasAyer);
    if (estado.claveHoy && !ayer.has(estado.claveHoy)) {
      return { ...estado, clave: estado.claveHoy, origen: 'HOY' as const };
    }
    const configurada = estado.configuradas.find((c) => !ayer.has(c));
    if (configurada) {
      return { ...estado, clave: configurada, origen: 'CONFIGURADA' as const };
    }
    return {
      ...estado,
      clave: this.claveAleatoria(new Set([...ayer, '0000', '1234'])),
      origen: 'ALEATORIA' as const,
    };
  }

  private claveAleatoria(prohibidas: Set<string>): string {
    for (let i = 0; i < 50; i += 1) {
      const candidata = String(1000 + Math.floor(Math.random() * 9000));
      if (!prohibidas.has(candidata) && !esAnioCalendario(candidata)) return candidata;
    }
    return String(1000 + Math.floor(Math.random() * 9000));
  }

  /**
   * Clave de retiro de 4 dígitos para una guía nueva. Si el usuario escribió una
   * se respeta, salvo que sea la usada ayer (Shalom la rechaza con "No puede
   * usar la clave del día anterior"); si no, la sugerida (ver claveSugerida).
   */
  private async generarClaveRetiro(
    empresaId: number,
    claveSolicitada?: string | null,
  ): Promise<string> {
    const solicitada = String(claveSolicitada ?? '').trim();
    const sugerencia = await this.claveSugerida(empresaId);
    if (solicitada) {
      if (!/^\d{4}$/.test(solicitada)) {
        throw new BadRequestException(
          'La clave de retiro debe tener 4 dígitos.',
        );
      }
      // Regla de Shalom (verificada 2026-09-21 con "2024"): "Por seguridad, su
      // clave no puede ser los años del calendario".
      if (esAnioCalendario(solicitada)) {
        throw new BadRequestException(
          `Shalom no acepta un año como clave (${solicitada}). Usa otra combinación de 4 dígitos (p. ej. ${sugerencia.clave}).`,
        );
      }
      if (sugerencia.usadasAyer.includes(solicitada)) {
        const alternativa = sugerencia.clave;
        throw new BadRequestException(
          `La clave ${solicitada} fue la de ayer y Shalom no permite repetirla hoy. Usa otra (p. ej. ${alternativa}).`,
        );
      }
      return solicitada;
    }
    return sugerencia.clave;
  }

  /** Busca el EnvioDespacho asociado a una orden Shalom (por nº + clave). */
  private async buscarEnvio(
    orderNumber: string,
    orderCode: string,
    empresaId?: number,
  ): Promise<{
    id: number;
    shalomEstado: string | null;
    shalomSyncAt: Date | null;
    shalomTrackingJson: any;
  } | null> {
    if (!orderNumber || !orderCode) return null;
    return this.prisma.envioDespacho
      .findFirst({
        where: {
          nroOrden: String(orderNumber),
          claveOrden: String(orderCode),
          ...(empresaId ? { comprobante: { empresaId } } : {}),
        },
        select: {
          id: true,
          shalomEstado: true,
          shalomSyncAt: true,
          shalomTrackingJson: true,
        },
        orderBy: { creadoEn: 'desc' },
      })
      .catch(() => null) as any;
  }

  /** Snapshot sin ninguna etapa con fecha ni datos de búsqueda (orden no encontrada). */
  private esSnapshotVacio(trackData: any): boolean {
    const d = derivarEstadoShalom(trackData);
    const search = trackData?.search?.data ?? trackData?.search ?? null;
    return !d.estado && !d.entregado && !search?.contenido && !search?.destino;
  }

  /** Deriva el estado del snapshot y lo persiste en el EnvioDespacho. */
  private async persistir(envioId: number, trackData: any): Promise<ShalomDerivado & { avanzo?: boolean }> {
    const d = derivarEstadoShalom(trackData);
    await this.prisma.envioDespacho
      .update({
        where: { id: envioId },
        data: {
          shalomEstado: d.estado ?? undefined,
          shalomEntregado: d.entregado,
          shalomOseId: d.oseId ?? undefined,
          shalomTrackingJson: trackData ?? undefined,
          shalomSyncAt: new Date(),
        },
      })
      .catch((e) =>
        this.logger.warn(
          `No se pudo persistir tracking del envío ${envioId}: ${e?.message}`,
        ),
      );
    // Un fallo al avanzar no debe tumbar la lectura (el modal igual responde).
    const avanzo = this.avanceEtapa
      ? await this.avanceEtapa(envioId, d.estado).catch((e) => {
          this.logger.warn(`No se pudo avanzar el envío ${envioId}: ${e?.message}`);
          return false;
        })
      : false;
    return { ...d, avanzo };
  }

  /** Guarda un tracking que llegó sin consultarlo (aviso o suscripción de Mathyu). */
  guardarTracking(envioId: number, trackData: any): Promise<ShalomDerivado & { avanzo?: boolean }> {
    return this.persistir(envioId, trackData);
  }

  /** Vigila la guía en Mathyu. null si Mathyu no está activo. */
  async suscribirEnMathyu(orderNumber: string, orderCode: string) {
    const mathyu = this.lat.mathyuCliente;
    if (!mathyu?.activo) return null;
    return mathyu.suscribirShalom(orderNumber, orderCode);
  }

  /**
   * Tracking con read-through cache: si hay snapshot persistido fresco (<10 min)
   * lo devuelve al instante; si no, consulta Shalom en vivo y lo persiste. Si el
   * upstream falla pero hay un snapshot previo (aunque viejo), lo devuelve con
   * `stale: true` en vez de fallar (resiliencia ante el scraper intermitente).
   */
  async trackConCache(
    orderNumber: string,
    orderCode: string,
    empresaId?: number,
    refresh = false,
  ): Promise<any> {
    // Un N° de orden que no es de Shalom ("123") no se rastrea: Shalom
    // respondía en inglés y el negocio no entendía qué pasaba.
    if (!nroOrdenShalomValido(orderNumber)) {
      throw new BadRequestException(MENSAJE_SIN_GUIA_SHALOM);
    }
    const envio = await this.buscarEnvio(orderNumber, orderCode, empresaId);

    if (!refresh && envio?.shalomTrackingJson && envio.shalomSyncAt) {
      const edadMs = Date.now() - new Date(envio.shalomSyncAt).getTime();
      if (edadMs < this.TRACK_CACHE_TTL_MS) {
        return {
          ...(envio.shalomTrackingJson as any),
          cached: true,
          syncAt: envio.shalomSyncAt,
        };
      }
    }

    try {
      const fresco = await this.track(orderNumber, orderCode, empresaId);
      // "No se encontró la orden" llega con success:true y sin etapas. Si ya
      // tenemos un snapshot con datos, no lo pisamos con ese vacío (el scraper
      // de Shalom a veces no encuentra órdenes reales por unos minutos): se
      // devuelve el snapshot previo marcado como stale.
      if (this.esSnapshotVacio(fresco) && envio?.shalomTrackingJson && !this.esSnapshotVacio(envio.shalomTrackingJson)) {
        this.logger.warn(
          `Shalom no encontró la orden ${orderNumber}; se conserva el snapshot previo del envío ${envio.id}`,
        );
        return {
          ...(envio.shalomTrackingJson as any),
          cached: true,
          stale: true,
          noEncontrado: true,
          syncAt: envio.shalomSyncAt,
        };
      }
      if (envio) await this.persistir(envio.id, fresco);
      return { ...fresco, cached: false, syncAt: new Date() };
    } catch (err) {
      // Fallback: devolver el último snapshot conocido si Shalom está caído.
      if (envio?.shalomTrackingJson) {
        this.logger.warn(
          `Shalom no respondió; devolviendo snapshot en caché del envío ${envio.id}`,
        );
        return {
          ...(envio.shalomTrackingJson as any),
          cached: true,
          stale: true,
          syncAt: envio.shalomSyncAt,
        };
      }
      throw err;
    }
  }

  // ─── Cuenta Shalom Pro (instancia) ────────────────────────────────────────
  // Crear guías no lo cubre la API key global: el proveedor necesita la cuenta
  // Shalom Pro del negocio registrada como instancia (`tieneShalomGuias`).

  /** Empresa + plan, validando que el plan habilite crear guías. */
  private async empresaConShalomPro(empresaId: number) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: {
        id: true,
        nombreComercial: true,
        razonSocial: true,
        shalomEmail: true,
        shalomPassword: true,
        shalomInstanceId: true,
        shalomInstanceNombre: true,
        shalomInstanceEstado: true,
        shalomInstanceError: true,
        shalomInstanceSyncAt: true,
        shalomSecurityCode: true,
        shalomAgenciaOrigenId: true,
        shalomAgenciaOrigenNombre: true,
        shalomAutoGuiaActivo: true,
        shalomClavesRetiro: true,
        shalomTamanoDefault: true,
        // Peso y medidas en los envíos: sin él la guía no lleva medidas.
        envioPesoMedidas: true,
        plan: { select: { nombre: true, features: { select: { featureKey: true, enabled: true } } } },
      },
    });
    if (!empresa) throw new NotFoundException('Empresa no encontrada');
    if (!planPermiteShalomPro(empresa.plan)) {
      throw new ForbiddenException(
        'Tu plan no incluye la creación de guías en Shalom. Consulta con tu asesor para habilitarla.',
      );
    }
    return empresa;
  }

  /** Correo y contraseña de Shalom Pro del negocio, si están completos. */
  private credencialesPro(empresa: { id?: number; shalomEmail?: string | null; shalomPassword?: string | null }) {
    const email = String(empresa?.shalomEmail ?? '').trim();
    // La clave puede estar cifrada o todavía en texto plano (secreto.util).
    const password = String(leerSecreto(empresa?.shalomPassword) ?? '');
    if (!email || !password) return null;
    // Con el id del negocio, su cuenta propia en Mathyu (plan Plataforma).
    return empresa.id ? { email, password, cuenta: cuentaMathyu(empresa.id) } : { email, password };
  }

  /** Estado de la conexión, sin exponer nunca la contraseña. */
  async getInstancia(empresaId?: number) {
    // ADMIN_SISTEMA y sesiones sin empresa: la sección simplemente no aplica.
    if (!empresaId) return this.instanciaDeshabilitada();
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: {
        shalomEmail: true,
        shalomPassword: true,
        shalomInstanceId: true,
        shalomInstanceNombre: true,
        shalomInstanceEstado: true,
        shalomInstanceError: true,
        shalomInstanceSyncAt: true,
        shalomSecurityCode: true,
        shalomAgenciaOrigenId: true,
        shalomAgenciaOrigenNombre: true,
        shalomAutoGuiaActivo: true,
        shalomClavesRetiro: true,
        shalomClaveEnRotulo: true,
        shalomTamanoDefault: true,
        plan: { select: { nombre: true, features: { select: { featureKey: true, enabled: true } } } },
      },
    });
    if (!empresa) throw new NotFoundException('Empresa no encontrada');
    return {
      // El frontend usa esto para mostrar u ocultar toda la sección.
      habilitadoPorPlan: planPermiteShalomPro(empresa.plan),
      // Con Mathyu las guías salen solo con el correo y la contraseña.
      conectada:
        Boolean(empresa.shalomInstanceId) ||
        Boolean(this.lat.mathyuCliente?.activo && this.credencialesPro(empresa)),
      instanceId: empresa.shalomInstanceId,
      nombre: empresa.shalomInstanceNombre,
      estado: empresa.shalomInstanceEstado,
      error: empresa.shalomInstanceError,
      sincronizadoEn: empresa.shalomInstanceSyncAt,
      email: empresa.shalomEmail,
      credencialesGuardadas: Boolean(empresa.shalomPassword),
      securityCodeGuardado: Boolean(empresa.shalomSecurityCode),
      agenciaOrigenId: empresa.shalomAgenciaOrigenId,
      agenciaOrigenNombre: empresa.shalomAgenciaOrigenNombre,
      // La venta genera la guía sola (opt-in por empresa).
      autoGuiaActivo: empresa.shalomAutoGuiaActivo,
      clavesRetiro: empresa.shalomClavesRetiro ?? '',
      claveEnRotulo: empresa.shalomClaveEnRotulo,
      tamanoDefault: empresa.shalomTamanoDefault ?? 'XS',
    };
  }

  /**
   * Agencia de origen y tamaño por defecto para el Excel de Shalom Pro, sin
   * conectar la cuenta. Pedido de un negocio en plan Negocio (02-12): su Excel
   * salía sin ORIGEN ni MERCADERIA y Shalom lo rechazaba, porque esos datos
   * solo se guardaban al conectar la cuenta (plan Corporativo).
   */
  async actualizarDatosExcel(
    empresaId: number,
    dto: { agenciaOrigenId?: string; agenciaOrigenNombre?: string; tamanoDefault?: string },
  ) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { plan: { select: { nombre: true, features: { select: { featureKey: true, enabled: true } } } } },
    });
    if (!empresa) throw new NotFoundException('Empresa no encontrada');
    if (!planPermiteShalom(empresa.plan)) {
      throw new ForbiddenException('Tu plan no incluye Shalom. Consulta con tu asesor para habilitarlo.');
    }
    const tamano = dto.tamanoDefault !== undefined ? tamanoPorKey(dto.tamanoDefault) : undefined;
    if (dto.tamanoDefault !== undefined && dto.tamanoDefault !== '' && !tamano) {
      throw new BadRequestException('El tamaño debe ser SOBRE, XXS, XS, S, M o L.');
    }
    const origenId = dto.agenciaOrigenId?.trim() || null;
    if (dto.agenciaOrigenId !== undefined && origenId && !dto.agenciaOrigenNombre?.trim()) {
      throw new BadRequestException('Falta el nombre de la agencia de origen.');
    }
    await this.prisma.empresa.update({
      where: { id: empresaId },
      data: {
        ...(dto.agenciaOrigenId !== undefined
          ? {
              shalomAgenciaOrigenId: origenId,
              shalomAgenciaOrigenNombre: origenId ? dto.agenciaOrigenNombre!.trim() : null,
            }
          : {}),
        ...(dto.tamanoDefault !== undefined ? { shalomTamanoDefault: tamano?.key ?? null } : {}),
      },
    });
    return this.getInstancia(empresaId);
  }

  private instanciaDeshabilitada() {
    return {
      habilitadoPorPlan: false,
      conectada: false,
      instanceId: null,
      nombre: null,
      estado: null,
      error: null,
      sincronizadoEn: null,
      email: null,
      credencialesGuardadas: false,
      securityCodeGuardado: false,
      agenciaOrigenId: null,
      agenciaOrigenNombre: null,
      autoGuiaActivo: false,
      clavesRetiro: '',
      claveEnRotulo: false,
      tamanoDefault: 'XS',
    };
  }

  /**
   * Registra la cuenta Shalom Pro del negocio como instancia en el proveedor y
   * guarda el instanceId. Las credenciales se persisten para que el proveedor
   * pueda reabrir la sesión cuando expire.
   */
  async conectarInstancia(empresaId: number, dto: ConectarInstanciaDto) {
    const empresa = await this.empresaConShalomPro(empresaId);
    const username = dto.username?.trim() || empresa.shalomEmail || '';
    const password = dto.password?.trim() || leerSecreto(empresa.shalomPassword) || '';
    if (!username || !password) {
      throw new BadRequestException(
        'Ingresa el correo y la contraseña de tu cuenta Shalom Pro.',
      );
    }
    const nombre =
      dto.nombre?.trim() ||
      empresa.nombreComercial ||
      empresa.razonSocial ||
      `Empresa ${empresaId}`;

    try {
      // Las guías salen por Mathyu, que solo necesita el correo y la
      // contraseña: se comprueban ahí. Si Mathyu las acepta, la instancia de
      // .lat queda de respaldo y su falla ya no impide guardar la cuenta.
      // Antes un login fallido en .lat (p. ej. al cambiar a la cuenta de otra
      // persona) no guardaba nada y decía "La API key de Shalom no es válida"
      // (Aroma 360 / Nexora, 25-11).
      const validadaEnMathyu = await this.validarCuentaEnMathyu(username, password, empresaId);

      let instanceId = empresa.shalomInstanceId ?? null;
      try {
        // Si la empresa YA tiene instancia, reconectar = volver a loguear esa misma.
        // Crear otra consumiría un cupo del plan del proveedor (que los cuenta por
        // key, no por empresa) y devolvería 403 "Has alcanzado el límite",
        // marcando como ERROR una conexión que en realidad seguía sana.
        if (!instanceId) {
          const respuesta = await this.lat.crearInstancia({
            name: nombre,
            username,
            password,
          });
          instanceId = this.extraerInstanceId(respuesta);
        }
        if (!instanceId) {
          throw new BadRequestException(
            'Shalom no devolvió el identificador de la instancia. Intenta de nuevo.',
          );
        }
        // Crear la instancia NO abre la sesión: el proveedor la devuelve con
        // isLoggedIn=false y username=null hasta que se llama /instances/login.
        // Sin esto la empresa quedaba "Conectada" en el panel pero sin sesión real,
        // y el primer intento de guía fallaba.
        await this.lat.loginInstancia(instanceId, username, password);
      } catch (errorLat: any) {
        if (!validadaEnMathyu) throw errorLat;
        this.logger.warn(
          `Empresa ${empresaId}: .lat no abrió la cuenta Shalom Pro (${errorLat?.message}); queda conectada por Mathyu.`,
        );
      }

      await this.prisma.empresa.update({
        where: { id: empresaId },
        data: {
          shalomEmail: username,
          shalomPassword: guardarSecreto(password),
          shalomInstanceId: instanceId,
          shalomInstanceNombre: nombre,
          shalomInstanceEstado: 'CONECTADA',
          shalomInstanceError: null,
          shalomInstanceSyncAt: new Date(),
          ...(dto.securityCode !== undefined
            ? { shalomSecurityCode: dto.securityCode?.trim() || null }
            : {}),
          ...(dto.agenciaOrigenId !== undefined
            ? {
                shalomAgenciaOrigenId: dto.agenciaOrigenId?.trim() || null,
                shalomAgenciaOrigenNombre:
                  dto.agenciaOrigenNombre?.trim() || null,
              }
            : {}),
        },
      });
      return this.getInstancia(empresaId);
    } catch (error: any) {
      // Bloqueo pasajero o caída de Shalom: la cuenta sigue bien, no se marca en error.
      if (esAvisoDeBloqueo(error?.message) || esCaidaDelCourier(error, 'shalomStatus') || /no está respondiendo/.test(String(error?.message ?? ''))) throw error;
      await this.prisma.empresa
        .update({
          where: { id: empresaId },
          data: {
            shalomInstanceEstado: 'ERROR',
            shalomInstanceError: String(error?.message ?? '').slice(0, 300),
          },
        })
        .catch(() => undefined);
      throw error;
    }
  }

  /**
   * Conecta la cuenta en Mathyu para comprobarla. true = aceptada; false =
   * Mathyu apagado o caído (se sigue solo con .lat). Un rechazo del courier se
   * le muestra al negocio tal cual: es su correo o su contraseña.
   */
  private async validarCuentaEnMathyu(email: string, password: string, empresaId?: number): Promise<boolean> {
    const mathyu = this.lat.mathyuCliente;
    if (!mathyu?.activo) return false;
    try {
      await mathyu.conectarCuentaShalom(empresaId ? { email, password, cuenta: cuentaMathyu(empresaId) } : { email, password });
      return true;
    } catch (e: any) {
      // Shalom bloqueó el ingreso (ingreso-shalom.ts): no es la contraseña.
      if (esBloqueoDeIngresoShalom(e?.message)) {
        throw new BadRequestException(mensajeIngresoRechazado(''));
      }
      if (e?.mathyuStatus != null && !e?.courierCaido) {
        throw new BadRequestException(
          'Shalom no aceptó ese correo y contraseña. Revisa que entren en pro.shalom.pe e intenta de nuevo.',
        );
      }
      this.logger.warn(`Mathyu no respondió al conectar la cuenta Shalom Pro (${e?.message}); se intenta con .lat`);
      return false;
    }
  }

  /** Fuerza el login en Shalom Pro (botón "reconectar"). */
  async reconectarInstancia(empresaId: number) {
    const empresa = await this.empresaConShalomPro(empresaId);
    if (!empresa.shalomInstanceId) {
      throw new BadRequestException(
        'Todavía no has conectado tu cuenta Shalom Pro.',
      );
    }
    try {
      await this.lat.loginInstancia(
        empresa.shalomInstanceId,
        empresa.shalomEmail ?? undefined,
        leerSecreto(empresa.shalomPassword) ?? undefined,
      );
      await this.prisma.empresa.update({
        where: { id: empresaId },
        data: {
          shalomInstanceEstado: 'CONECTADA',
          shalomInstanceError: null,
          shalomInstanceSyncAt: new Date(),
        },
      });
    } catch (error: any) {
      // Bloqueo pasajero o caída de Shalom: la cuenta sigue bien, no se marca en error.
      if (esAvisoDeBloqueo(error?.message) || esCaidaDelCourier(error, 'shalomStatus') || /no está respondiendo/.test(String(error?.message ?? ''))) throw error;
      await this.prisma.empresa
        .update({
          where: { id: empresaId },
          data: {
            shalomInstanceEstado: 'ERROR',
            shalomInstanceError: String(error?.message ?? '').slice(0, 300),
          },
        })
        .catch(() => undefined);
      throw error;
    }
    return this.getInstancia(empresaId);
  }

  /** Actualiza agencia de origen y código de seguridad sin volver a loguear. */
  async actualizarConfigInstancia(
    empresaId: number,
    dto: Pick<
      ConectarInstanciaDto,
      | 'agenciaOrigenId'
      | 'agenciaOrigenNombre'
      | 'securityCode'
      | 'autoGuiaActivo'
      | 'clavesRetiro'
      | 'claveEnRotulo'
      | 'tamanoDefault'
    >,
  ) {
    await this.empresaConShalomPro(empresaId);
    if (dto.clavesRetiro !== undefined && dto.clavesRetiro.trim() !== '') {
      const claves = this.parsearClavesConfiguradas(dto.clavesRetiro);
      const tokens = dto.clavesRetiro.split(/[,;\s]+/).filter(Boolean);
      if (claves.length !== tokens.length) {
        throw new BadRequestException(
          'Las claves de retiro deben ser de 4 dígitos, separadas por coma (ej. 1010, 1011).',
        );
      }
    }
    await this.prisma.empresa.update({
      where: { id: empresaId },
      data: {
        ...(dto.tamanoDefault !== undefined
          ? {
              shalomTamanoDefault: tamanoPorKey(dto.tamanoDefault)?.key ?? null,
            }
          : {}),
        ...(dto.clavesRetiro !== undefined
          ? {
              shalomClavesRetiro:
                this.parsearClavesConfiguradas(dto.clavesRetiro).join(',') || null,
            }
          : {}),
        ...(dto.agenciaOrigenId !== undefined
          ? {
              shalomAgenciaOrigenId: dto.agenciaOrigenId?.trim() || null,
              shalomAgenciaOrigenNombre: dto.agenciaOrigenNombre?.trim() || null,
            }
          : {}),
        ...(dto.securityCode !== undefined
          ? { shalomSecurityCode: dto.securityCode?.trim() || null }
          : {}),
        ...(dto.autoGuiaActivo !== undefined
          ? { shalomAutoGuiaActivo: Boolean(dto.autoGuiaActivo) }
          : {}),
        ...(dto.claveEnRotulo !== undefined
          ? { shalomClaveEnRotulo: Boolean(dto.claveEnRotulo) }
          : {}),
      },
    });
    return this.getInstancia(empresaId);
  }

  /**
   * Desconecta la cuenta. Elimina también la instancia en el proveedor: el cupo
   * del plan se cuenta por instancias vivas, así que borrarla solo de nuestra BD
   * dejaría el cupo ocupado y ninguna otra empresa podría conectarse.
   */
  async desconectarInstancia(empresaId: number) {
    const empresa = await this.empresaConShalomPro(empresaId);
    if (empresa.shalomInstanceId) {
      // Si el proveedor falla igual desconectamos localmente (el usuario lo pidió),
      // pero queda el aviso porque el cupo seguiría tomado.
      await this.lat
        .eliminarInstancia(empresa.shalomInstanceId)
        .catch((e) =>
          this.logger.warn(
            `No se pudo eliminar la instancia ${empresa.shalomInstanceId} en Shalom: ${e?.message}. El cupo del plan podría seguir ocupado.`,
          ),
        );
    }
    await this.prisma.empresa.update({
      where: { id: empresaId },
      data: {
        shalomInstanceId: null,
        shalomInstanceNombre: null,
        shalomInstanceEstado: null,
        shalomInstanceError: null,
        shalomInstanceSyncAt: null,
        shalomPassword: null,
        shalomSecurityCode: null,
      },
    });
    return this.getInstancia(empresaId);
  }

  /**
   * Tipos de producto disponibles para la empresa. Shalom no expone catálogo
   * (todas las rutas /products dan 404), así que se derivan de las órdenes reales
   * de su propia cuenta — que además es lo correcto: el catálogo es por cuenta.
   * Si la cuenta no tiene historial, se devuelven los conocidos.
   */
  /**
   * Lista de tamaños para el selector del despacho. Antes esto sondeaba el
   * catálogo numérico de la cuenta contra Shalom (una llamada real a
   * /account/register con un id inválido a propósito); ya no hace falta:
   * los tamaños de TAMANOS_SHALOM son universales y no requieren red.
   */
  /**
   * Tamaños para el selector del despacho: lista fija y universal (es lo que
   * Shalom acepta en `content` para cualquier cuenta). Antes se sondeaba el
   * catálogo por cuenta contra el proveedor y, cuando esa llamada fallaba, el
   * selector salía vacío y todo se registraba como XS (Navilook pagaba S/10
   * por sobres de S/8).
   */
  async productos(empresaId: number) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { shalomTamanoDefault: true },
    });
    const porDefecto = tamanoPorKey(empresa?.shalomTamanoDefault) ?? tamanoPorKey('XS')!;
    return TAMANOS_SHALOM.map((t) => ({
      id: t.id,
      key: t.key,
      nombre: t.nombre,
      content: TARIFA_POR_TAMANO[t.key].content,
      porDefecto: t.id === porDefecto.id,
    }));
  }

  /**
   * Tarifa por tamaño para la ruta origen (agencia de la empresa) → destino,
   * según la cotización real de Shalom (POST /account/quote). Sirve para que la
   * cajera vea cuánto pagará el cliente al recoger antes de elegir el tamaño.
   */
  /**
   * Flete de "Otra medida" para la ruta (Mathyu `POST /shalom/shipments/quote`
   * con `package: 'custom'`). Cuesta una consulta, por eso se pide a mano.
   */
  /**
   * Hasta qué recibe la agencia de destino (y envía la de origen de la
   * empresa), de la lista de agencias ya cargada: no gasta consultas.
   */
  async limitesDeRuta(empresaId: number, destinoId: string, origenId?: string) {
    const empresa = await this.prisma.empresa.findUnique({ where: { id: empresaId }, select: { shalomAgenciaOrigenId: true } });
    const agencias: any[] = (await this.lat.getAgencias()).data ?? [];
    const buscar = (id?: string | null) => (id ? agencias.find((a) => String(a.terId) === String(id)) : undefined);
    const destino = buscar(destinoId);
    const origen = buscar(origenId || empresa?.shalomAgenciaOrigenId);
    return {
      destino: destino ? { nombre: destino.nombre, limiteRecibe: destino.limiteRecibe ?? null } : null,
      origen: origen ? { nombre: origen.nombre, limiteEnvia: origen.limiteEnvia ?? null } : null,
    };
  }

  async cotizarOtraMedida(
    empresaId: number,
    dto: { destinoId?: string | number; origenId?: string | number; pesoKg?: number; largoCm?: number; anchoCm?: number; altoCm?: number },
  ) {
    const empresa = await this.empresaConShalomPro(empresaId);
    const credsPro = this.credencialesPro(empresa);
    if (!this.lat.mathyuCliente?.activo || !credsPro) {
      throw new BadRequestException('Conecta tu cuenta Shalom Pro para cotizar "Otra medida".');
    }
    const origen = String(dto.origenId || empresa.shalomAgenciaOrigenId || '');
    const destino = String(dto.destinoId || '');
    const medidas = [dto.pesoKg, dto.largoCm, dto.anchoCm, dto.altoCm].map((v) => Number(v) || 0);
    if (!origen || !destino) throw new BadRequestException('Falta la agencia de origen o la de destino para cotizar.');
    if (medidas.some((v) => !v)) throw new BadRequestException('Pon el peso y el largo, ancho y alto para cotizar.');
    const fueraDeTope = fueraDeOtraMedida(medidas[0], [medidas[1], medidas[2], medidas[3]]);
    if (fueraDeTope) throw new BadRequestException(fueraDeTope);
    const q = await this.lat.mathyuCliente.cotizarShalom(credsPro, {
      origin: origen,
      destination: destino,
      package: 'custom',
      weightKg: medidas[0],
      lengthCm: medidas[1],
      widthCm: medidas[2],
      heightCm: medidas[3],
    });
    const precio = Number(q?.price);
    return { precio: Number.isFinite(precio) && precio > 0 ? precio : null, moneda: q?.currency ?? 'PEN' };
  }

  async tarifaPorTamano(empresaId: number, destinoId: string | number, origenId?: string | number) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { shalomAgenciaOrigenId: true },
    });
    const origen = Number(origenId || empresa?.shalomAgenciaOrigenId || 0);
    const destino = Number(destinoId || 0);
    if (!origen || !destino) {
      throw new BadRequestException(
        'Falta la agencia de origen (Perfil → Shalom Pro) o la de destino para cotizar.',
      );
    }
    const q = await this.lat.quote(origen, destino);
    const tariff = q?.data?.tariff ?? q?.tariff ?? {};
    const leadTime: string | null = q?.data?.lead_time ?? q?.lead_time ?? null;
    return {
      origen,
      destino,
      leadTime,
      tamanos: TAMANOS_SHALOM.map((t) => {
        const precio = Number(tariff[TARIFA_POR_TAMANO[t.key].tarifaKey]);
        return { id: t.id, key: t.key, nombre: t.nombre, precio: Number.isFinite(precio) && precio > 0 ? precio : null };
      }),
    };
  }

  /** Envíos pendientes de la cuenta conectada (espejo de Shalom Pro). */
  async pendientes(empresaId: number) {
    const empresa = await this.empresaConShalomPro(empresaId);
    if (!empresa.shalomInstanceId) {
      throw new BadRequestException(
        'Todavía no has conectado tu cuenta Shalom Pro.',
      );
    }
    return this.lat.pendingShipments(empresa.shalomInstanceId);
  }

  // ─── Crear guía desde un despacho ─────────────────────────────────────────

  /**
   * Crea la guía en Shalom Pro a partir de un despacho ya registrado y guarda el
   * N° de orden / clave devueltos en el EnvioDespacho, que es justo lo que el
   * rastreo (y el cron) necesitan para seguir el envío.
   */
  /**
   * Genera la guía Shalom del despacho. Si Shalom no responde (caída del
   * intermediario), el despacho queda con la guía pendiente y el job
   * VerificarGuiasPendientes la reintenta sola cada 10 min (guia-pendiente.ts).
   */
  async crearGuiaDesdeDespacho(
    comprobanteId: number,
    empresaId: number,
    dto: CrearGuiaDto = {},
    // `user`: quién la generó, para anotarlo en el historial del despacho.
    opts: { desdeReintento?: boolean; user?: any } = {},
  ) {
    // "Datos de Shalom protegidos": genera la primera guía del envío, pero no
    // la regenera, no elige la clave de retiro (sale la sugerida) y no cambia
    // el tipo de paquete que ya quedó guardado.
    if (tieneDatosCourierProtegidos(opts.user)) {
      const guardado = await this.prisma.envioDespacho.findFirst({
        where: { comprobanteId, comprobante: { empresaId } },
        select: { nroOrden: true, claveOrden: true, codigoGuia: true, shalomTipoProducto: true },
      });
      exigirPuedeCambiarGuia(opts.user, guardado);
      delete dto.clave;
      delete dto.forzar;
      if (guardado?.shalomTipoProducto) delete dto.tipoProducto;
    }
    // Lo que había antes de regenerar: la guía nueva pisa el N° de orden, el
    // código y la clave, y sin esto no queda rastro de la que sí lleva el
    // paquete (Hierba Sana, 01-12: regeneraron una guía ya despachada y el
    // cliente recibió los datos de la nueva, que no tenía paquete).
    const previo = await this.prisma.envioDespacho
      .findFirst({
        where: { comprobanteId, comprobante: { empresaId } },
        select: { nroOrden: true, claveOrden: true, claveEnvio: true },
      })
      .catch(() => null);
    await this.exigirQueEntreEnPaqueteShalom(comprobanteId, empresaId, dto);
    try {
      const r = await this.crearGuiaAhora(comprobanteId, empresaId, dto);
      await this.anotarGuiaEnHistorial(comprobanteId, empresaId, previo, r, opts.user);
      // La guía ya salió: limpiar el pendiente no puede tumbarla.
      try {
        await this.prisma.envioDespacho.updateMany({
          where: { comprobanteId, comprobante: { empresaId }, guiaPendiente: true },
          data: limpiarPendiente,
        });
      } catch {
        /* se reintenta en la próxima vuelta del job, que ve el N° de orden */
      }
      return r;
    } catch (e: any) {
      if (opts.desdeReintento || !esCaidaDelCourier(e, 'shalomStatus') && e?.getResponse?.()?.codigo !== 'COURIER_CAIDO') throw e;
      const envio = await this.prisma.envioDespacho.findFirst({
        where: { comprobanteId, comprobante: { empresaId } },
        select: { id: true, guiaPendiente: true },
      });
      if (envio && !envio.guiaPendiente) {
        await this.prisma.envioDespacho.update({
          where: { id: envio.id },
          data: marcarPendiente('SHALOM', dto, String(e?.getResponse?.()?.message ?? e?.message ?? '')),
        });
      }
      throw excepcionCaida(
        'SHALOM',
        'La guía quedó pendiente: la reintentamos sola cada 10 minutos (hasta 2 horas) y te avisamos cuando salga. Si es urgente, genérala en la web de Shalom y pega aquí el N° de orden.',
      );
    }
  }

  /**
   * Más de 10 kg o más grande que el Paquete L: en Shalom va como "Otra
   * medida", que la guía automática no admite (solo sobre a L). Crearla con un
   * tamaño menor la cobra mal y la agencia la rechaza (PUNTO FERRETERO 03-12:
   * combo de 21 kg). La venta queda guardada; la guía se hace en Shalom Pro.
   */
  private async exigirQueEntreEnPaqueteShalom(comprobanteId: number, empresaId: number, dto: CrearGuiaDto = {}) {
    const envio = await this.prisma.envioDespacho
      .findFirst({
        where: { comprobanteId, comprobante: { empresaId } },
        select: { pesoKg: true, altoCm: true, anchoCm: true, largoCm: true, shalomTipoProducto: true },
      })
      .catch(() => null);
    // Con "Otra medida" elegida va como `custom` con su peso y medidas.
    if (tamanoPorId(Number(dto.tipoProducto ?? envio?.shalomTipoProducto ?? 0))?.key === 'OTRA') return;
    const peso = Number(envio?.pesoKg) || 0;
    if (!peso) return;
    const lados = [envio?.largoCm, envio?.anchoCm, envio?.altoCm].map((v) => Number(v) || 0);
    if (tamanoShalomPara(peso, lados.every((l) => l > 0) ? (lados as [number, number, number]) : null)) return;
    throw new BadRequestException({
      codigo: 'PAQUETE_EXCEDE_SHALOM',
      message: `El paquete pesa ${Math.round(peso * 100) / 100} kg y no entra en ningún paquete de Shalom (el L es hasta 10 kg y 42×30×23 cm). En "Tamaño del paquete" elige OTRA MEDIDA y completa el largo, ancho y alto. La venta quedó guardada.`,
    });
  }

  /** Deja en el historial del despacho quién generó la guía y cuál reemplazó. Nunca tumba la guía. */
  private async anotarGuiaEnHistorial(
    comprobanteId: number,
    empresaId: number,
    previo: { nroOrden: string | null; claveOrden: string | null; claveEnvio: string | null } | null,
    creada: any,
    user?: any,
  ) {
    try {
      const envio = await this.prisma.envioDespacho.findFirst({
        where: { comprobanteId, comprobante: { empresaId } },
        select: { id: true, estado: true, historial: true },
      });
      if (!envio || !creada?.nroOrden) return;
      const usuarioId = Number(user?.sub ?? user?.id) || null;
      const usuario = usuarioId
        ? await this.prisma.usuario.findUnique({ where: { id: usuarioId }, select: { nombre: true } }).catch(() => null)
        : null;
      const historial = Array.isArray(envio.historial) ? (envio.historial as any[]) : [];
      await this.prisma.envioDespacho.update({
        where: { id: envio.id },
        data: {
          historial: [
            ...historial,
            {
              nota: notaGuiaGenerada(previo, String(creada.nroOrden)),
              fecha: new Date().toISOString(),
              estado: envio.estado,
              ...(usuarioId ? { usuarioId, usuarioNombre: usuario?.nombre ?? null } : {}),
            },
          ],
        },
      });
    } catch (e: any) {
      this.logger.warn(`No se pudo anotar la guía en el historial del comprobante ${comprobanteId}: ${e?.message}`);
    }
  }

  private async crearGuiaAhora(
    comprobanteId: number,
    empresaId: number,
    dto: CrearGuiaDto = {},
  ) {
    const empresa = await this.empresaConShalomPro(empresaId);
    // Con Mathyu alcanza con el correo y la contraseña de Shalom Pro guardados;
    // la "instancia" solo la necesita .lat.
    const credsPro = this.credencialesPro(empresa);
    const porMathyu = Boolean(this.lat.mathyuCliente?.activo && credsPro);
    if (!empresa.shalomInstanceId && !porMathyu) {
      throw new BadRequestException(
        'Conecta tu cuenta Shalom Pro antes de generar guías.',
      );
    }

    const envio = await this.prisma.envioDespacho.findFirst({
      where: { comprobanteId, comprobante: { empresaId } },
      include: {
        comprobante: {
          select: {
            id: true,
            serie: true,
            correlativo: true,
            cliente: {
              select: {
                nombre: true,
                nroDoc: true,
                telefono: true,
                direccion: true,
              },
            },
            detalles: { select: { descripcion: true, cantidad: true } },
          },
        },
      },
    });
    if (!envio) {
      throw new NotFoundException(
        'Este comprobante no tiene un despacho registrado.',
      );
    }
    // Un N° de orden escrito a mano que no es de Shalom no cuenta como guía.
    if (envio.nroOrden && nroOrdenShalomValido(envio.nroOrden) && envio.claveOrden && !dto.forzar) {
      throw new BadRequestException(
        `Este despacho ya tiene la guía ${envio.nroOrden} registrada.`,
      );
    }

    const catalogo = await this.lat.getAgencias();
    const agencias = catalogo.data ?? [];
    // Shalom caído: no se puede registrar igual; mejor dejarla pendiente que
    // culpar a la configuración por una agencia que falta en la lista de respaldo.
    if (catalogo.caida) throw excepcionCaida('SHALOM', '', catalogo.caida.desde);
    const origen = this.resolverAgencia(
      agencias,
      dto.origenId ?? empresa.shalomAgenciaOrigenId,
      dto.origenNombre ?? empresa.shalomAgenciaOrigenNombre,
    );
    if (!origen) {
      throw new BadRequestException(
        'Configura la agencia Shalom de origen de tu negocio antes de generar guías.',
      );
    }
    const destino = this.resolverAgencia(
      agencias,
      dto.destinoId ?? envio.shalomAgenciaDestinoId,
      dto.destinoNombre ?? envio.agenciaDestino,
    );
    if (!destino) {
      throw new BadRequestException(
        'No se pudo identificar la agencia Shalom de destino. Vuelve a elegirla en el despacho.',
      );
    }

    const cliente = envio.comprobante?.cliente;
    // El despacho guarda los campos del destinatario como cadena vacía cuando no
    // se llenan, así que `??` no sirve para encadenar: hay que saltar los vacíos.
    const dni = primeroNoVacio(
      documentoParaGuia(dto.dni),
      documentoParaGuia(envio.dniDestinatario),
      documentoParaGuia(cliente?.nroDoc),
    );
    const nombre = primeroNoVacio(
      dto.nombre,
      envio.nombreDestinatario,
      cliente?.nombre,
    );
    // Lo escrito al generar la guía manda; lo guardado en el despacho se revisa,
    // porque una guía con datos cruzados ya no se puede corregir desde aquí.
    if (
      !dto.dni &&
      !dto.nombre &&
      destinatarioNoCuadra({
        nombreDestinatario: envio.nombreDestinatario,
        dniDestinatario: envio.dniDestinatario,
        clienteNombre: cliente?.nombre,
        clienteDocumento: cliente?.nroDoc,
      })
    ) {
      throw new BadRequestException(
        `El despacho dice que recibe "${envio.nombreDestinatario}", pero la venta es de "${cliente?.nombre}". ` +
          'Si es un error, corrige el destinatario y el celular. Si recibe otra persona, escribe su DNI.',
      );
    }
    if (!dni) {
      throw new BadRequestException(
        'Falta el DNI del destinatario (el cliente no tiene un documento válido): escríbelo en el despacho.',
      );
    }
    if (!nombre) {
      throw new BadRequestException(
        'Falta el nombre o el documento del destinatario para generar la guía.',
      );
    }

    // Shalom arma el nombre concatenando name + firstname + lastname, así que son
    // las tres partes del documento (nombres / paterno / materno), NO el nombre
    // completo: mandar el completo en `name` lo duplicaba en la guía.
    const partes = await this.separarNombre(dni, nombre);

    const telefono = primeroNoVacio(
      dto.telefono,
      envio.celularDest,
      cliente?.telefono,
    );
    let digitos = String(telefono).replace(/\D/g, '');
    if (digitos.length === 11 && digitos.startsWith('51')) digitos = digitos.slice(2);
    if (!digitos) {
      throw new BadRequestException(
        'Falta el celular del destinatario para generar la guía.',
      );
    }
    // Shalom registra la guía con cualquier número (aceptó "12345" en el QA del
    // 21-10) y con uno así el destinatario no recibe los avisos de llegada.
    if (!/^9\d{8}$/.test(digitos)) {
      throw new BadRequestException(
        `El celular del destinatario (${telefono}) no es válido: debe tener 9 dígitos y empezar con 9.`,
      );
    }
    const phone = Number(digitos);

    // Tamaño del paquete: id fijo del selector > id del catálogo por cuenta
    // (despachos antiguos) > tamaño por defecto de la empresa > XS.
    const tipoProductoRaw = dto.tipoProducto ?? envio.shalomTipoProducto ?? null;
    const tipoProducto = Number(tipoProductoRaw ?? 0);
    let tamano: (typeof TARIFA_POR_TAMANO)[string] | null = null;
    const fijo = tamanoPorId(tipoProducto);
    if (fijo) {
      tamano = TARIFA_POR_TAMANO[fijo.key];
    } else if (tipoProducto > 0 && empresa.shalomInstanceId) {
      // Id del catálogo por cuenta: se pregunta al proveedor solo para saber a
      // qué tamaño corresponde; si falla, se sigue con el default.
      try {
        const catalogo = await this.lat.catalogoProductos(
          empresa.shalomInstanceId,
          Number(origen.terId),
          Number(destino.terId),
        );
        const nombreCatalogo = catalogo[String(tipoProducto)];
        if (nombreCatalogo) tamano = tamanoDesdeNombre(nombreCatalogo);
      } catch (e: any) {
        this.logger.warn(
          `No se pudo leer el catálogo de productos para el comprobante ${comprobanteId}: ${e?.message}`,
        );
      }
    }
    if (!tamano) {
      const porDefecto = tamanoPorKey((empresa as any).shalomTamanoDefault) ?? tamanoPorKey(process.env.SHALOM_TAMANO_DEFAULT) ?? null;
      tamano = porDefecto ? TARIFA_POR_TAMANO[porDefecto.key] : TAMANO_DEFECTO;
    }
    const tamanoKey = Object.keys(TARIFA_POR_TAMANO).find((k) => TARIFA_POR_TAMANO[k] === tamano) ?? 'XS';

    // "Otra medida": Shalom la cobra por peso y medidas, así que van las cuatro.
    const pesoKg = Number(envio.pesoKg) || 0;
    const ladosCm = [envio.largoCm, envio.anchoCm, envio.altoCm].map((v) => Number(v) || 0) as [number, number, number];
    if (tamanoKey === 'OTRA') {
      if (!pesoKg || ladosCm.some((l) => !l)) {
        throw new BadRequestException('Para "Otra medida" completa el peso (kg) y el largo, ancho y alto (cm) del paquete.');
      }
      if (!porMathyu) {
        throw new BadRequestException('"Otra medida" se genera con tu cuenta Shalom Pro conectada. Regístrala en Shalom Pro y pega aquí el N° de orden y la clave.');
      }
      const fueraDeTope = fueraDeOtraMedida(pesoKg, ladosCm);
      if (fueraDeTope) throw new BadRequestException(fueraDeTope);
    }
    // Agencias que solo reciben (o envían) hasta cierto tamaño, peso o volumen:
    // mejor avisar aquí que un pedido rebotado.
    const fueraDeAgencia =
      fueraDeLimite((destino as any).limiteRecibe, { tamano: tamanoKey, pesoKg, ladosCm }, destino.nombre, 'recibe') ??
      fueraDeLimite((origen as any).limiteEnvia, { tamano: tamanoKey, pesoKg, ladosCm }, origen.nombre, 'envía');
    if (fueraDeAgencia) throw new BadRequestException(fueraDeAgencia);

    // Clave de retiro (4 dígitos que presenta el destinatario en agencia). Si no
    // se manda, el proveedor reutiliza la última clave de la cuenta Shalom Pro y
    // Shalom la rechaza con "No puede usar la clave del día anterior" — así se
    // caían TODAS las guías del día siguiente a la última. Se genera una propia
    // por envío, distinta a las usadas por esta empresa en las últimas 48 h.
    // La clave escrita en el modal (dto.clave) manda; si no llega, la del
    // despacho solo cuenta cuando aún no tiene guía (al regenerar, la vieja
    // puede ser de otro día y Shalom la rechazaría: se vuelve a sugerir).
    const clave = await this.generarClaveRetiro(
      empresa.id,
      dto.clave ?? (envio.nroOrden ? null : envio.claveEnvio),
    );

    // ── Mathyu primero (intermediario principal desde el 20-11) ─────────────
    // Crea la guía en la cuenta Shalom Pro del negocio y devuelve de una vez el
    // N° de orden, el código, la clave de retiro, el ose_id y el precio. Si
    // Mathyu rechaza los datos (400) se avisa tal cual y NO se reintenta por
    // .lat: Shalom ya dijo que no. Si Mathyu no responde, tampoco se pasa a
    // .lat en el mismo intento (la guía pudo quedar creada): queda pendiente y
    // el reintento de los 10 minutos decide.
    if (porMathyu && credsPro) {
      try {
        // Shalom Pro exige la declaración jurada desde el 04-12 (PIERRE, Linna
        // Moda: "Debe seleccionar una opción de declaración jurada"). A una
        // cuenta de empresa se la rechaza: ahí se registra sin ella.
        const declaration = declaracionShalom(envio.tipoMercaderia, envio.contenidoPaquete);
        const crearPorMathyu = (conDeclaracion: boolean) => this.lat.mathyuCliente.crearGuiaShalom(credsPro, {
          ...(conDeclaracion ? { declaration } : {}),
          origin: String(origen.terId),
          destination: String(destino.terId),
          package: paqueteMathyu(tamanoKey),
          ...(tamanoKey === 'OTRA'
            ? { weightKg: pesoKg, lengthCm: ladosCm[0], widthCm: ladosCm[1], heightCm: ladosCm[2] }
            : {}),
          payer: 'sender',
          quantity: Number(envio.nroPaquetes) > 0 ? Number(envio.nroPaquetes) : 1,
          air: false,
          securityCode: clave,
          recipient: {
            document: dni,
            name: partes.nombres,
            paternalSurname: partes.apellidoPaterno,
            maternalSurname: partes.apellidoMaterno || undefined,
            phone: String(digitos),
          },
        });
        let creada: Awaited<ReturnType<typeof crearPorMathyu>>;
        try {
          creada = await crearPorMathyu(true);
        } catch (e: any) {
          if (!esDeclaracionNoAceptada(e?.message)) throw e;
          this.logger.warn(`No se aceptó la declaración jurada para la empresa ${empresa.id} (comprobante ${comprobanteId}): ${e?.message}. Se registra sin ella.`);
          creada = await crearPorMathyu(false);
        }
        if (!creada?.orderNumber) {
          throw new BadRequestException('Shalom no devolvió el N° de orden de la guía.');
        }
        const precio = Number(creada.price);
        const actualizado = await this.prisma.envioDespacho.update({
          where: { id: envio.id },
          data: {
            nroOrden: String(creada.orderNumber),
            // Guía nueva = código nuevo. Si Shalom no lo devolvió, se borra el
            // de la guía anterior: con el N° nuevo y el código viejo Shalom no
            // encuentra la guía, no se rastrea y al cliente no le llega ningún
            // aviso (Hierba Sana, 30-11). Vacío, el panel lo pide a mano.
            claveOrden: creada.orderCode ? String(creada.orderCode) : null,
            claveEnvio: String(creada.securityCode || clave),
            ...(creada.oseId ? { shalomOseId: String(creada.oseId) } : {}),
            shalomAgenciaDestinoId: destino.terId,
            shalomGuiaCreadaEn: new Date(),
            shalomTamano: tamanoKey,
            ...(Number.isFinite(precio) && precio > 0 ? { shalomFleteCotizado: precio } : {}),
          },
          select: { id: true, nroOrden: true, claveOrden: true, claveEnvio: true, shalomGuiaCreadaEn: true },
        });
        this.logger.log(`Guía Shalom ${creada.orderNumber} creada por Mathyu para el comprobante ${comprobanteId}`);
        return { ...actualizado, respuesta: creada, proveedor: 'mathyu' };
      } catch (error: any) {
        if (error instanceof HttpException) throw error;
        if (error?.courierCaido || error?.mathyuStatus == null) {
          // Mathyu caído del todo y la empresa tiene .lat: la guía sigue por
          // .lat más abajo (respaldo-lat.ts). Si no, sin respuesta o 5xx se
          // trata como caída (guía pendiente).
          // Sin .lat disponible (sin plan desde el 06-12) ni se pregunta: queda pendiente.
          const instanciaLat = this.lat.latDisponible?.() === false ? null : empresa.shalomInstanceId;
          if (instanciaLat && puedeSalirPorLat(error, await this.lat.mathyuNoResponde(), instanciaLat)) {
            this.logger.warn(`Mathyu caído (${error?.message}): la guía del comprobante ${comprobanteId} sale por .lat`);
          } else {
            this.logger.warn(`Mathyu no respondió al crear la guía del comprobante ${comprobanteId}: ${error?.message}`);
            throw excepcionCaida('SHALOM', 'La guía quedó pendiente y se reintenta sola.');
          }
        } else if (esBloqueoDeIngresoShalom(error?.message)) {
          // Shalom bloqueó el ingreso a la cuenta Pro (ingreso-shalom.ts): no
          // se llegó a entrar, así que la guía no existe. Queda pendiente.
          this.logger.warn(`Shalom bloqueó el ingreso al crear la guía del comprobante ${comprobanteId}: ${error?.message}`);
          throw excepcionCaida('SHALOM', 'La guía quedó pendiente y se reintenta sola.');
        } else {
          // 4xx: Shalom (vía Mathyu) rechazó los datos.
          this.logger.error(`Mathyu rechazó la guía del comprobante ${comprobanteId}: ${error?.message}`);
          // Un límite del intermediario (plan, saldo) no es un rechazo de Shalom.
          throw new BadRequestException(
            esLimiteDelIntermediario(error?.message)
              ? mensajeRechazoMathyu(error?.message)
              : `Shalom rechazó el envío: ${mensajeRechazoMathyu(error?.message)}`,
          );
        }
      }
    }

    // Flete cotizado para ese tamaño y ruta: se guarda en el despacho para
    // mostrarlo (resumen, WhatsApp al cliente, rótulo). Si la cotización falla
    // la guía se crea igual.
    let fleteCotizado: number | null = null;
    try {
      const q = await this.lat.quote(Number(origen.terId), Number(destino.terId));
      const precio = Number((q?.data?.tariff ?? q?.tariff ?? {})[tamano.tarifaKey]);
      if (Number.isFinite(precio) && precio > 0) fleteCotizado = precio;
    } catch (e: any) {
      this.logger.warn(`No se pudo cotizar el flete del comprobante ${comprobanteId}: ${e?.message}`);
    }


    // La declaración jurada solo la acepta Shalom cuando la cuenta Shalom Pro
    // que envía es de una persona natural; a una empresa (TIENDA MINERA SAC,
    // 21-10) le rechaza la guía con "La declaración jurada solo es para
    // persona natural". En su API es opcional, así que si la rechaza se
    // registra sin ella.
    let declarar = true;
    // Shalom dejó de responder estos rechazos con 200 { success:false } y ahora
    // manda 400 { message }, que createOrder lanza como excepción: sin pasarlo
    // a la forma vieja, los reintentos de abajo nunca corrían (TIENDA MINERA,
    // 10-11). Se guarda la excepción original para lanzarla tal cual si
    // ningún reintento la salva.
    // Camino .lat: sí o sí con instancia (si no hay, ya se avisó arriba).
    const instanceId = empresa.shalomInstanceId;
    if (!instanceId) {
      throw new BadRequestException('Conecta tu cuenta Shalom Pro antes de generar guías.');
    }
    const registrar = (claveRetiro: string): Promise<any> =>
      this.lat.createOrder({
        instanceId,
        origen: Number(origen.terId),
        destino: Number(destino.terId),
        documento: dni,
        name: partes.nombres,
        firstname: partes.apellidoPaterno,
        lastname: partes.apellidoMaterno,
        phone,
        content: tamano.content,
        clave: claveRetiro,
        cantidad: Number(envio.nroPaquetes) > 0 ? Number(envio.nroPaquetes) : 1,
        ...(declarar
          ? { declaracion_jurada: declararContenido(envio.tipoMercaderia, envio.contenidoPaquete) }
          : {}),
        ...(Number(envio.pesoKg) > 0 ? { peso: String(Number(envio.pesoKg)) } : {}),
        // Medidas del paquete (cm), si el despacho las tiene: van las tres o
        // ninguna, y solo con "Peso y medidas en los envíos" encendido.
        ...medidasParaGuiaShalom(empresa.envioPesoMedidas, envio),
      }).catch((error: any) => {
        if (!(error instanceof BadRequestException)) throw error;
        return { success: false, message: error.message, error };
      });
    let claveUsada = clave;
    let claveReemplazada: { solicitada: string; usada: string; motivo: string } | null = null;
    let respuesta = await registrar(claveUsada);
    if (
      respuesta?.success === false &&
      /declaraci[oó]n jurada/i.test(String(respuesta?.message ?? '')) &&
      /persona natural/i.test(String(respuesta?.message ?? ''))
    ) {
      this.logger.warn(
        `Shalom no acepta declaración jurada para la cuenta de la empresa ${empresa.id} (comprobante ${comprobanteId}); se registra sin ella.`,
      );
      declarar = false;
      respuesta = await registrar(claveUsada);
    }
    // Red de seguridad: la clave del día / configurada se repite entre guías
    // (así trabaja el negocio en el panel de Shalom). Si aun así Shalom la
    // rechazara por la clave, se reintenta UNA vez con una aleatoria en vez de
    // dejar caída la guía; el aviso queda en el log para revisarlo.
    if (
      respuesta?.success === false &&
      /clave/i.test(String(respuesta?.message ?? ''))
    ) {
      // Primero una clave configurada de la empresa que no sea la rechazada ni la
      // de ayer (así la "clave del día" no se desvía por un intento fallido);
      // si no hay, una aleatoria.
      const estado = await this.estadoClavesRetiro(empresa.id);
      const prohibidas = new Set([claveUsada, ...estado.usadasAyer, '0000', '1234']);
      const alternativa =
        estado.configuradas.find((c) => !prohibidas.has(c)) ??
        this.claveAleatoria(prohibidas);
      this.logger.warn(
        `Shalom rechazó la clave ${claveUsada} del comprobante ${comprobanteId} ("${respuesta?.message}"); se reintenta con ${alternativa}.`,
      );
      claveReemplazada = { solicitada: claveUsada, usada: alternativa, motivo: String(respuesta?.message ?? '') };
      claveUsada = alternativa;
      respuesta = await registrar(claveUsada);
    }

    // Shalom responde 200 con { success:false, message } cuando rechaza el
    // registro (p. ej. "Seleccione un producto"): sin esto se guardaba como éxito
    // una guía que nunca existió.
    if (respuesta?.success === false) {
      if (respuesta.error) throw respuesta.error;
      let motivo = String(respuesta?.message ?? '').trim();
      // Cuando el producto no es de la cuenta, Shalom adjunta el catálogo válido:
      // mostrarlo ahorra tener que adivinar cuál corresponde.
      const catalogo = respuesta?.data;
      if (catalogo && typeof catalogo === 'object' && !Array.isArray(catalogo)) {
        const opciones = Object.entries(catalogo)
          .map(([id, nombre]) => `${nombre} (${id})`)
          .join(', ');
        if (opciones) motivo += `. Opciones válidas: ${opciones}`;
      }
      this.logger.error(
        `Shalom rechazó el registro del comprobante ${comprobanteId}: ${motivo}`,
      );
      throw new BadRequestException(
        motivo
          ? `Shalom rechazó el envío: ${motivo}`
          : 'Shalom rechazó el envío sin indicar el motivo.',
      );
    }

    const guia = this.extraerGuia(respuesta);
    // /account/register no devuelve la clave de retiro: es la que mandamos.
    if (guia.nroOrden && !guia.claveEnvio) guia.claveEnvio = claveUsada;
    if (!guia.nroOrden) {
      // Sin el N° de orden no hay rastreo posible, así que hay que poder ver qué
      // devolvió realmente el proveedor en vez de adivinar.
      this.logger.warn(
        `Shalom no devolvió N° de orden para el comprobante ${comprobanteId}. Respuesta cruda: ${JSON.stringify(
          respuesta,
        ).slice(0, 1000)}`,
      );
    }

    // El registro devuelve el N° de guía y, casi siempre, el código de rastreo
    // (claveOrden) directo en `/account/register` — pero NUNCA trae ahí la
    // clave de envío (código de retiro de 4 dígitos, `code_val`), que solo
    // aparece en los pendientes de la cuenta. Por eso se consulta pendientes
    // en cuanto falte cualquiera de las dos, no solo cuando falte claveOrden.
    if (guia.nroOrden && (!guia.claveOrden || !guia.claveEnvio)) {
      const desdePendientes = await this.buscarClaveEnPendientes(
        instanceId,
        guia.nroOrden,
      );
      if (desdePendientes) {
        guia.claveOrden = guia.claveOrden ?? desdePendientes.claveOrden;
        guia.claveEnvio = guia.claveEnvio ?? desdePendientes.claveEnvio;
      } else if (!guia.claveOrden) {
        this.logger.warn(
          `Shalom creó la guía ${guia.nroOrden} pero no se pudo obtener su clave; el rastreo quedará incompleto.`,
        );
      }
    }

    const actualizado = await this.prisma.envioDespacho.update({
      where: { id: envio.id },
      data: {
        ...(guia.nroOrden ? { nroOrden: guia.nroOrden } : {}),
        // Con un N° de orden nuevo, el código de la guía anterior no sirve:
        // se borra si no llegó el nuevo (ver la rama de Mathyu, arriba).
        ...(guia.claveOrden
          ? { claveOrden: guia.claveOrden }
          : guia.nroOrden && guia.nroOrden !== envio.nroOrden
            ? { claveOrden: null }
            : {}),
        ...(guia.claveEnvio ? { claveEnvio: guia.claveEnvio } : {}),
        shalomAgenciaDestinoId: destino.terId,
        shalomGuiaCreadaEn: new Date(),
        shalomTamano: tamanoKey,
        ...(fleteCotizado != null ? { shalomFleteCotizado: fleteCotizado } : {}),
      },
      select: {
        id: true,
        nroOrden: true,
        claveOrden: true,
        claveEnvio: true,
        shalomGuiaCreadaEn: true,
      },
    });

    return {
      ...actualizado,
      respuesta,
      // Para que la cajera sepa que la clave que escribió no fue la que quedó.
      ...(claveReemplazada ? { claveReemplazada } : {}),
    };
  }

  /**
   * Nombres y apellidos por separado, como los pide Shalom. Primero se consulta
   * RENIEC por DNI (exacto); si falla, se parte el nombre guardado, que en el
   * sistema viene como "APELLIDOS, NOMBRES".
   */
  private async separarNombre(
    dni: string,
    nombreCompleto: string,
  ): Promise<{
    nombres: string;
    apellidoPaterno: string;
    apellidoMaterno: string;
  }> {
    // RENIEC solo conoce DNI: con carné/pasaporte la consulta siempre falla.
    const reniec = /^\d{8}$/.test(dni)
      ? await this.lat.consultarDni(dni).catch(() => null)
      : null;
    const d = reniec?.data ?? reniec;
    const nombres = String(d?.nombres ?? '').trim();
    const paterno = String(d?.apellidoPaterno ?? '').trim();
    if (nombres && paterno) {
      return {
        nombres,
        apellidoPaterno: paterno,
        apellidoMaterno: String(d?.apellidoMaterno ?? '').trim(),
      };
    }

    return partirNombreSinReniec(nombreCompleto);
  }

  /** Descripción del contenido para Shalom (fallback: los ítems del comprobante). */
  private armarProductos(envio: any): Array<{
    descripcion: string;
    cantidad: number;
  }> {
    const contenido = String(envio.contenidoPaquete ?? '').trim();
    if (contenido) {
      return [{ descripcion: contenido, cantidad: Number(envio.nroPaquetes) || 1 }];
    }
    const detalles: Array<{ descripcion: string; cantidad: number }> = (
      envio.comprobante?.detalles ?? []
    ).map((d: any) => ({
      descripcion: String(d.descripcion ?? '').slice(0, 120),
      cantidad: Math.max(1, Math.round(Number(d.cantidad) || 1)),
    }));
    if (detalles.length) return detalles;
    return [
      { descripcion: 'Mercadería', cantidad: Number(envio.nroPaquetes) || 1 },
    ];
  }

  /**
   * Resuelve una agencia por ter_id o, si solo hay texto (lo que guarda hoy el
   * despacho: "Nombre - Provincia - Departamento"), por coincidencia normalizada.
   */
  private resolverAgencia(
    agencias: ShalomAgencia[],
    terId?: string | null,
    texto?: string | null,
  ): ShalomAgencia | null {
    const id = String(terId ?? '').trim();
    if (id) {
      const porId = agencias.find((a) => a.terId === id);
      if (porId) return porId;
    }
    const buscado = this.normalizar(texto);
    if (!buscado) return null;
    const exacta =
      agencias.find((a) => this.normalizar(a.label) === buscado) ??
      agencias.find(
        (a) =>
          this.normalizar([a.nombre, a.provincia, a.departamento].join(' ')) ===
          buscado,
      ) ??
      // Despachos guardados como texto con el nombre que se mostraba antes.
      agencias.find((a) => this.normalizar(a.labelAnterior) === buscado);
    if (exacta) return exacta;
    // Sin coincidencia exacta caemos a la parcial, pero SOLO si es única: hay
    // agencias distintas con el mismo nombre (p. ej. dos "HUARAL - LIMA"), y
    // elegir la primera mandaría el paquete de un cliente real al local
    // equivocado. Ante ambigüedad es mejor fallar y pedir que la re-elijan.
    const parciales = agencias.filter(
      (a) =>
        this.normalizar(a.label).includes(buscado) ||
        this.normalizar(a.labelAnterior).includes(buscado),
    );
    if (parciales.length === 1) return parciales[0];
    if (parciales.length > 1) {
      throw new BadRequestException(
        `Hay ${parciales.length} agencias Shalom que coinciden con "${texto}". Vuelve a elegir la agencia de destino en el despacho para precisar cuál es.`,
      );
    }
    return null;
  }

  private normalizar(v?: string | null): string {
    return String(v ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  /** El proveedor puede devolver el id de instancia con distintos nombres. */
  private extraerInstanceId(respuesta: any): string | null {
    const v =
      respuesta?.instanceId ??
      respuesta?.instance_id ??
      respuesta?.id ??
      respuesta?.data?.instanceId ??
      respuesta?.data?.instance_id ??
      respuesta?.data?.id ??
      respuesta?.instance?.id ??
      null;
    return v != null ? String(v) : null;
  }

  /**
   * Busca en los envíos pendientes de la cuenta la orden recién creada, para
   * recuperar su clave (`code_service_order_empresarial`), que es la mitad que
   * falta para poder rastrear.
   */
  private async buscarClaveEnPendientes(
    instanceId: string,
    nroOrden: string,
  ): Promise<{ claveOrden: string | null; claveEnvio: string | null } | null> {
    try {
      const pendientes = await this.lat.pendingShipments(instanceId);
      const envios = Object.values(pendientes ?? {}).filter(
        (v): v is Record<string, any> => Boolean(v) && typeof v === 'object',
      );
      const match = envios.find(
        (e) => String(e.service_order_guia_empresarial ?? '') === String(nroOrden),
      );
      if (!match) return null;
      return {
        claveOrden: match.code_service_order_empresarial
          ? String(match.code_service_order_empresarial)
          : null,
        claveEnvio: match.code_val ? String(match.code_val) : null,
      };
    } catch (e: any) {
      this.logger.warn(`No se pudo leer pendientes para la clave: ${e?.message}`);
      return null;
    }
  }

  /** Extrae N° de orden / claves de la respuesta de /account/register. */
  private extraerGuia(respuesta: any): {
    nroOrden: string | null;
    claveOrden: string | null;
    claveEnvio: string | null;
  } {
    const d = respuesta?.data ?? respuesta ?? {};
    const orden = d?.order ?? d?.orden ?? d;
    const pick = (...claves: string[]): string | null => {
      for (const c of claves) {
        const v = orden?.[c] ?? d?.[c];
        if (v != null && String(v).trim() !== '') return String(v).trim();
      }
      return null;
    };
    return {
      // Forma real verificada de /account/register al crear con éxito:
      // { success:true, data:{ codigo:"DHND", guia:94883904, serie:"V947", ose_id } }
      nroOrden: pick(
        'guia',
        'orderNumber',
        'order_number',
        'nroOrden',
        'numero',
        'service_order_guia_empresarial',
      ),
      claveOrden: pick(
        'codigo',
        'orderCode',
        'order_code',
        'claveOrden',
        'clave',
        'code_service_order_empresarial',
      ),
      // "Clave de envío" es el código de retiro de 4 dígitos (así lo usan en el
      // panel: 2056, 0105…), que en Shalom viaja como `code_val`. NO es la serie
      // (V947), que es otra cosa.
      claveEnvio: pick('shipmentCode', 'claveEnvio', 'clave_envio', 'code_val'),
    };
  }

  /**
   * Refresca un envío contra Shalom y persiste el resultado. Devuelve el estado
   * previo y el derivado nuevo para que el scheduler decida si notificar.
   */
  async sincronizarEnvio(
    envioId: number,
    orderNumber: string,
    orderCode: string,
    empresaId?: number,
  ): Promise<{ estadoPrevio: string | null; derivado: ShalomDerivado & { avanzo?: boolean } }> {
    const previo = await this.prisma.envioDespacho
      .findUnique({ where: { id: envioId }, select: { shalomEstado: true } })
      .catch(() => null);
    const trackData = await this.track(orderNumber, orderCode, empresaId);
    const derivado = await this.persistir(envioId, trackData);
    return { estadoPrevio: previo?.shalomEstado ?? null, derivado };
  }
}

/** ose_id de Shalom: solo dígitos (va en la URL). */
export function oseNumerico(v: unknown): string | null {
  const t = String(v ?? '').trim();
  return /^\d+$/.test(t) ? t : null;
}

/** ose_id que dejó un rastreo guardado (los de .lat lo traían; los de Mathyu no). */
export function oseDelTracking(json: any): string | null {
  return oseNumerico(json?.ose_id) ?? oseNumerico(json?.search?.data?.ose_id) ?? oseNumerico(json?.order?.ose_id);
}
