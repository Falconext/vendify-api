import { ModuleRef } from '@nestjs/core';
import { asegurarPuedeCambiarEstado, tieneEstadoDespachoBloqueado } from './estado-despacho-bloqueado';
import { guardarPagoFlete, leerPagoFlete } from './pago-flete';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { agenciaParaAviso, nombreDeOtraAgencia, normalizarAgenciaTransporte, OTRA_AGENCIA } from './agencia-transporte';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { errorNroOrdenShalom } from '../shalom/nro-orden-shalom';
import { PrismaService } from '../prisma/prisma.service';
import { comprobantesDelAsesor } from '../common/utils/alcance-lectura';
import { ESTADOS_EN_AGENCIA, aPaquete, ordenarSinRecoger, resumenSinRecoger } from './sin-recoger';
import {
  CreateEnvioDespachoDto,
  UpdateEnvioDespachoDto,
  EstadoDespacho,
  ExportarRepartoQueryDto,
} from './dto/envio-despacho.dto';
import * as XLSX from 'xlsx';
import {
  consolidarProductos,
  esCourierDeAgencia,
  filaEva,
  filaGeneral,
  filaShalom,
  type FormatoOperacion,
  type OperacionEnvio,
} from './operaciones-logisticas';
import { destinoDelEnvio, textoSegunDestino } from './destino-envio';
import { DespachoConfigDto } from './dto/despacho-config.dto';
import { RepartidorService } from '../repartidor/repartidor.service';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { PagoService } from '../pago/pago.service';
import { planPermiteShalomPro } from '../shalom/shalom.util';
import { documentoParaGuia, TAMANOS_SHALOM } from '../shalom/shalom.service';
import {
  camposDesdePaquete,
  paqueteSugerido,
  type LineaPaquete,
  type PaqueteSugerido,
} from './paquete-sugerido';
import { empresaConPesoMedidas, paqueteSinSugerencia } from './envio-peso-medidas';
import { AVISO_FALTAN_FOTOS, faltanFotosParaDespachar } from './fotos-despacho-obligatorias';
import {
  direccionDeDomicilio,
  direccionDestinoDomicilio,
  direccionParaFichaCliente,
  elegirUltimaDireccion,
  referenciaDeEnvio,
  traeDireccion,
} from './direccion-domicilio';
import {
  exigirPuedeCambiarGuia,
  protegerCamposCourier,
  tieneDatosCourierProtegidos,
} from './datos-courier-protegidos';
import { errorDeTransicion } from './reparto-propio';
import { conPersona, normalizarPersona, personaAlEditar } from '../repartidor/persona-repartidor';

/**
 * Tamaño del envío para el Excel de Shalom Pro. El formulario guarda el tamaño
 * elegido solo como `shalomTipoProducto` (900002 = XXS…); `shalomTamano` lo
 * llena la guía creada por API. Sin esto, el Excel caía al tamaño por defecto
 * del negocio (Gerni 10-12: un M salía XS).
 */
export function tamanoShalomDelEnvio(e: { shalomTamano?: string | null; shalomTipoProducto?: number | string | null }): string {
  if (e.shalomTamano) return String(e.shalomTamano);
  const id = Number(e.shalomTipoProducto ?? 0);
  return TAMANOS_SHALOM.find((t) => t.id === id)?.key ?? '';
}
import { parseFechaSoloDia } from '../common/utils/fecha';
import { cobradoEnOrigenOT } from '../comprobante/cobrado-en-origen';
import { limpiarPendiente } from '../common/couriers/guia-pendiente';
import { rastreoPublico } from '../common/couriers/rastreo-publico';
import { esHorarioDeAvisos } from './horario-avisos';

/** Mensaje que saldría al cliente, armado sin enviarlo (vista previa). */
type MensajeArmado = { telefono: string; texto: string };

/** Lo que pasó con el aviso al cliente (para avisarle al negocio si no salió). */
interface RegistroAviso {
  salio: boolean;
  intento: boolean;
  error: string | null;
  cliente: string | null;
  pedido: string | null;
}

const ETIQUETA_ESTADO_AVISO: Partial<Record<EstadoDespacho, string>> = {
  // Los mismos nombres que el panel (PanelVentasView): "En agencia" se leía
  // como "lo dejé en la agencia" (Hierba Sana, 30-11).
  [EstadoDespacho.EN_CAMINO]: 'Despachado / en camino',
  [EstadoDespacho.EN_AGENCIA]: 'Llegó a agencia',
  [EstadoDespacho.EN_DESTINO]: 'Llegó a destino',
  [EstadoDespacho.ENTREGADO]: 'Entregado',
};

const ESTADOS_NOTIFICABLES = new Set([
  EstadoDespacho.EN_CAMINO,
  EstadoDespacho.EN_AGENCIA,
  EstadoDespacho.ENTREGADO,
]);

const COURIERS_A_AGENCIA = new Set(['SHALOM_PRO', 'SHALOM_COD', 'OLVA', OTRA_AGENCIA]);

/** "En destino" de un envío que se recoge en agencia se avisa como "En agencia". */
export function avisoComoAgencia(
  estado: string | undefined,
  envio: { transportista?: string | null; agenciaDestino?: string | null },
): boolean {
  if (estado !== EstadoDespacho.EN_DESTINO) return false;
  return (
    COURIERS_A_AGENCIA.has(String(envio.transportista ?? '')) ||
    !!envio.agenciaDestino?.trim()
  );
}

const MENSAJES_DEFAULT: Record<string, string> = {
  EN_CAMINO:
    'Hola {{nombre}}, tu pedido {{pedido}} ya está en camino 🚚. Repartidor: {{repartidor}}.',
  ENTREGADO:
    'Hola {{nombre}}, tu pedido {{pedido}} fue entregado exitosamente ✅. ¡Gracias por preferir {{empresa}}!',
};

const DESPACHO_FIELDS = [
  'transportista',
  'agenciaTransporte',
  'codigoGuia',
  'observaciones',
  'direccionDestino',
  'tipoEnvio',
  'agenciaDestino',
  'celularDest',
  'nroPaquetes',
  'turnoEnvio',
  'tipoMercaderia',
  'claveEnvio',
  'nroOrden',
  'claveOrden',
  'establecimiento',
  'empaquetador',
  'nombreDestinatario',
  'dniDestinatario',
  'contenidoPaquete',
  'shalomTipoProducto',
  'shalomAgenciaDestinoId',
  'pesoKg',
  // Medidas del paquete (cm): salen de la ficha de los productos o se escriben.
  'altoCm',
  'anchoCm',
  'largoCm',
  'montoCOD',
  'costoEnvio',
  'costoCourier',
  'pagarFlete',
  'aplicacionMontoCliente',
  // Reparto propio / motorizado externo
  'tipoVentaReparto',
  'distritoUbigeo',
  'distrito',
  'coordenadas',
  'provincia',
  'departamento',
  'referencia',
  'formaPagoCobro',
  'revisarProducto',
] as const;

const DESPACHO_TO_PEDIDO_ESTADO: Record<
  EstadoDespacho,
  { estadoEntrega: string; estadoEnvio: string }
> = {
  [EstadoDespacho.PREPARANDO]: {
    estadoEntrega: 'CONFIRMADO',
    estadoEnvio: 'POR_COORDINAR',
  },
  // Rótulo impreso, alistándose: para la tienda sigue sin salir.
  [EstadoDespacho.CONFIRMADO]: {
    estadoEntrega: 'CONFIRMADO',
    estadoEnvio: 'POR_COORDINAR',
  },
  [EstadoDespacho.EN_CAMINO]: {
    estadoEntrega: 'EN_TRANSITO',
    estadoEnvio: 'EN_REPARTO',
  },
  [EstadoDespacho.EN_AGENCIA]: {
    estadoEntrega: 'EN_AGENCIA',
    estadoEnvio: 'ENVIADO',
  },
  [EstadoDespacho.EN_DESTINO]: {
    estadoEntrega: 'EN_TRANSITO',
    estadoEnvio: 'EN_REPARTO',
  },
  [EstadoDespacho.ENTREGADO]: {
    estadoEntrega: 'ENTREGADO_COMPLETADO',
    estadoEnvio: 'ENTREGADO',
  },
  [EstadoDespacho.DEVUELTO]: {
    estadoEntrega: 'PENDIENTE',
    estadoEnvio: 'INCIDENCIA',
  },
};

@Injectable()
export class EnvioDespachoService {
  private readonly logger = new Logger(EnvioDespachoService.name);

  constructor(
    private prisma: PrismaService,
    private repartidorService: RepartidorService,
    private whatsapp: WhatsAppService,
    private pagos: PagoService,
    private moduleRef: ModuleRef,
  ) {}

  /** "Pago del flete" del envío de la venta (ver pago-flete.ts). */
  leerPagoFlete(comprobanteId: number, empresaId: number) {
    return leerPagoFlete(this.prisma, comprobanteId, empresaId);
  }

  guardarPagoFlete(comprobanteId: number, empresaId: number, costoCourier: unknown) {
    return guardarPagoFlete(this.prisma, comprobanteId, empresaId, costoCourier);
  }

  async getByComprobante(comprobanteId: number, empresaId: number) {
    await this.validateComprobante(comprobanteId, empresaId);
    const envio = await this.prisma.envioDespacho.findUnique({
      where: { comprobanteId },
      include: {
        repartidor: true,
        // La prueba de entrega viaja con el despacho: quien abre la ficha por
        // un reclamo la necesita ahí mismo, no en otra pestaña.
        evidencias: {
          where: { anuladaEn: null },
          orderBy: { tomadaEn: 'asc' },
          select: {
            id: true,
            url: true,
            tipo: true,
            // DESPACHO (antes de salir) o ENTREGA: la ficha las separa.
            etapa: true,
            nota: true,
            tomadaEn: true,
            usuarioNombre: true,
          },
        },
        // Sede desde la que sale el pedido: el reparto propio la muestra y la
        // exporta como origen (no es editable, es la del comprobante).
        comprobante: {
          select: { sedeId: true, sede: { select: { id: true, nombre: true } } },
        },
      },
    });
    if (!envio) return null;
    const { comprobante, ...rest } = envio as any;
    return this.withLegacyRepartidor({
      ...rest,
      sedeOrigenId: comprobante?.sedeId ?? null,
      sedeOrigenNombre: comprobante?.sede?.nombre ?? null,
    });
  }

  /** La vendedora con "No cambia el estado del despacho" no lo mueve (estado-despacho-bloqueado.ts). */
  async asegurarEstadoPermitido(
    user: any,
    comprobanteId: number,
    nuevo?: string | null,
    /** El courier que trae el cambio (un despacho nuevo todavía no lo tiene guardado). */
    transportista?: string | null,
  ): Promise<void> {
    if (!nuevo) return;
    const bloqueado = tieneEstadoDespachoBloqueado(user);
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: user?.empresaId ?? -1 },
      select: { fotosDespachoObligatorias: true },
    });
    const fotosObligatorias = Boolean(empresa?.fotosDespachoObligatorias);
    if (!bloqueado && !fotosObligatorias) return;
    const existente = await this.prisma.envioDespacho.findUnique({
      where: { comprobanteId },
      select: {
        id: true,
        estado: true,
        transportista: true,
        _count: { select: { evidencias: { where: { anuladaEn: null, etapa: 'DESPACHO' } } } },
      },
    });
    if (bloqueado) asegurarPuedeCambiarEstado(user, existente?.estado ?? null, nuevo);
    // Fotos del despacho obligatorias (fotos-despacho-obligatorias.ts).
    if (
      faltanFotosParaDespachar({
        activa: fotosObligatorias,
        estadoActual: existente?.estado ?? null,
        nuevo,
        transportista: transportista ?? existente?.transportista ?? null,
        fotos: existente?._count?.evidencias ?? 0,
      })
    ) {
      throw new BadRequestException(AVISO_FALTAN_FOTOS);
    }
  }

  /**
   * "Datos de Shalom protegidos": deja en el pedido solo lo que ese usuario
   * puede guardar (datos-courier-protegidos.ts). Lo llama el controlador antes
   * de crear o editar; el rastreo y los jobs entran directo y no se limitan.
   */
  async sinDatosCourierProtegidos<T extends Record<string, any>>(
    user: any,
    comprobanteId: number,
    dto: T,
  ): Promise<T> {
    if (!tieneDatosCourierProtegidos(user)) return dto;
    const existente = await this.prisma.envioDespacho.findUnique({
      where: { comprobanteId },
      select: { shalomTipoProducto: true, shalomTamano: true, tipoMercaderia: true },
    });
    return protegerCamposCourier(user, dto, existente);
  }

  // ── Paquete sugerido (PUNTO FERRETERO 28-11) ──────────────────────────────
  // Peso, medidas y tamaño de Shalom calculados de la ficha de los productos
  // de la venta, para que el asesor no los escriba (paquete-sugerido.ts).

  /**
   * Arma las líneas del paquete desde lo vendido: cada producto con sus datos
   * de envío (y los de su padre, si es variante); un kit se abre en sus
   * componentes. Los servicios no viajan y no cuentan. Un producto que no es
   * de la empresa se ignora.
   */
  private async lineasDePaquete(
    empresaId: number,
    entradas: {
      productoId?: number | null;
      comboId?: number | null;
      cantidad: number;
      descripcion?: string | null;
    }[],
  ): Promise<LineaPaquete[]> {
    const comboIds = [...new Set(entradas.map((e) => Number(e.comboId)).filter((n) => n > 0))];
    const combos = comboIds.length
      ? await this.prisma.combo.findMany({
          where: { id: { in: comboIds }, empresaId },
          select: { id: true, nombre: true, items: { select: { productoId: true, cantidad: true } } },
        })
      : [];
    const comboPorId = new Map(combos.map((c) => [c.id, c]));

    // Unidades reales por producto, con el kit ya abierto.
    const unidades: { productoId: number; cantidad: number; descripcion?: string | null }[] = [];
    const lineas: LineaPaquete[] = [];
    for (const e of entradas) {
      const cantidad = Number(e.cantidad);
      if (!Number.isFinite(cantidad) || cantidad <= 0) continue;
      const combo = Number(e.comboId) > 0 ? comboPorId.get(Number(e.comboId)) : undefined;
      if (combo) {
        for (const c of combo.items) {
          unidades.push({ productoId: c.productoId, cantidad: Number(c.cantidad) * cantidad });
        }
      } else if (Number(e.productoId) > 0) {
        unidades.push({ productoId: Number(e.productoId), cantidad, descripcion: e.descripcion });
      } else if (String(e.descripcion ?? '').trim()) {
        // Ítem libre: no tiene ficha, así que cuenta como "sin datos".
        lineas.push({ cantidad, descripcion: e.descripcion });
      }
    }

    const ids = [...new Set(unidades.map((u) => u.productoId))];
    const medidas = { pesoGramos: true, altoCm: true, anchoCm: true, largoCm: true, paquetesEnvio: true } as const;
    const productos = ids.length
      ? await this.prisma.producto.findMany({
          where: { id: { in: ids }, empresaId },
          select: {
            id: true,
            descripcion: true,
            atributosTecnicos: true,
            ...medidas,
            productoPadre: { select: medidas },
          },
        })
      : [];
    const productoPorId = new Map(productos.map((p) => [p.id, p]));
    for (const u of unidades) {
      const p = productoPorId.get(u.productoId);
      if (!p) continue;
      const tipo = String((p.atributosTecnicos as any)?.tipoProducto ?? '').toUpperCase();
      if (tipo === 'SERVICIO') continue;
      lineas.push({
        cantidad: u.cantidad,
        descripcion: p.descripcion || u.descripcion,
        pesoGramos: p.pesoGramos,
        altoCm: p.altoCm,
        anchoCm: p.anchoCm,
        largoCm: p.largoCm,
        paquetesEnvio: p.paquetesEnvio,
        padre: p.productoPadre,
      });
    }
    return lineas;
  }

  /** El paquete más el id del selector de tamaños de Shalom que le corresponde. */
  private conTamanoShalom(paquete: PaqueteSugerido) {
    return {
      ...paquete,
      shalomTipoProducto:
        TAMANOS_SHALOM.find((t) => t.key === paquete.shalomTamano)?.id ?? null,
    };
  }

  /** POS, antes de que exista la venta: el paquete del carrito. */
  async paqueteSugeridoDeItems(
    empresaId: number,
    items: {
      productoId?: number | null;
      comboId?: number | null;
      cantidad: number;
    }[],
  ) {
    // Interruptor apagado: nada que sugerir, y no se leen los productos.
    if (!(await empresaConPesoMedidas(this.prisma, empresaId))) return paqueteSinSugerencia();
    const lineas = await this.lineasDePaquete(empresaId, Array.isArray(items) ? items : []);
    return this.conTamanoShalom(paqueteSugerido(lineas));
  }

  /**
   * El paquete de una venta ya guardada. Si el envío agrupa otras notas del
   * mismo cliente (un solo paquete), sus productos también cuentan.
   */
  async paqueteSugeridoDeComprobante(comprobanteId: number, empresaId: number) {
    await this.validateComprobante(comprobanteId, empresaId);
    if (!(await empresaConPesoMedidas(this.prisma, empresaId))) return paqueteSinSugerencia();
    return this.paqueteDeComprobante(comprobanteId, empresaId);
  }

  /** El cálculo, sin mirar el interruptor: quien llama ya lo comprobó. */
  private async paqueteDeComprobante(comprobanteId: number, empresaId: number) {
    const agrupadas = await this.prisma.envioDespachoNota.findMany({
      where: { despacho: { comprobanteId } },
      select: { comprobanteId: true },
    });
    const detalles = await this.prisma.detalleComprobante.findMany({
      where: {
        comprobanteId: { in: [comprobanteId, ...agrupadas.map((n) => n.comprobanteId)] },
        comprobante: { empresaId },
      },
      select: {
        productoId: true,
        cantidad: true,
        descripcion: true,
        unidad: true,
        unidadesPorPaquete: true,
      },
    });
    const lineas = await this.lineasDePaquete(
      empresaId,
      detalles
        // Ítem libre de servicio (unidad ZZ) o el cobro del envío: no van en la caja.
        .filter(
          (d) =>
            d.productoId ||
            !(String(d.unidad ?? '').toUpperCase() === 'ZZ' || /(env[ií]o|flete|delivery)/i.test(d.descripcion ?? '')),
        )
        .map((d) => ({
          productoId: d.productoId,
          // Paquete vendido como una línea: viajan cantidad × unidades reales.
          cantidad: Number(d.cantidad) * (Number(d.unidadesPorPaquete) > 1 ? Number(d.unidadesPorPaquete) : 1),
          descripcion: d.descripcion,
        })),
    );
    return this.conTamanoShalom(paqueteSugerido(lineas));
  }

  /**
   * Al coordinar el envío por courier: el peso, las medidas y el tamaño de
   * Shalom que la pantalla no mandó y el despacho no tiene salen del paquete
   * sugerido. Nunca pisa un valor escrito o guardado, y si el cálculo falla el
   * envío se guarda igual.
   */
  private async camposDePaqueteSugerido(
    comprobanteId: number,
    empresaId: number,
    dto: CreateEnvioDespachoDto,
    guardado: Record<string, any> | null,
  ): Promise<Record<string, number>> {
    const transportista = String(dto.transportista ?? guardado?.transportista ?? '').toUpperCase();
    const esShalom = transportista.includes('SHALOM');
    if (!esShalom && !transportista.includes('OLVA')) return {};
    // Sin "Peso y medidas en los envíos" el despacho queda con lo que se escribió.
    if (!(await empresaConPesoMedidas(this.prisma, empresaId))) return {};
    try {
      await this.validateComprobante(comprobanteId, empresaId);
      const paquete = await this.paqueteDeComprobante(comprobanteId, empresaId);
      return camposDesdePaquete(paquete, dto, guardado, {
        esShalom,
        idDeTamano: (key) => TAMANOS_SHALOM.find((t) => t.key === key)?.id,
      });
    } catch (e: any) {
      this.logger.warn(`No se pudo calcular el paquete sugerido del comprobante ${comprobanteId}: ${e?.message}`);
      return {};
    }
  }

  async create(
    comprobanteId: number,
    empresaId: number,
    dto: CreateEnvioDespachoDto,
    usuarioId?: number,
  ) {
    const comprobante = await this.validateComprobante(
      comprobanteId,
      empresaId,
    );
    const existing = await this.prisma.envioDespacho.findUnique({
      where: { comprobanteId },
    });
    if (existing)
      throw new BadRequestException(
        'Este comprobante ya tiene un seguimiento de despacho.',
      );
    const errorOrden = errorNroOrdenShalom(dto.transportista, dto.nroOrden);
    if (errorOrden) throw new BadRequestException(errorOrden);
    // Ya viaja en el paquete de otra nota: un segundo despacho sería un
    // segundo envío (y una segunda guía de courier) por la misma mercadería.
    const agrupada = await this.prisma.envioDespachoNota.findUnique({
      where: { comprobanteId },
      select: { despacho: { select: { comprobante: { select: { serie: true, correlativo: true } } } } },
    });
    if (agrupada) {
      const c = agrupada.despacho.comprobante;
      throw new BadRequestException(
        `Esta nota ya va en el envío de ${c.serie}-${String(c.correlativo).padStart(8, '0')}. Edita ese envío.`,
      );
    }

    const estadoInicial: EstadoDespacho =
      dto.estado ?? EstadoDespacho.PREPARANDO;
    const usuarioNombre = await this.resolveUsuarioNombre(usuarioId);
    const historial = [
      {
        estado: estadoInicial,
        fecha: new Date().toISOString(),
        nota: 'Despacho creado',
        ...(usuarioId && { usuarioId, usuarioNombre }),
      },
    ];
    const repartidorId = await this.repartidorService.resolveForEmpresa(
      empresaId,
      {
        repartidorId: dto.repartidorId,
        repartidor: dto.repartidor,
        sedeId: comprobante.sedeId,
      },
    );

    const sinRepartidor = esCourierDeAgencia(dto.transportista);
    const destino = await this.camposDeDestino(dto);
    const envio = await this.prisma.envioDespacho.create({
      data: {
        comprobanteId,
        estado: estadoInicial,
        historial,
        direccionDestino:
          dto.direccionDestino ?? comprobante.cliente?.direccion ?? null,
        // Fecha "solo día": a mediodía UTC para que en Lima no se vea el día anterior.
        fechaEstimada: dto.fechaEstimada
          ? parseFechaSoloDia(dto.fechaEstimada)
          : null,
        ...(repartidorId !== undefined && !sinRepartidor && { repartidorId }),
        // Quién de las personas del repartidor lo lleva (INDRIVER → Pepe).
        ...(repartidorId != null && !sinRepartidor && { repartidorPersona: normalizarPersona(dto.repartidorPersona) }),
        ...this.pickFields(dto),
        ...destino,
        // Peso, medidas y tamaño que no se escribieron: de los productos.
        ...(await this.camposDePaqueteSugerido(comprobanteId, empresaId, dto, null)),
      },
      include: { repartidor: true },
    });
    await this.syncAdelantoDesdeEnvio(comprobanteId, empresaId, dto);
    await this.syncPedidoTiendaByComprobante(comprobanteId, estadoInicial);
    await this.backfillTelefonoCliente(
      comprobante.clienteId,
      comprobante.cliente?.telefono,
      dto.celularDest,
    );
    await this.ligarDireccionAlCliente(comprobante.clienteId, empresaId, envio, !!dto.actualizarFichaCliente);
    return this.withLegacyRepartidor(envio);
  }

  async upsert(
    comprobanteId: number,
    empresaId: number,
    dto: CreateEnvioDespachoDto,
    usuarioId?: number,
  ) {
    const existing = await this.prisma.envioDespacho.findUnique({
      where: { comprobanteId },
    });
    if (existing) {
      // Despacho que ya existía sin peso, medidas o tamaño (p. ej. se guardó
      // antes de elegir Shalom): se completan aquí, sin tocar lo ya guardado.
      const sugeridos = await this.camposDePaqueteSugerido(comprobanteId, empresaId, dto, existing);
      return this.update(comprobanteId, empresaId, { ...dto, ...sugeridos }, usuarioId);
    }
    return this.create(comprobanteId, empresaId, dto, usuarioId);
  }

  /**
   * Un solo envío para varias notas del mismo cliente: el despacho vive en la
   * nota de `comprobanteId` y estas otras quedan enlazadas a él. No se crea
   * otro despacho ni otra guía: el paquete es uno.
   */
  async agregarNotas(comprobanteId: number, empresaId: number, ids: number[]) {
    await this.validateComprobante(comprobanteId, empresaId);
    const principal = await this.prisma.comprobante.findUnique({
      where: { id: comprobanteId },
      select: { clienteId: true },
    });
    const despacho = await this.prisma.envioDespacho.findUnique({
      where: { comprobanteId },
      select: { id: true },
    });
    if (!despacho) throw new NotFoundException('Primero guarda el envío de esta nota.');
    const otras = [...new Set((ids ?? []).map(Number))].filter(
      (n) => Number.isInteger(n) && n > 0 && n !== comprobanteId,
    );
    if (!otras.length) return { despachoId: despacho.id, notas: [] };
    const notas = await this.prisma.comprobante.findMany({
      where: { id: { in: otras }, empresaId },
      select: {
        id: true, serie: true, correlativo: true, clienteId: true, estadoEnvioSunat: true,
        envioDespacho: { select: { id: true } },
        despachoAgrupado: { select: { despachoId: true } },
      },
    });
    if (notas.length !== otras.length) throw new NotFoundException('Alguna de las notas no existe');
    const doc = (n: { serie: string; correlativo: number }) => `${n.serie}-${n.correlativo}`;
    for (const n of notas) {
      if (n.estadoEnvioSunat === 'ANULADO') throw new BadRequestException(`${doc(n)} está anulada`);
      if (n.clienteId !== principal?.clienteId) {
        throw new BadRequestException('Un envío es para un solo cliente: las notas son de clientes distintos.');
      }
      if (n.envioDespacho) throw new BadRequestException(`${doc(n)} ya tiene su propio envío. Quítalo primero.`);
      if (n.despachoAgrupado && n.despachoAgrupado.despachoId !== despacho.id) {
        throw new BadRequestException(`${doc(n)} ya va en otro envío.`);
      }
    }
    await this.prisma.envioDespachoNota.createMany({
      data: notas.map((n) => ({ comprobanteId: n.id, despachoId: despacho.id })),
      skipDuplicates: true,
    });
    return { despachoId: despacho.id, notas: notas.map(doc) };
  }

  /**
   * Rótulos impresos → "Confirmado": para no confundirlos con los pedidos nuevos
   * ni imprimirlos otra vez. Solo pasan los que siguen en Preparando: uno que ya
   * salió no retrocede. Va por `update`, así queda en el historial quién lo
   * imprimió. No avisa al cliente.
   */
  async marcarRotulosImpresos(
    empresaId: number,
    comprobanteIds: number[],
    usuarioId?: number,
  ) {
    const ids = [
      ...new Set(
        (comprobanteIds ?? [])
          .map(Number)
          .filter((n) => Number.isInteger(n) && n > 0),
      ),
    ];
    if (!ids.length) return { confirmados: 0 };
    const preparando = await this.prisma.envioDespacho.findMany({
      where: {
        comprobanteId: { in: ids },
        estado: EstadoDespacho.PREPARANDO,
        comprobante: { empresaId },
      },
      select: { comprobanteId: true },
    });
    for (const e of preparando) {
      await this.update(
        e.comprobanteId,
        empresaId,
        { estado: EstadoDespacho.CONFIRMADO } as UpdateEnvioDespachoDto,
        usuarioId,
        // Solo al historial: `observaciones` son las indicaciones de entrega.
        'Rótulo impreso',
      );
    }
    return { confirmados: preparando.length };
  }

  async update(
    comprobanteId: number,
    empresaId: number,
    dto: UpdateEnvioDespachoDto,
    usuarioId?: number,
    /** Nota para el historial cuando el cambio no trae observaciones propias. */
    notaHistorial?: string,
    /**
     * `hechoEn`: la hora real de la acción del motorizado (sin señal llega después).
     * `automatico`: lo cambió el rastreo (Shalom/Olva), no una persona. De
     * noche su aviso al cliente se guarda para las 8 a. m. (horario-avisos.ts).
     */
    opciones: { hechoEn?: Date; automatico?: boolean; ahora?: Date } = {},
  ) {
    const comprobante = await this.validateComprobante(
      comprobanteId,
      empresaId,
    );
    const envio = await this.prisma.envioDespacho.findUnique({
      where: { comprobanteId },
    });
    if (!envio)
      throw new NotFoundException(
        'No existe seguimiento de despacho para este comprobante.',
      );

    // Solo se valida el N° de orden que cambia: uno viejo mal escrito no debe
    // impedir editar otra cosa del despacho.
    if (dto.nroOrden !== undefined && String(dto.nroOrden ?? '').trim() !== String(envio.nroOrden ?? '').trim()) {
      const errorOrden = errorNroOrdenShalom(dto.transportista ?? envio.transportista, dto.nroOrden);
      if (errorOrden) throw new BadRequestException(errorOrden);
    }

    let historial: any[] = Array.isArray(envio.historial)
      ? (envio.historial as any[])
      : [];
    if (dto.estado && dto.estado !== envio.estado) {
      const usuarioNombre = await this.resolveUsuarioNombre(usuarioId);
      historial = [
        ...historial,
        {
          estado: dto.estado,
          // El motorizado sin señal: la hora en que lo hizo, no la de llegada.
          fecha: (opciones.hechoEn ?? new Date()).toISOString(),
          nota: dto.observaciones ?? notaHistorial ?? null,
          ...(usuarioId && { usuarioId, usuarioNombre }),
        },
      ];
    }
    const repartidorId = await this.repartidorService.resolveForEmpresa(
      empresaId,
      {
        repartidorId: dto.repartidorId,
        repartidor: dto.repartidor,
      },
    );

    const estadoCambia = dto.estado && dto.estado !== envio.estado;
    const destino = await this.camposDeDestino(dto, envio);
    // Shalom u Olva llevan el paquete: un repartidor que quedó de cuando era
    // reparto propio se seguía mostrando en el panel ("INDRIVE" en un Shalom Pro).
    const quitarRepartidor = esCourierDeAgencia(dto.transportista ?? envio.transportista);

    const updated = await this.prisma.envioDespacho.update({
      where: { comprobanteId },
      data: {
        // N° de orden pegado a mano (guía hecha en la web del courier): la guía
        // pendiente ya no hace falta reintentarla (guia-pendiente.ts).
        ...(String(dto.nroOrden ?? '').trim() && envio.guiaPendiente ? limpiarPendiente : {}),
        ...(dto.estado !== undefined && { estado: dto.estado as any }),
        // La hora de la entrega se sella cuando pasa a ENTREGADO: el reclamo
        // "no me llegó" siempre se discute con una fecha, y dentro del
        // historial Json no se puede filtrar ni ordenar.
        ...(estadoCambia &&
          dto.estado === EstadoDespacho.ENTREGADO && {
            entregadoEn: opciones.hechoEn ?? new Date(),
          }),
        // Reparto propio: si el pedido vuelve a salir (o se entrega), el
        // intento fallido anterior deja de estar vigente. El historial queda.
        ...(estadoCambia &&
          (dto.estado === EstadoDespacho.EN_CAMINO ||
            dto.estado === EstadoDespacho.ENTREGADO) && {
            noEntregadoEn: null,
            noEntregadoMotivo: null,
          }),
        // Un aviso guardado de la noche ya no corresponde si el estado cambió
        // otra vez: sale el del estado nuevo (o ninguno, si se cambió a mano).
        ...(estadoCambia && { avisoDiferido: null }),
        ...(dto.fechaEstimada !== undefined && {
          fechaEstimada: parseFechaSoloDia(dto.fechaEstimada),
        }),
        ...(quitarRepartidor
          ? { repartidorId: null }
          : repartidorId !== undefined && { repartidorId }),
        ...personaAlEditar({
          quitarRepartidor,
          persona: dto.repartidorPersona,
          repartidorId,
          repartidorActual: envio.repartidorId,
        }),
        historial,
        ...this.pickFields(dto),
        ...destino,
      },
      include: { repartidor: true },
    });

    await this.syncAdelantoDesdeEnvio(comprobanteId, empresaId, dto);
    await this.backfillTelefonoCliente(
      comprobante.clienteId,
      comprobante.cliente?.telefono,
      dto.celularDest,
    );
    // Solo si este guardado trae el destino: un cambio de estado no toca la ficha.
    if (traeDireccion(dto) || dto.actualizarFichaCliente) {
      await this.ligarDireccionAlCliente(comprobante.clienteId, empresaId, updated, !!dto.actualizarFichaCliente);
    }
    if (dto.actualizarFichaCliente) {
      await this.completarFichaCliente(
        comprobante.clienteId,
        empresaId,
        dto.dniDestinatario,
        dto.nombreDestinatario,
        dto.celularDest,
      );
    }

    // El Panel de Ventas no tiene "En agencia": para un envío por agencia su
    // "En destino" es el "ya llegó, puede recoger" (igual que la vista previa de
    // mensajeParaEstado). Sin esto ese estado no avisaba nada al cliente
    // (i-Touch, 09-11).
    const estadoAviso = avisoComoAgencia(dto.estado, updated)
      ? EstadoDespacho.EN_AGENCIA
      : (dto.estado as EstadoDespacho);
    if (
      estadoCambia &&
      dto.notificar !== false &&
      ESTADOS_NOTIFICABLES.has(estadoAviso)
    ) {
      if (opciones.automatico && !esHorarioDeAvisos(opciones.ahora)) {
        await this.prisma.envioDespacho.update({
          where: { comprobanteId },
          data: { avisoDiferido: estadoAviso as any },
        });
      } else this.notificarCambioEstado(
        comprobanteId,
        empresaId,
        estadoAviso,
        updated.repartidor?.nombre ?? null,
      ).catch((e) => this.logger.warn(`WA despacho fallido: ${e.message}`));
    }

    if (estadoCambia) {
      await this.syncPedidoTiendaByComprobante(
        comprobanteId,
        dto.estado as EstadoDespacho,
      );
    }

    return this.withLegacyRepartidor(updated);
  }

  /**
   * La automatización de despacho (rastreo automático + plantillas de WhatsApp)
   * tiene la característica `tieneShalomGuias`. El resto ve la configuración, pero no la
   * puede modificar: el candado se aplica acá, no solo en la UI.
   */
  private async validarPlanAutomatizacion(empresaId: number) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: {
        plan: {
          select: {
            nombre: true,
            features: { select: { featureKey: true, enabled: true } },
          },
        },
      },
    });
    if (!planPermiteShalomPro(empresa?.plan)) {
      throw new ForbiddenException(
        'Tu plan no incluye la automatización de despacho. Consulta con tu asesor para habilitarla.',
      );
    }
  }

  async getConfig(empresaId: number) {
    const [config, empresa] = await Promise.all([
      this.prisma.despachoMensajeTemplate.findUnique({ where: { empresaId } }),
      this.prisma.empresa.findUnique({
        where: { id: empresaId },
        select: {
          shalomAutoTrackingActivo: true,
          plan: {
            select: {
              nombre: true,
              features: { select: { featureKey: true, enabled: true } },
            },
          },
        },
      }),
    ]);
    const base = config ?? {
      empresaId,
      mensajeEnCamino: MENSAJES_DEFAULT.EN_CAMINO,
      mensajeEntregado: MENSAJES_DEFAULT.ENTREGADO,
      // Opcionales: sin texto, provincia recibe el mismo aviso que Lima.
      mensajeEnCaminoAgencia: null,
      mensajeEntregadoAgencia: null,
      notificarEnCamino: true,
      notificarEntregado: true,
      claveEnAvisos: true,
    };
    return {
      ...base,
      // Opt-in del rastreo automático Shalom (cron 30 min). Default false.
      shalomAutoTrackingActivo: empresa?.shalomAutoTrackingActivo ?? false,
      // El plan permite editar esta configuración (`tieneShalomGuias`).
      habilitadoPorPlan: planPermiteShalomPro(empresa?.plan),
    };
  }

  /**
   * Paquetes que esperan en la agencia del courier y el cliente no recoge,
   * con los días que llevan ahí (sin-recoger.ts). Los de reparto propio no
   * entran: "llegó a destino" ahí es el motorizado en la puerta.
   */
  async sinRecoger(empresaId: number) {
    const despachos = await this.prisma.envioDespacho.findMany({
      where: {
        estado: { in: [...ESTADOS_EN_AGENCIA] as any },
        transportista: { notIn: ['PROPIOS', 'NO_APLICA'] },
        NOT: { transportista: null },
        comprobante: {
          empresaId,
          estadoEnvioSunat: { not: 'ANULADO' as any },
          NOT: { estadoPago: 'ANULADO' as any },
        },
      },
      select: {
        comprobanteId: true,
        transportista: true,
        agenciaTransporte: true,
        agenciaDestino: true,
        nroOrden: true,
        claveOrden: true,
        codigoGuia: true,
        celularDest: true,
        montoCOD: true,
        historial: true,
        actualizadoEn: true,
        comprobante: {
          select: {
            serie: true,
            correlativo: true,
            saldo: true,
            cliente: { select: { nombre: true, nroDoc: true, telefono: true } },
          },
        },
      },
      take: 1000,
    });
    const ahora = new Date();
    const paquetes = ordenarSinRecoger(despachos.map((d) => aPaquete(d, ahora)));
    return { resumen: resumenSinRecoger(paquetes), paquetes };
  }

  /**
   * El courier devolvió el paquete (el cliente no lo recogió): DEVUELTO, sin
   * aviso al cliente, con la nota en el historial. El retorno se pide en
   * Shalom; acá solo se registra que volvió.
   */
  async marcarDevuelto(comprobanteId: number, empresaId: number, usuarioId?: number, nota?: string) {
    const d = await this.prisma.envioDespacho.findFirst({
      where: { comprobanteId, comprobante: { empresaId } },
      select: { estado: true },
    });
    if (!d) throw new NotFoundException('No encontramos el despacho de esta venta.');
    if (d.estado === EstadoDespacho.DEVUELTO) {
      throw new BadRequestException('Este envío ya figura como devuelto.');
    }
    if (d.estado === EstadoDespacho.ENTREGADO) {
      throw new BadRequestException('Este envío ya fue entregado: no se puede marcar como devuelto.');
    }
    const aclaracion = String(nota ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    return this.update(
      comprobanteId,
      empresaId,
      { estado: EstadoDespacho.DEVUELTO, notificar: false } as never,
      usuarioId,
      aclaracion ? `Devuelto por el courier (no lo recogieron): ${aclaracion}` : 'Devuelto por el courier (no lo recogieron)',
    );
  }

  async upsertConfig(empresaId: number, dto: DespachoConfigDto) {
    await this.validarPlanAutomatizacion(empresaId);
    return this.prisma.despachoMensajeTemplate.upsert({
      where: { empresaId },
      create: { empresaId, ...dto },
      update: dto,
    });
  }

  /**
   * Activa/desactiva el rastreo automático Shalom para la empresa. Con `false`
   * (default) el cron de 30 min no actualiza estados ni envía WhatsApp a sus
   * clientes. Se activa recién cuando el empresario está avisado del automatismo.
   */
  async setAutoTracking(empresaId: number, activo: boolean) {
    await this.validarPlanAutomatizacion(empresaId);
    const empresa = await this.prisma.empresa.update({
      where: { id: empresaId },
      data: { shalomAutoTrackingActivo: activo },
      select: { shalomAutoTrackingActivo: true },
    });
    return { shalomAutoTrackingActivo: empresa.shalomAutoTrackingActivo };
  }

  async remove(comprobanteId: number, empresaId: number, user?: any) {
    await this.validateComprobante(comprobanteId, empresaId);
    // Con "Datos de Shalom protegidos" no se elimina un envío que ya tiene
    // guía: borrarlo y crearlo de nuevo sería cambiarle el N° de orden.
    if (tieneDatosCourierProtegidos(user)) {
      const envio = await this.prisma.envioDespacho.findUnique({
        where: { comprobanteId },
        select: { nroOrden: true, claveOrden: true, codigoGuia: true },
      });
      exigirPuedeCambiarGuia(user, envio);
    }
    await this.prisma.envioDespacho.delete({ where: { comprobanteId } });
  }

  async listByEmpresa(
    empresaId: number,
    params?: {
      estado?: string;
      page?: number;
      limit?: number;
      /** Asesor que solo ve lo suyo: se listan solo sus envíos. */
      soloDeUsuarioId?: number;
    },
  ) {
    const page = params?.page ?? 1;
    const limit = params?.limit ?? 50;
    const skip = (page - 1) * limit;

    const where: any = {
      comprobante: {
        empresaId,
        ...(params?.soloDeUsuarioId ? comprobantesDelAsesor(params.soloDeUsuarioId) : {}),
      },
      ...(params?.estado ? { estado: params.estado } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.envioDespacho.findMany({
        where,
        skip,
        take: limit,
        orderBy: { creadoEn: 'desc' },
        include: {
          comprobante: {
            select: {
              id: true,
              serie: true,
              correlativo: true,
              tipoDoc: true,
              fechaEmision: true,
              mtoImpVenta: true,
              cliente: {
                select: {
                  id: true,
                  nombre: true,
                  nroDoc: true,
                  telefono: true,
                },
              },
              usuario: { select: { nombre: true } },
            },
          },
          repartidor: true,
        },
      }),
      this.prisma.envioDespacho.count({ where }),
    ]);

    return { data: items, total, page, totalPages: Math.ceil(total / limit) };
  }

  async panelUnificado(
    empresaId: number,
    params?: {
      fecha?: string;
      /** Día de ENTREGA programada. Ver nota abajo. */
      fechaEnvio?: string;
      page?: number;
      limit?: number;
      /** Asesor que solo ve lo suyo: se listan solo sus envíos. */
      soloDeUsuarioId?: number;
    },
  ) {
    const page = params?.page ?? 1;
    const limit = params?.limit ?? 50;
    const skip = (page - 1) * limit;

    const fechaWhere = params?.fecha
      ? {
          gte: new Date(`${params.fecha}T00:00:00-05:00`),
          lte: new Date(`${params.fecha}T23:59:59-05:00`),
        }
      : undefined;

    // Filtro por día de ENTREGA: "qué sale el jueves" (pedido de COMERCIAL
    // LINNA MODA, que despacha por día). `fechaEstimada` se guarda a mediodía
    // UTC (parseFechaSoloDia), así que el rango va en UTC y no en hora de Lima:
    // con el offset -05:00 el mediodía UTC del día siguiente también entraría.
    const envioWhere = params?.fechaEnvio
      ? {
          gte: new Date(`${params.fechaEnvio}T00:00:00.000Z`),
          lte: new Date(`${params.fechaEnvio}T23:59:59.999Z`),
        }
      : undefined;

    // Un pedido que sale el jueves pudo tomarse el lunes: cuando se filtra por
    // día de entrega, el día de creación deja de acotar o no se vería.
    const filtroDespacho = envioWhere
      ? { fechaEstimada: envioWhere }
      : fechaWhere
        ? { creadoEn: fechaWhere }
        : {};

    const [despachos, pedidos] = await Promise.all([
      this.prisma.envioDespacho.findMany({
        where: {
          comprobante: {
            empresaId,
            ...(params?.soloDeUsuarioId ? comprobantesDelAsesor(params.soloDeUsuarioId) : {}),
          },
          ...filtroDespacho,
        },
        orderBy: { creadoEn: 'desc' },
        take: limit,
        skip,
        include: {
          comprobante: {
            select: {
              id: true,
              serie: true,
              correlativo: true,
              tipoDoc: true,
              fechaEmision: true,
              mtoImpVenta: true,
              adelanto: true,
              saldo: true,
              estadoPago: true,
              cliente: {
                select: { nombre: true, telefono: true, nroDoc: true },
              },
              usuario: { select: { nombre: true } },
              // Cobranza en campo: vendedor de campo atribuido (se muestra en vez del usuario).
              vendedorCampoNombre: true,
            },
          },
          repartidor: true,
          notasExtra: {
            select: {
              comprobante: {
                select: { serie: true, correlativo: true, mtoImpVenta: true, saldo: true, adelanto: true },
              },
            },
          },
          // Fotos antes del despacho: la fila las marca con una cámara.
          _count: {
            select: {
              evidencias: { where: { anuladaEn: null, etapa: 'DESPACHO' } },
            },
          },
        },
      }),
      this.prisma.pedidoTienda.findMany({
        where: {
          empresaId,
          tipoEntrega: 'ENVIO',
          // Los pedidos de la tienda no son de ningún asesor.
          ...(params?.soloDeUsuarioId ? { id: -1 } : {}),
          // Ya pasado a comprobante: el despacho es el de ese documento.
          comprobanteId: null,
          ...(fechaWhere ? { creadoEn: fechaWhere } : {}),
        },
        orderBy: { creadoEn: 'desc' },
        take: limit,
        select: {
          id: true,
          codigoSeguimiento: true,
          clienteNombre: true,
          clienteTelefono: true,
          clienteDireccion: true,
          total: true,
          montoPagado: true,
          saldoPendiente: true,
          agenciaEnvio: true,
          estadoEnvio: true,
          estadoEntrega: true,
          creadoEn: true,
          repartidorId: true,
          repartidor: true,
          items: {
            select: {
              productoId: true,
              cantidad: true,
              precioUnit: true,
              producto: {
                select: { id: true, codigo: true, descripcion: true },
              },
            },
          },
        },
      }),
    ]);

    const despachosNormalizados = despachos.map((d) => {
      // Un paquete con varias notas cobra lo de todas.
      const notasDelPaquete: any[] = [d.comprobante, ...((d as any).notasExtra ?? []).map((x: any) => x.comprobante)];
      const pagadoDe = (c: any) => {
        const t = Number(c.mtoImpVenta);
        const sal = Number(c.saldo ?? 0);
        const ad = Number(c.adelanto ?? 0);
        return ad > 0 ? ad : sal === 0 ? t : t - sal;
      };
      const total = notasDelPaquete.reduce((s, c) => s + Number(c.mtoImpVenta), 0);
      const saldo = notasDelPaquete.reduce((s, c) => s + Number(c.saldo ?? 0), 0);
      const montoPagado = notasDelPaquete.reduce((s, c) => s + pagadoDe(c), 0);
      return {
        tipo: 'COMPROBANTE' as const,
        id: d.id,
        comprobanteId: d.comprobanteId,
        comprobanteTipoDoc: d.comprobante.tipoDoc,
        fotosDespacho: Number((d as any)._count?.evidencias ?? 0),
        referencia: `${d.comprobante.serie}-${String(d.comprobante.correlativo).padStart(8, '0')}`,
        notasIncluidas: ((d as any).notasExtra ?? []).map(
          (x: any) => `${x.comprobante.serie}-${String(x.comprobante.correlativo).padStart(8, '0')}`,
        ),
        cliente: d.comprobante.cliente?.nombre ?? '—',
        telefono: d.comprobante.cliente?.telefono ?? '',
        vendedor:
          (d.comprobante as any).vendedorCampoNombre ??
          d.comprobante.usuario?.nombre ??
          '—',
        total,
        montoPagado,
        saldoPendiente: saldo,
        courier: nombreDeOtraAgencia(d.transportista, (d as any).agenciaTransporte) ?? d.transportista ?? '—',
        tipoEnvio: d.tipoEnvio ?? '—',
        agenciaDestino: d.agenciaDestino ?? '—',
        // Entrega a domicilio (el distrito va más abajo, con el reparto propio).
        direccionDestino: d.direccionDestino ?? null,
        provincia: d.provincia ?? null,
        referenciaEnvio: d.referencia ?? null,
        celularDest: d.celularDest ?? '',
        nroPaquetes: d.nroPaquetes ?? 1,
        turnoEnvio: d.turnoEnvio ?? '—',
        codigoGuia: d.codigoGuia ?? '',
        nroOrden: d.nroOrden ?? '',
        claveOrden: d.claveOrden ?? '',
        repartidorId: d.repartidorId,
        repartidor: d.repartidor?.nombre ?? '—',
        repartidorPersona: d.repartidorPersona ?? null,
        repartidorData: d.repartidor,
        estado: d.estado,
        creadoEn: d.creadoEn,
        // Reparto propio: lo que el panel muestra como chips (distrito, tipo,
        // cobro en destino) sin abrir el modal.
        tipoVentaReparto: d.tipoVentaReparto ?? null,
        distrito: d.distrito ?? null,
        montoCOD: d.montoCOD ?? null,
        formaPagoCobro: d.formaPagoCobro ?? null,
        fechaEstimada: d.fechaEstimada ?? null,
      };
    });

    const pedidosNormalizados = pedidos.map((p) => ({
      tipo: 'PEDIDO_TIENDA' as const,
      id: p.id,
      pedidoId: p.id,
      referencia: p.codigoSeguimiento,
      cliente: p.clienteNombre,
      telefono: p.clienteTelefono,
      vendedor: 'Tienda online',
      total: Number(p.total),
      montoPagado: Number(p.montoPagado ?? 0),
      saldoPendiente: Number(
        p.saldoPendiente ??
          Math.max(Number(p.total) - Number(p.montoPagado ?? 0), 0),
      ),
      courier: p.agenciaEnvio ?? '—',
      tipoEnvio: 'AGENCIA',
      agenciaDestino: p.clienteDireccion ?? '—',
      celularDest: p.clienteTelefono,
      nroPaquetes: 1,
      turnoEnvio: '—',
      codigoGuia: '',
      repartidorId: p.repartidorId,
      repartidor: p.repartidor?.nombre ?? '—',
      repartidorData: p.repartidor,
      estado: p.estadoEnvio,
      estadoEntrega: p.estadoEntrega,
      items: p.items,
      creadoEn: p.creadoEn,
    }));

    const todos = [...despachosNormalizados, ...pedidosNormalizados].sort(
      (a, b) => new Date(b.creadoEn).getTime() - new Date(a.creadoEn).getTime(),
    );

    return { data: todos, total: todos.length };
  }

  /**
   * Avisa al cliente y, si no le llegó NADA (sin celular, número inválido,
   * WhatsApp caído), se lo dice al negocio en el panel. Antes la falla quedaba
   * solo en el log: el pedido cambiaba de estado y el cliente se quedaba sin
   * saber (27-11).
   */
  private async notificarCambioEstado(
    comprobanteId: number,
    empresaId: number,
    estado: EstadoDespacho,
    repartidorNombre: string | null,
    /** Si viene, no se envía nada: se deja acá el mensaje que saldría (vista previa). */
    armado?: MensajeArmado[],
    /** Vista previa para un usuario con "Datos de Shalom protegidos": sin la clave de retiro. */
    sinClave = false,
  ): Promise<void> {
    const registro: RegistroAviso = { salio: false, intento: false, error: null, cliente: null, pedido: null };
    await this.armarYEnviarAviso(comprobanteId, empresaId, estado, repartidorNombre, armado, registro, sinClave);
    if (!armado && registro.intento && !registro.salio) {
      await this.avisarAvisoNoSalio(empresaId, comprobanteId, estado, registro);
    }
  }

  private async avisarAvisoNoSalio(
    empresaId: number,
    comprobanteId: number,
    estado: EstadoDespacho,
    registro: RegistroAviso,
  ): Promise<void> {
    const motivo = registro.error ?? 'no se pudo enviar';
    try {
      const notificaciones = this.moduleRef.get(NotificacionesService, { strict: false });
      await notificaciones.notificarAdminsEmpresa({
        empresaId,
        tipo: 'WARNING',
        titulo: `No le llegó el aviso a ${registro.cliente ?? 'tu cliente'} · ${registro.pedido ?? ''}`.trim(),
        mensaje:
          `El pedido pasó a "${ETIQUETA_ESTADO_AVISO[estado] ?? estado}", pero el WhatsApp al cliente no salió (${motivo}). ` +
          'Avísale tú o revisa su celular en la ficha del cliente o en "Editar despacho".',
        metaData: { tipo: 'AVISO_DESPACHO_NO_SALIO', comprobanteId, estado, motivo },
      });
    } catch (e) {
      this.logger.warn(`No se pudo avisar que el aviso de ${comprobanteId} no salió: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async armarYEnviarAviso(
    comprobanteId: number,
    empresaId: number,
    estado: EstadoDespacho,
    repartidorNombre: string | null,
    armado: MensajeArmado[] | undefined,
    registro: RegistroAviso,
    sinClave = false,
  ): Promise<void> {
    const [comprobante, empresa, config, envio] = await Promise.all([
      this.prisma.comprobante.findFirst({
        where: { id: comprobanteId },
        select: {
          serie: true,
          correlativo: true,
          cliente: { select: { nombre: true, telefono: true } },
        },
      }),
      this.prisma.empresa.findUnique({
        where: { id: empresaId },
        select: { razonSocial: true },
      }),
      this.prisma.despachoMensajeTemplate.findUnique({ where: { empresaId } }),
      this.prisma.envioDespacho.findFirst({
        where: { comprobanteId },
        select: {
          tipoEnvio: true,
          transportista: true,
          agenciaDestino: true,
          agenciaTransporte: true,
          claveEnvio: true,
          nroOrden: true,
          claveOrden: true,
          celularDest: true,
        },
      }),
    ]);

    if (!comprobante) return;
    registro.cliente = comprobante.cliente?.nombre ?? null;
    registro.pedido = `${comprobante.serie}-${String(comprobante.correlativo).padStart(8, '0')}`;
    // Sin celular en la ficha (CLIENTES VARIOS, cliente sin datos) va al
    // "celular de destino" del despacho: antes no salía nada y nadie se enteraba.
    const telefono =
      String(comprobante.cliente?.telefono ?? '').trim() ||
      String(envio?.celularDest ?? '').trim();
    // Sin celular solo se cuenta como falla cuando de verdad tocaba avisar
    // (una empresa que apagó ese aviso no debe recibir la alerta).
    if (!telefono && armado) return;
    const avisar = async (texto: string) => {
      if (armado) {
        armado.push({ telefono, texto });
        return;
      }
      registro.intento = true;
      if (!telefono) {
        registro.error = 'el cliente no tiene celular';
        return;
      }
      // Un WhatsApp sin configurar puede LANZAR en vez de devolver un fallo:
      // como fallo, queda en el registro y el negocio se entera.
      const r = await this.whatsapp
        .enviarTexto(telefono, texto)
        .catch((e: unknown) => ({ success: false as const, error: e instanceof Error ? e.message : String(e) }));
      if (r.success) registro.salio = true;
      else {
        this.logger.warn(`WA de despacho no salió a ${telefono}: ${r.error}`);
        registro.error = r.error ? String(r.error) : null;
      }
    };

    const esEnCamino = estado === EstadoDespacho.EN_CAMINO;
    const esEnAgencia = estado === EstadoDespacho.EN_AGENCIA;
    const pedidoRef = `${comprobante.serie}-${String(comprobante.correlativo).padStart(8, '0')}`;

    const nombre = comprobante?.cliente?.nombre ?? 'Cliente';
    // Otra agencia (Cavassa, Emtrafesa…): el aviso la nombra.
    const agencia = agenciaParaAviso(envio?.agenciaDestino, envio?.transportista, envio?.agenciaTransporte);

    if (esEnAgencia) {
      const saldo = Number((comprobante as any)?.saldo ?? 0);
      const msg =
        saldo > 0
          ? `Hola ${nombre}! 📦 Tu pedido ${pedidoRef} llegó a ${agencia}. Para retirarlo confirma el pago restante de S/ ${saldo.toFixed(2)}. Te avisamos cuando esté listo. — ${empresa?.razonSocial ?? ''}`
          : `Hola ${nombre}! 📦 Tu pedido ${pedidoRef} ya está en ${agencia} y puedes recogerlo. — ${empresa?.razonSocial ?? ''}`;
      await avisar(msg);
      return;
    }

    const habilitado = esEnCamino
      ? (config?.notificarEnCamino ?? true)
      : (config?.notificarEntregado ?? true);
    if (!habilitado) return;

    // Lima (motorizado) y provincia (agencia) pueden tener textos distintos;
    // si el de provincia no está escrito, sale el general.
    const destino = destinoDelEnvio(envio);
    const general = esEnCamino
      ? (config?.mensajeEnCamino ?? MENSAJES_DEFAULT.EN_CAMINO)
      : (config?.mensajeEntregado ?? MENSAJES_DEFAULT.ENTREGADO);
    const plantilla = textoSegunDestino(
      destino,
      general,
      esEnCamino
        ? config?.mensajeEnCaminoAgencia
        : config?.mensajeEntregadoAgencia,
    ) as string;
    // Rastreo en la web del courier (Shalom/Olva): sirve aunque nuestro rastreo
    // esté caído (rastreo-publico.ts). El enlace se agrega solo si el texto del
    // negocio no lo puso con {{rastreo}}.
    const rastreo = rastreoPublico(envio?.transportista, envio?.nroOrden, envio?.claveOrden);
    const conRastreo =
      esEnCamino && rastreo && !/\{\{rastreo\}\}/.test(plantilla)
        ? `${plantilla}\n\n${rastreo.texto}`
        : plantilla;

    const mensaje = conRastreo
      .replace(/\{\{rastreo\}\}/g, rastreo?.url ?? '')
      .replace(/\{\{nombre\}\}/g, nombre)
      .replace(/\{\{pedido\}\}/g, pedidoRef)
      .replace(/\{\{repartidor\}\}/g, repartidorNombre ?? 'Sin asignar')
      .replace(/\{\{empresa\}\}/g, empresa?.razonSocial ?? '')
      .replace(/\{\{agencia\}\}/g, agencia)
      // Helou Shop, 06-11: trabaja contra entrega y da la clave cuando le
      // pagan. Apagada, {{clave}} queda vacío.
      .replace(
        /\{\{clave\}\}/g,
        config?.claveEnAvisos === false || sinClave ? '' : (envio?.claveEnvio ?? ''),
      )
      .trim();

    await avisar(mensaje);
  }

  /**
   * El mensaje que saldría al pasar a `estado`, para que el negocio lo vea y
   * lo edite antes de mandarlo (Panel de Ventas). `texto: null` = no hay a
   * quién avisarle (cliente sin celular).
   */
  async mensajeParaEstado(
    comprobanteId: number,
    empresaId: number,
    estado: string,
    user?: any,
  ) {
    await this.validateComprobante(comprobanteId, empresaId);
    // En el panel "En destino" es el "ya llegó, puede recoger": mismo texto que
    // el de la agencia.
    const base =
      estado === EstadoDespacho.EN_DESTINO
        ? EstadoDespacho.EN_AGENCIA
        : (estado as EstadoDespacho);
    if (ESTADOS_NOTIFICABLES.has(base)) {
      const envio = await this.prisma.envioDespacho.findUnique({
        where: { comprobanteId },
        select: { repartidor: { select: { nombre: true } } },
      });
      const armado: MensajeArmado[] = [];
      await this.notificarCambioEstado(
        comprobanteId,
        empresaId,
        base,
        envio?.repartidor?.nombre ?? null,
        armado,
        tieneDatosCourierProtegidos(user),
      );
      if (armado[0]) return armado[0];
    }
    // Los demás estados (o uno con el aviso apagado) no tienen mensaje propio:
    // se propone uno simple que el negocio puede editar o no mandar.
    const comp = await this.prisma.comprobante.findFirst({
      where: { id: comprobanteId },
      select: {
        serie: true,
        correlativo: true,
        cliente: { select: { nombre: true, telefono: true } },
      },
    });
    const telefono = comp?.cliente?.telefono;
    if (!comp || !telefono) return { telefono: null, texto: null };
    const pedido = `${comp.serie}-${String(comp.correlativo).padStart(8, '0')}`;
    const etiqueta: Record<string, string> = {
      PREPARANDO: 'en preparación 📦',
      CONFIRMADO: 'en preparación 📦',
      EN_CAMINO: 'en camino 🚚',
      EN_AGENCIA: 'en la agencia 📦',
      EN_DESTINO: 'en destino 📍',
      ENTREGADO: 'entregado ✅',
      DEVUELTO: 'devuelto',
    };
    return {
      telefono,
      texto:
        `Hola ${comp.cliente?.nombre ?? ''}, tu pedido ${pedido} está ${etiqueta[estado] ?? estado.toLowerCase()}.`.replace(
          /\s+,/,
          ',',
        ),
    };
  }

  /** Manda el mensaje que el negocio revisó o editó, por el WhatsApp del sistema. */
  async enviarMensajeCliente(
    comprobanteId: number,
    empresaId: number,
    telefono: string,
    texto: string,
  ) {
    await this.validateComprobante(comprobanteId, empresaId);
    if (!telefono?.trim() || !texto?.trim()) {
      throw new BadRequestException('Falta el celular o el mensaje.');
    }
    const r = await this.whatsapp.enviarTexto(telefono, texto.trim());
    if (!r.success) {
      throw new BadRequestException(r.error || 'No se pudo enviar el mensaje.');
    }
    return { enviado: true };
  }

  /**
   * Deja el saldo de la venta en `saldo` registrando lo que se cobró.
   *
   * Antes solo escribía el saldo y el estado: la venta quedaba "pagada" o con
   * menos deuda, pero el dinero no entraba a caja ni al historial de pagos. La
   * diferencia entre el saldo anterior y el nuevo es un cobro, y se registra
   * como tal, igual que `confirmarPago`.
   *
   * Subir el saldo no es un cobro: sería deshacer un pago, y eso se corrige en
   * Gestión de pagos, donde queda el rastro.
   */
  async actualizarSaldo(
    comprobanteId: number,
    empresaId: number,
    saldo: number,
    usuarioId?: number,
  ): Promise<void> {
    const comprobante = await this.prisma.comprobante.findFirst({
      where: { id: comprobanteId, empresaId },
      select: {
        id: true,
        mtoImpVenta: true,
        saldo: true,
        estadoPago: true,
        envioDespacho: { select: { formaPagoCobro: true } },
      },
    });
    if (!comprobante) throw new NotFoundException('Comprobante no encontrado');
    if (!Number.isFinite(Number(saldo))) {
      throw new BadRequestException('Indica el saldo que queda por cobrar.');
    }
    const total = this.round2(Number(comprobante.mtoImpVenta));
    const nuevoSaldo = this.round2(Math.max(Math.min(Number(saldo) || 0, total), 0));
    // Notas antiguas quedaron con saldo 0 sin estar cobradas: ahí lo que se
    // debe es el total.
    const saldoActual =
      String(comprobante.estadoPago) === 'PENDIENTE_PAGO' && Number(comprobante.saldo ?? 0) <= 0
        ? total
        : this.round2(Number(comprobante.saldo ?? 0));
    const cobrado = this.round2(saldoActual - nuevoSaldo);
    if (cobrado < 0) {
      throw new BadRequestException(
        'El saldo no puede subir desde aquí. Para corregir un cobro usa Gestión de pagos.',
      );
    }
    if (cobrado === 0) return;
    const forma = comprobante.envioDespacho?.formaPagoCobro;
    await this.pagos.registrarPago(
      comprobanteId,
      {
        monto: cobrado,
        medioPago: forma && forma !== 'NO_COBRAR' ? forma : 'EFECTIVO',
        observacion: 'Cobro registrado desde despacho',
      },
      usuarioId,
      empresaId,
    );
  }

  async confirmarPago(comprobanteId: number, empresaId: number): Promise<void> {
    const comprobante = await this.prisma.comprobante.findFirst({
      where: { id: comprobanteId, empresaId },
      select: {
        id: true,
        serie: true,
        correlativo: true,
        saldo: true,
        cliente: { select: { nombre: true, telefono: true } },
      },
    });
    if (!comprobante) throw new NotFoundException('Comprobante no encontrado');

    await this.prisma.comprobante.update({
      where: { id: comprobanteId },
      data: { saldo: 0, estadoPago: 'COMPLETADO' },
    });

    const telefono = comprobante.cliente?.telefono;
    if (telefono) {
      const empresa = await this.prisma.empresa.findUnique({
        where: { id: empresaId },
        select: { razonSocial: true },
      });
      const pedidoRef = `${comprobante.serie}-${String(comprobante.correlativo).padStart(8, '0')}`;
      const nombre = comprobante.cliente?.nombre ?? 'Cliente';
      const msg = `Hola ${nombre}! ✅ Tu pago fue confirmado. Ya puedes retirar tu pedido ${pedidoRef} de la agencia. ¡Gracias por tu compra! — ${empresa?.razonSocial ?? ''}`;
      this.whatsapp
        .enviarTexto(telefono, msg)
        .catch((e) =>
          this.logger.warn(`WA pago completo fallido: ${e.message}`),
        );
    }
  }

  /**
   * Manda los avisos automáticos que se guardaron de noche (horario-avisos.ts).
   * Lo llama el scheduler cada 15 min dentro del horario: si el servidor se
   * reinicia a las 8:00, la corrida siguiente los recoge igual.
   */
  async enviarAvisosDiferidos(ahora = new Date()): Promise<{ enviados: number; pendientes: number }> {
    if (!esHorarioDeAvisos(ahora)) return { enviados: 0, pendientes: 0 };
    const envios = await this.prisma.envioDespacho.findMany({
      where: { avisoDiferido: { not: null } },
      select: {
        id: true,
        comprobanteId: true,
        avisoDiferido: true,
        repartidor: true,
        comprobante: { select: { empresaId: true } },
      },
      orderBy: { actualizadoEn: 'asc' },
      take: 50,
    });
    let enviados = 0;
    for (const e of envios) {
      if (!e.avisoDiferido || !e.comprobante) continue;
      // Se reclama antes de mandar: dos réplicas (o una corrida que se pisa)
      // no le mandan el mismo aviso dos veces al cliente.
      const reclamado = await this.prisma.envioDespacho.updateMany({
        where: { id: e.id, avisoDiferido: e.avisoDiferido },
        data: { avisoDiferido: null },
      });
      if (reclamado.count !== 1) continue;
      try {
        await this.notificarCambioEstado(
          e.comprobanteId,
          e.comprobante.empresaId,
          e.avisoDiferido as EstadoDespacho,
          e.repartidor?.nombre ?? null,
        );
        enviados++;
      } catch (err) {
        this.logger.warn(`Aviso guardado de ${e.comprobanteId} fallido: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { enviados, pendientes: envios.length };
  }

  /**
   * "Salí" / "entregué", lo marca el motorizado con su usuario, con las mismas
   * transiciones que el panel (`errorDeTransicion`). Pasa por `update`, así
   * que el historial, el aviso al cliente y la tienda salen igual.
   */
  async marcarComoRepartidor(
    comprobanteId: number,
    empresaId: number,
    estado: string,
    opciones: { usuarioId?: number; origen: string; hechoEn?: Date },
  ): Promise<void> {
    if (estado !== EstadoDespacho.EN_CAMINO && estado !== EstadoDespacho.ENTREGADO) {
      throw new BadRequestException(
        'Ese estado no lo marca el repartidor: solo "En camino" o "Entregado".',
      );
    }
    const actual = await this.prisma.envioDespacho.findFirst({
      where: { comprobanteId, comprobante: { empresaId } },
      select: { estado: true },
    });
    if (!actual) {
      throw new NotFoundException(
        'No existe seguimiento de despacho para este comprobante.',
      );
    }
    const error = errorDeTransicion(actual.estado, estado);
    if (error) throw new BadRequestException(error);
    // Solo el estado: `observaciones` es la referencia de la dirección, no una
    // nota del historial, y mandarla la pisaría.
    await this.update(
      comprobanteId,
      empresaId,
      { estado: estado as never },
      opciones.usuarioId,
      undefined,
      { hechoEn: opciones.hechoEn },
    );
    this.logger.log(
      `Despacho ${comprobanteId}: ${estado} marcado por el repartidor desde ${opciones.origen}.`,
    );
  }

  /**
   * El motorizado salió pero no pudo entregar.
   *
   * No hay un estado "no entregado" en el enum (lo leen la app y otros
   * paneles): el despacho vuelve a CONFIRMADO con la marca `noEntregadoEn`, el
   * motivo y un intento más. Al cliente NO se le avisa nada.
   *
   * El cambio va en una sola escritura condicionada a que siga EN_CAMINO: dos
   * toques seguidos cuentan un intento, no dos.
   */
  async marcarNoEntregado(
    comprobanteId: number,
    empresaId: number,
    d: {
      guardado: string;
      texto: string;
      usuarioId?: number;
      quien?: string | null;
      /** La hora real (sin señal llega después); sin ella, ahora. */
      en?: Date;
    },
  ): Promise<void> {
    const envio = await this.prisma.envioDespacho.findFirst({
      where: { comprobanteId, comprobante: { empresaId } },
      select: { id: true, estado: true, historial: true },
    });
    if (!envio) {
      throw new NotFoundException(
        'No existe seguimiento de despacho para este comprobante.',
      );
    }
    const error = errorDeTransicion(envio.estado, 'NO_ENTREGADO');
    if (error) throw new BadRequestException(error);

    const quien = d.quien ?? (await this.resolveUsuarioNombre(d.usuarioId));
    const { count } = await this.prisma.envioDespacho.updateMany({
      where: { id: envio.id, estado: EstadoDespacho.EN_CAMINO as never },
      data: {
        estado: EstadoDespacho.CONFIRMADO as never,
        noEntregadoEn: d.en ?? new Date(),
        noEntregadoMotivo: d.guardado,
        intentosEntrega: { increment: 1 },
        historial: [
          ...(Array.isArray(envio.historial) ? (envio.historial as any[]) : []),
          {
            estado: EstadoDespacho.CONFIRMADO,
            fecha: (d.en ?? new Date()).toISOString(),
            nota: `No entregado: ${d.texto}`,
            ...(d.usuarioId && { usuarioId: d.usuarioId }),
            ...(quien && { usuarioNombre: quien }),
          },
        ],
      },
    });
    if (count === 0) {
      throw new BadRequestException(
        'El pedido ya no está en camino: alguien lo actualizó hace un momento. Vuelve a cargar tus entregas.',
      );
    }
    await this.syncPedidoTiendaByComprobante(
      comprobanteId,
      EstadoDespacho.CONFIRMADO,
    );
  }

  private async resolveUsuarioNombre(
    usuarioId?: number,
  ): Promise<string | null> {
    if (!usuarioId) return null;
    const u = await this.prisma.usuario.findUnique({
      where: { id: usuarioId },
      select: { nombre: true },
    });
    return u?.nombre ?? null;
  }

  private pickFields(dto: CreateEnvioDespachoDto) {
    const result: Record<string, any> = {};
    for (const key of DESPACHO_FIELDS) {
      if ((dto as any)[key] !== undefined) result[key] = (dto as any)[key];
    }
    if (result.agenciaTransporte !== undefined) {
      result.agenciaTransporte = normalizarAgenciaTransporte(result.agenciaTransporte);
    }
    return result;
  }

  /**
   * Lo del destino que no sale tal cual del DTO (ver `direccion-domicilio.ts`):
   *
   *  - a domicilio, la dirección que el formulario dejó en `agenciaDestino`
   *    también va a `direccionDestino`;
   *  - provincia y departamento salen del ubigeo del distrito cuando el
   *    formulario no los manda.
   *
   * `actual` es el despacho guardado, cuando es una edición.
   */
  private async camposDeDestino(
    dto: CreateEnvioDespachoDto,
    actual?: { tipoEnvio?: string | null } | null,
  ) {
    const campos: Record<string, string> = {};
    const direccion = direccionDestinoDomicilio(dto, actual);
    if (direccion !== undefined) campos.direccionDestino = direccion;

    const codigo = String(dto.distritoUbigeo ?? '').trim();
    // Vacío cuenta como "no lo mandaron": el formulario envía '' si no se tocó.
    const faltaProvincia = !String(dto.provincia ?? '').trim();
    const faltaDepartamento = !String(dto.departamento ?? '').trim();
    if (/^\d{6}$/.test(codigo) && (faltaProvincia || faltaDepartamento)) {
      const ubigeo = await this.prisma.ubigeo
        .findUnique({ where: { codigo }, select: { provincia: true, departamento: true } })
        .catch(() => null);
      if (ubigeo) {
        // El catálogo trae nombres con espacios sobrantes ("Lima ").
        if (faltaProvincia) campos.provincia = String(ubigeo.provincia ?? '').trim();
        if (faltaDepartamento) campos.departamento = String(ubigeo.departamento ?? '').trim();
      }
    }
    return campos;
  }

  /**
   * La dirección de una entrega a domicilio queda también en la ficha del
   * cliente, para que el próximo envío no la vuelva a pedir. Solo completa lo
   * que la ficha no tiene; con "actualizar ficha" la reemplaza. Las reglas
   * (y por qué CLIENTES VARIOS queda fuera) están en `direccionParaFichaCliente`.
   */
  private async ligarDireccionAlCliente(
    clienteId: number | null | undefined,
    empresaId: number,
    envio: Parameters<typeof direccionParaFichaCliente>[1],
    sobrescribir: boolean,
  ) {
    if (!clienteId || envio.tipoEnvio !== 'DOMICILIO') return;
    try {
      const cliente = await this.prisma.cliente.findFirst({
        where: { id: clienteId, empresaId },
        select: {
          id: true, nombre: true, nroDoc: true, direccion: true, distrito: true,
          provincia: true, departamento: true, ubigeo: true, referencia: true,
        },
      });
      const cambios = direccionParaFichaCliente(cliente, envio, { sobrescribir });
      if (!cliente || !Object.keys(cambios).length) return;
      await this.prisma.cliente.update({ where: { id: cliente.id }, data: cambios });
    } catch (e: any) {
      // La ficha es una comodidad: no debe tumbar el guardado del envío.
      this.logger.warn(`No se pudo guardar la dirección en el cliente ${clienteId}: ${e?.message}`);
    }
  }

  /**
   * Dirección para precargar una entrega a domicilio de este cliente: la de
   * su último envío a domicilio no anulado y, si nunca tuvo, la de su ficha.
   */
  async ultimaDireccionCliente(clienteId: number, empresaId: number) {
    const cliente = await this.prisma.cliente.findFirst({
      where: { id: clienteId, empresaId },
      select: {
        nombre: true, telefono: true, direccion: true, distrito: true,
        provincia: true, departamento: true, ubigeo: true, referencia: true,
      },
    });
    if (!cliente) throw new NotFoundException('Cliente no encontrado.');
    const envios = await this.prisma.envioDespacho.findMany({
      where: {
        tipoEnvio: 'DOMICILIO',
        comprobante: {
          empresaId,
          clienteId,
          estadoEnvioSunat: { not: 'ANULADO' as any },
          NOT: { estadoPago: 'ANULADO' as any },
        },
      },
      orderBy: { id: 'desc' },
      // Unos pocos: el más nuevo puede estar guardado a medias, sin dirección.
      take: 5,
      select: {
        tipoEnvio: true, direccionDestino: true, agenciaDestino: true, distrito: true,
        distritoUbigeo: true, provincia: true, departamento: true, referencia: true,
        coordenadas: true, celularDest: true, nombreDestinatario: true,
      },
    });
    return elegirUltimaDireccion(cliente, envios);
  }

  /**
   * Agencias de transporte que la empresa ya usó con "Otra agencia" (Cavassa
   * Cargo, Emtrafesa…), las más usadas primero, para sugerirlas al escribir.
   */
  async agenciasTransporteUsadas(empresaId: number): Promise<string[]> {
    const filas = await this.prisma.envioDespacho.groupBy({
      by: ['agenciaTransporte'],
      where: { transportista: OTRA_AGENCIA, agenciaTransporte: { not: null }, comprobante: { empresaId } },
      _count: { _all: true },
      orderBy: { _count: { agenciaTransporte: 'desc' } },
      take: 30,
    });
    return filas.map((f) => String(f.agenciaTransporte)).filter(Boolean);
  }

  private async syncAdelantoDesdeEnvio(
    comprobanteId: number,
    empresaId: number,
    dto: CreateEnvioDespachoDto,
  ) {
    const aplicacion = dto.aplicacionMontoCliente;
    if (aplicacion === undefined) return;

    const comprobante = await this.prisma.comprobante.findFirst({
      where: { id: comprobanteId, empresaId },
      select: { id: true, tipoDoc: true, mtoImpVenta: true, adelanto: true, comprobanteOrigenId: true },
    });
    if (!comprobante) return;

    const tiposInformalesConAdelanto = new Set([
      'NV',
      'NP',
      'OT',
      'TICKET',
      'CP',
      'RH',
    ]);
    if (!tiposInformalesConAdelanto.has(comprobante.tipoDoc)) return;

    const total = Number(comprobante.mtoImpVenta);
    const monto = Math.max(Number(dto.costoEnvio ?? 0), 0);
    const esAdelanto = aplicacion === 'ADELANTO' && monto > 0;

    // Limpiar SOLO los pagos que genera este método, para poder recalcularlos si
    // el envío se edita. Se identifican por su referencia determinista; las dos
    // observaciones son el formato antiguo, se mantienen para limpiar los que ya
    // existían antes de que hubiera referencia.
    const refEnvio = `${comprobante.tipoDoc}-ENVIO-${comprobanteId}`;
    const borrados = await this.prisma.pago.deleteMany({
      where: {
        comprobanteId,
        OR: [
          { referencia: refEnvio },
          {
            observacion: {
              in: [
                'Adelanto registrado desde coordinación de envío',
                'Pago adelantado registrado automáticamente',
              ],
            },
          },
        ],
      },
    });

    // Lo realmente cobrado hasta ahora (pagos de emisión, cobros posteriores…).
    const { _sum } = await this.prisma.pago.aggregate({
      where: { comprobanteId },
      _sum: { monto: true },
    });
    // Una nota que salió de una OT ya tiene cobrado el adelanto de la orden: si
    // no se suma, el adelanto del envío lo vuelve a registrar (LINNA MODA
    // NV01-49 y NV01-32).
    const yaPagado = this.round2(
      Number(_sum.monto ?? 0) +
        (await cobradoEnOrigenOT(this.prisma, comprobante.comprobanteOrigenId)),
    );

    if (esAdelanto) {
      const adelantoDto = Math.min(monto, total);
      // Cuando el adelanto ya se cobró al emitir el comprobante, el pago existe
      // desde `registrarPagosDeEmision` con el medio real (Yape, tarjeta...). No
      // se debe crear otro: antes se duplicaba porque el limpiador de arriba solo
      // buscaba por observación y la de emisión es distinta, así que el historial
      // mostraba dos pagos y el total pagado salía al doble.
      const falta = this.round2(adelantoDto - yaPagado);
      if (falta > 0) {
        await this.prisma.pago.create({
          data: {
            comprobanteId,
            empresaId,
            monto: falta,
            medioPago: 'EFECTIVO',
            observacion: 'Adelanto registrado desde coordinación de envío',
            referencia: refEnvio,
          },
        });
      }
      // El adelanto efectivo nunca puede ser menor a lo ya cobrado: si la venta
      // ya estaba pagada (o tenía cobros mayores) y en el despacho se escribe un
      // monto menor, antes el saldo se recalculaba como total − monto y una venta
      // Completada pasaba a Pago parcial con saldo inventado.
      const adelanto = Math.min(Math.max(adelantoDto, yaPagado), total);
      const saldo = Math.max(this.round2(total - adelanto), 0);
      await this.prisma.comprobante.update({
        where: { id: comprobanteId },
        data: {
          adelanto,
          saldo,
          estadoPago: (saldo > 0 ? 'PAGO_PARCIAL' : 'COMPLETADO') as any,
        },
      });
      return;
    }

    // Sin adelanto en el envío: el estado de pago de la venta NO se toca.
    // Antes se marcaba COMPLETADO con saldo 0 solo por guardar el despacho, y una
    // venta a crédito o contraentrega (reparto propio) quedaba "pagada" antes de
    // que el motorizado cobrara. Solo si este método había registrado un adelanto
    // antes (y ahora se quitó), se recalcula el saldo con los pagos que quedan.
    if (borrados.count > 0) {
      const saldo = Math.max(this.round2(total - yaPagado), 0);
      await this.prisma.comprobante.update({
        where: { id: comprobanteId },
        data: {
          adelanto: saldo > 0 ? yaPagado : (comprobante.adelanto ?? 0),
          saldo,
          estadoPago: (saldo <= 0
            ? 'COMPLETADO'
            : yaPagado > 0
              ? 'PAGO_PARCIAL'
              : 'PENDIENTE_PAGO') as any,
        },
      });
    }
  }

  private round2(value: number): number {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  private async validateComprobante(comprobanteId: number, empresaId: number) {
    const comprobante = await this.prisma.comprobante.findFirst({
      where: { id: comprobanteId, empresaId },
      include: { cliente: { select: { direccion: true, telefono: true } } },
    });
    if (!comprobante) throw new NotFoundException('Comprobante no encontrado.');
    return comprobante;
  }

  /**
   * Completa el teléfono del cliente con el celular del destinatario del
   * despacho, SOLO si el cliente todavía no tiene uno guardado. Sin esto, un
   * cliente recurrente nunca queda con celular registrado (el que se tipea
   * en "Celular destinatario" solo vivía en el despacho puntual) y el
   * siguiente despacho para el mismo cliente vuelve a pedirlo desde cero.
   */
  /**
   * Cliente registrado solo con WhatsApp ("WSP 9…" y sin documento) o sin DNI:
   * al completar el destinatario de la guía se corrige su ficha (DNI + nombre
   * + celular) para que la siguiente venta y su boleta ya salgan bien. Nunca
   * pisa un DNI/RUC válido ya registrado.
   */
  private async completarFichaCliente(
    clienteId: number | null | undefined,
    empresaId: number,
    dni?: string,
    nombre?: string,
    celular?: string,
  ) {
    if (!clienteId) return;
    // DNI, o carné de extranjería / pasaporte (Shalom acepta ambos). Un RUC no
    // es de quien recibe un paquete: no se toca la ficha.
    const dniLimpio = documentoParaGuia(dni);
    const nombreLimpio = String(nombre ?? '').trim();
    const esDni = /^\d{8}$/.test(dniLimpio);
    if (!dniLimpio || /^\d{11}$/.test(dniLimpio) || !nombreLimpio) return;
    const cliente = await this.prisma.cliente.findFirst({
      where: { id: clienteId, empresaId },
      select: { id: true, nroDoc: true, nombre: true, telefono: true },
    });
    if (!cliente) return;
    const docActual = String(cliente.nroDoc ?? '').trim();
    const tieneDocValido =
      /^\d{8}$/.test(docActual) || /^\d{11}$/.test(docActual);
    if (tieneDocValido && docActual !== dniLimpio) return;
    // Catálogo 06 SUNAT: 1 = DNI, 4 = carné de extranjería, 7 = pasaporte.
    const tipoDni = await this.prisma.tipoDocumento.findFirst({
      where: esDni
        ? {
            OR: [
              { codigo: '1' },
              { descripcion: { contains: 'DNI', mode: 'insensitive' } },
            ],
          }
        : { codigo: /^\d+$/.test(dniLimpio) ? '4' : '7' },
      select: { id: true },
    });
    const celularLimpio = String(celular ?? '').replace(/\D/g, '');
    await this.prisma.cliente
      .update({
        where: { id: cliente.id },
        data: {
          nroDoc: dniLimpio,
          nombre: nombreLimpio,
          ...(tipoDni ? { tipoDocumentoId: tipoDni.id } : {}),
          ...(/^9\d{8}$/.test(celularLimpio) && !cliente.telefono
            ? { telefono: celularLimpio }
            : {}),
        },
      })
      .catch((e) =>
        this.logger.warn(
          `No se pudo completar la ficha del cliente ${cliente.id}: ${e?.message}`,
        ),
      );
  }

  private async backfillTelefonoCliente(
    clienteId: number | null | undefined,
    telefonoActual: string | null | undefined,
    celularDest: string | null | undefined,
  ) {
    if (!clienteId || telefonoActual) return;
    const celular = String(celularDest ?? '').replace(/\D/g, '');
    if (celular.length !== 9 || !celular.startsWith('9')) return;
    await this.prisma.cliente
      .update({ where: { id: clienteId }, data: { telefono: celular } })
      .catch((e) =>
        this.logger.warn(
          `No se pudo completar el teléfono del cliente ${clienteId}: ${e?.message}`,
        ),
      );
  }

  private async syncPedidoTiendaByComprobante(
    comprobanteId: number,
    estado: EstadoDespacho,
  ) {
    const mapped = DESPACHO_TO_PEDIDO_ESTADO[estado];
    if (!mapped) return;
    await this.prisma.pedidoTienda.updateMany({
      where: { comprobanteId },
      data: mapped,
    });
  }

  // ─── Reparto propio / motorizado externo ──────────────────────────────────

  /**
   * Despachos con transportista PROPIOS del rango pedido. La fecha es la de
   * entrega programada (`fechaEstimada`); si no se programó, cuenta el día en
   * que se creó el despacho. Por defecto un solo día (hoy en Lima).
   */
  /**
   * A qué `transportista` corresponde cada modo del reporte.
   *
   * Shalom se guarda con tres variantes (`SHALOM`, `SHALOM_PRO`, `SHALOM_COD`)
   * según cómo se creó el envío, así que se filtra por coincidencia parcial —
   * el mismo criterio que usa `analisis-financiero`. `NO_APLICA` es una venta
   * que no se despacha: nunca entra al reporte.
   */
  private filtroCourier(courier?: string) {
    switch (courier) {
      case 'SHALOM':
        return { transportista: { contains: 'SHALOM' } };
      case 'OLVA':
        return { transportista: { contains: 'OLVA' } };
      case 'TODOS':
        return {
          AND: [
            { transportista: { not: null } },
            { transportista: { not: 'NO_APLICA' } },
          ],
        };
      default:
        return { transportista: 'PROPIOS' };
    }
  }

  /**
   * Los envíos por agencia (Shalom/Olva) no se validan ni se agrupan como el
   * reparto propio: no tienen distrito ni repartidor, su destino es la agencia
   * y lo que falta para despacharlos es el DNI del destinatario, no el tipo de
   * venta de la plantilla del motorizado.
   */
  private modoReporte(courier?: string): 'PROPIOS' | 'AGENCIA' {
    return !courier || courier === 'PROPIOS' ? 'PROPIOS' : 'AGENCIA';
  }

  private async despachosParaReporte(
    empresaId: number,
    q: ExportarRepartoQueryDto,
  ) {
    const hoyLima = new Date()
      .toLocaleDateString('en-CA', { timeZone: 'America/Lima' })
      .slice(0, 10);
    const esDia = (v?: string) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v);
    if (!esDia(q.fecha) || !esDia(q.fechaFin)) {
      throw new BadRequestException('La fecha debe tener el formato YYYY-MM-DD');
    }
    const fecha = q.fecha || hoyLima;
    const fechaFin = q.fechaFin && q.fechaFin > fecha ? q.fechaFin : fecha;
    // `fechaEstimada` es una fecha "solo día" (se guarda a mediodía UTC; las
    // filas antiguas quedaron a medianoche UTC): se compara por día calendario
    // UTC, que cubre ambos casos. `creadoEn` sí es un instante real → día Lima.
    const rangoDia = {
      gte: new Date(`${fecha}T00:00:00.000Z`),
      lte: new Date(`${fechaFin}T23:59:59.999Z`),
    };
    const rango = {
      gte: new Date(`${fecha}T00:00:00-05:00`),
      lte: new Date(`${fechaFin}T23:59:59.999-05:00`),
    };

    const items = await this.prisma.envioDespacho.findMany({
      where: {
        ...this.filtroCourier(q.courier),
        comprobante: {
          empresaId,
          // Una venta anulada no se reparte ni se cobra.
          estadoEnvioSunat: { not: 'ANULADO' as any },
          NOT: { estadoPago: 'ANULADO' as any },
          ...(q.sedeId ? { sedeId: Number(q.sedeId) } : {}),
        },
        ...(q.repartidorId ? { repartidorId: Number(q.repartidorId) } : {}),
        ...(q.estado
          ? { estado: q.estado as any }
          : { estado: { not: 'DEVUELTO' as any } }),
        OR: [
          { fechaEstimada: rangoDia },
          { fechaEstimada: null, creadoEn: rango },
        ],
      },
      include: {
        repartidor: { select: { id: true, nombre: true } },
        comprobante: {
          select: {
            id: true,
            tipoDoc: true,
            serie: true,
            correlativo: true,
            mtoImpVenta: true,
            saldo: true,
            estadoPago: true,
            tipoMoneda: true,
            tipoCambio: true,
            sede: { select: { id: true, nombre: true } },
            cliente: { select: { nombre: true, telefono: true, direccion: true } },
            detalles: {
              select: { cantidad: true, descripcion: true },
              orderBy: { id: 'asc' },
            },
          },
        },
      },
    });
    // Orden por fecha de entrega efectiva: la programada o, si no hay, el día
    // en que se creó el despacho (un orderBy de BD mandaba los nulos al final).
    const diaUtc = (d: Date | null | undefined) =>
      d ? new Date(d).toISOString().slice(0, 10) : '';
    const diaLima = (d: Date) =>
      new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
    items.sort((a, b) => {
      const fa = a.fechaEstimada ? diaUtc(a.fechaEstimada) : diaLima(a.creadoEn);
      const fb = b.fechaEstimada ? diaUtc(b.fechaEstimada) : diaLima(b.creadoEn);
      return fa.localeCompare(fb) || a.creadoEn.getTime() - b.creadoEn.getTime();
    });
    return { items, fecha, fechaFin };
  }

  /** Etiquetas exactas que acepta la plantilla del courier. */
  private static readonly TIPO_VENTA_COURIER: Record<string, string> = {
    CONTRAENTREGA: 'CONTRAENTREGA',
    SOLO_ENTREGA: 'SOLO-ENTREGA-NO-COBRAR',
    CAMBIO: 'CAMBIO',
    CONTRAENTREGA_CAMBIO: 'CONTRAENTREGA-CAMBIO',
    RECOJO: 'RECOJO TURNO TARDE',
  };
  private static readonly FORMA_PAGO_COURIER: Record<string, string> = {
    EFECTIVO: 'EFECTIVO',
    YAPE: 'YAPE',
    PLIN: 'PLIN',
    TRANSFERENCIA: 'TRANSFERENCIA',
    POS: 'POS',
    NO_COBRAR: 'NO COBRAR',
  };
  private static readonly ESTADO_LABEL: Record<string, string> = {
    PREPARANDO: 'Preparando',
    CONFIRMADO: 'Confirmado',
    EN_CAMINO: 'En camino',
    EN_AGENCIA: 'En agencia',
    EN_DESTINO: 'En destino',
    ENTREGADO: 'Entregado',
    DEVUELTO: 'Devuelto',
  };

  /** Etiqueta legible del courier, para agrupar y comparar en el resumen. */
  private static courierLabel(transportista?: string | null, agenciaTransporte?: string | null) {
    const otra = nombreDeOtraAgencia(transportista, agenciaTransporte);
    if (otra) return otra;
    const t = String(transportista || '').toUpperCase();
    if (t === 'PROPIOS') return 'Reparto propio';
    if (t.includes('SHALOM')) return 'Shalom';
    if (t.includes('OLVA')) return 'Olva';
    return t ? t.replace(/_/g, ' ') : '(sin courier)';
  }

  /**
   * Fila de la plantilla del courier + los datos internos, para export y resumen.
   *
   * Cada fila se interpreta según SU propio transportista, no según el modo del
   * reporte: en `TODOS` conviven motorizado y agencia en el mismo listado, y
   * decidirlo por el reporte hacía que los envíos de reparto propio reclamaran
   * "agencia destino" y que su destino saliera como la dirección del cliente en
   * vez del distrito.
   */
  private filaReparto(e: any) {
    const modo: 'PROPIOS' | 'AGENCIA' =
      String(e.transportista || '').toUpperCase() === 'PROPIOS'
        ? 'PROPIOS'
        : 'AGENCIA';
    const c = e.comprobante;
    // Qué significa "se cobra en destino" según el modo. El reparto propio lo
    // declara en `tipoVentaReparto` (campo de su plantilla); un envío por
    // agencia no tiene ese campo, así que se cobra cuando es un Shalom COD o
    // cuando se dejó un monto a cobrar — sin esto, todo COD salía en S/0.
    const cobra =
      modo === 'AGENCIA'
        ? Number(e.montoCOD ?? 0) > 0 ||
          String(e.transportista || '')
            .toUpperCase()
            .includes('COD')
        : e.tipoVentaReparto === 'CONTRAENTREGA' ||
          e.tipoVentaReparto === 'CONTRAENTREGA_CAMBIO';
    // Monto a cobrar: el indicado en el despacho; si no se puso y la venta es
    // contraentrega, lo que falta por pagar del comprobante.
    // Monto a cobrar: el indicado en el despacho o, si no se puso, lo que falta
    // por pagar del comprobante. Una venta ya pagada (saldo 0) marcada como
    // contraentrega sin monto queda en 0 y se avisa: nunca se manda a cobrar el
    // total de nuevo.
    // Venta en dólares: el motorizado cobra en soles, así que el saldo y el
    // total se convierten al TC del comprobante (montoCOD ya se ingresa en S/).
    const factorPen =
      c?.tipoMoneda === 'USD' && Number(c?.tipoCambio) > 0
        ? Number(c.tipoCambio)
        : 1;
    const saldoPen = Math.max(Number(c?.saldo ?? 0), 0) * factorPen;
    const totalPen = Number(c?.mtoImpVenta ?? 0) * factorPen;
    const montoCobrar = cobra
      ? this.round2(
          Number(e.montoCOD ?? 0) > 0 ? Number(e.montoCOD) : saldoPen,
        )
      : 0;
    const telefono = String(e.celularDest || c?.cliente?.telefono || '')
      .replace(/\D/g, '')
      .slice(-9);
    const direccion = String(
      e.agenciaDestino || e.direccionDestino || c?.cliente?.direccion || '',
    ).trim();
    const detalle =
      String(e.contenidoPaquete || '').trim() ||
      (c?.detalles || [])
        .map(
          (d: any) =>
            `${Number(d.cantidad) % 1 === 0 ? Number(d.cantidad) : Number(d.cantidad).toFixed(2)} x ${String(d.descripcion || '').trim()}`,
        )
        .join(', ');
    // fechaEstimada es "solo día" → se lee por calendario UTC; creadoEn es un
    // instante real → día de Lima.
    const fechaTxt = e.fechaEstimada
      ? new Date(e.fechaEstimada).toLocaleDateString('es-PE', {
          timeZone: 'UTC',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        })
      : e.creadoEn
        ? new Date(e.creadoEn).toLocaleDateString('es-PE', {
            timeZone: 'America/Lima',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
          })
        : '';
    // "WSP 9…" (alta solo con WhatsApp) y "CLIENTES VARIOS" (genérico del POS)
    // no son nombres para el motorizado: se exporta vacío y se marca faltante.
    const esGenerico = (v: string) =>
      /^WSP\s/i.test(v) || /^CLIENTES?\s+VARIOS$/i.test(v);
    const nombreCliente = String(c?.cliente?.nombre || '').trim();
    const nombreManual = String(e.nombreDestinatario || '').trim();
    // Aunque venga guardado a mano (p. ej. precargado antes de este fix), un
    // genérico sigue sin ser nombre.
    const nombre = esGenerico(nombreManual)
      ? ''
      : nombreManual || (esGenerico(nombreCliente) ? '' : nombreCliente);
    const distrito = String(e.distrito || '').trim();
    const agencia = String(e.agenciaDestino || '').trim();
    // Con letras: un pasaporte las tiene (el carné y el DNI son solo números).
    const dni = String(e.dniDestinatario || '')
      .replace(/[^0-9A-Za-z]/g, '')
      .toUpperCase();
    const faltan: string[] = [];
    if (modo === 'AGENCIA') {
      // Lo que exige `crearGuiaDesdeDespacho` para registrar la guía: sin esto
      // el envío no se puede emitir. El tipo de venta, el distrito y la forma
      // de pago son de la plantilla del motorizado y aquí no aplican — pedirlos
      // marcaría como incompleto a todo envío por agencia.
      if (!nombre) faltan.push('nombre');
      if (!documentoParaGuia(dni)) faltan.push('DNI');
      if (!/^9\d{8}$/.test(telefono)) faltan.push('teléfono');
      if (!agencia) faltan.push('agencia destino');
    } else {
      if (!e.tipoVentaReparto) faltan.push('tipo de venta');
      if (!nombre) faltan.push('nombre');
      if (!/^9\d{8}$/.test(telefono)) faltan.push('teléfono');
      if (!distrito) faltan.push('distrito');
      if (!direccion) faltan.push('dirección');
      if (!detalle) faltan.push('detalle');
    }
    // Un pedido ya entregado no vuelve al motorizado: si además ya se cobró
    // (saldo 0), no es un dato faltante sino un cobro cerrado.
    if (cobra && montoCobrar <= 0 && e.estado !== 'ENTREGADO')
      faltan.push('monto a cobrar');
    // La forma de pago es una columna de la plantilla del motorizado; en un
    // Shalom COD el cobro lo hace la agencia y no se elige aquí.
    if (
      modo === 'PROPIOS' &&
      cobra &&
      (!e.formaPagoCobro || e.formaPagoCobro === 'NO_COBRAR')
    )
      faltan.push('forma de pago');
    // Destino del envío: el distrito es el eje del motorizado, la agencia el de
    // Shalom/Olva. Un solo campo para que "a dónde mando más" funcione igual en
    // los dos modos y se puedan comparar couriers en el modo TODOS.
    const destino =
      (modo === 'AGENCIA' ? agencia || direccion : distrito) || '(sin destino)';
    // El courier confirma la entrega por su propio rastreo (lo sincroniza el
    // scheduler); `estado` puede ir atrás si nadie abrió el panel.
    const entregado =
      e.estado === 'ENTREGADO' ||
      e.shalomEntregado === true ||
      e.olvaEntregado === true;
    // En agencia el flete real es el que cotizó Shalom al crear la guía;
    // `costoEnvio` queda en 0 cuando nadie lo tipeó a mano. En reparto propio se
    // respeta tal cual para no mover los números que ya ve el motorizado.
    const costoEnvio = this.round2(
      modo === 'AGENCIA'
        ? Number(e.costoEnvio ?? 0) || Number(e.shalomFleteCotizado ?? 0)
        : Number(e.costoEnvio ?? 0),
    );
    // Día calendario efectivo, con el mismo criterio que `fechaTxt`: la fecha
    // programada se lee en UTC y la de creación en hora de Lima. Base del eje
    // mes a mes.
    const diaIso = e.fechaEstimada
      ? new Date(e.fechaEstimada).toISOString().slice(0, 10)
      : e.creadoEn
        ? new Date(e.creadoEn).toLocaleDateString('en-CA', {
            timeZone: 'America/Lima',
          })
        : '';
    // Contraentrega con "No cobrar" es contradictorio: se deja vacío (y CARGA lo
    // marca) en vez de mandar "NO COBRAR" junto a un monto.
    const formaPago = cobra
      ? e.formaPagoCobro && e.formaPagoCobro !== 'NO_COBRAR'
        ? EnvioDespachoService.FORMA_PAGO_COURIER[e.formaPagoCobro] || ''
        : ''
      : 'NO COBRAR';
    const documento = c ? `${c.serie}-${c.correlativo}` : '';
    return {
      courier: {
        CARGA: faltan.length ? `FALTAN DATOS: ${faltan.join(', ')}` : 'OK',
        'TIPO DE VENTA (SELECCIONE SOLO DEL LISTADO)':
          EnvioDespachoService.TIPO_VENTA_COURIER[e.tipoVentaReparto] || '',
        'NOMBRE DEL DESTINATARIO': nombre,
        'TELEFONO DESTINATARIO 9 DIGITOS': telefono,
        'DISTRITO (SELECCIONE SOLO DEL LISTADO)': distrito,
        'DIRECCION DE ENTREGA': direccion,
        'COORDENADAS DE LA DIRECCIÓN': String(e.coordenadas || '').trim(),
        'FECHA DE ENTREGA (DIA/MES/AÑO)': fechaTxt,
        'DETALLE DEL PRODUCTO': detalle,
        'MONTO A COBRAR (decimales se separan con punto . )': montoCobrar,
        'FORMA DE PAGO': formaPago,
        OBSERVACION: String(e.observaciones || '').trim(),
        '¿Revisar producto? (SI/NO).': e.revisarProducto ? 'SI' : 'NO',
      },
      interno: {
        DOCUMENTO: documento,
        'SEDE ORIGEN': c?.sede?.nombre || '',
        REPARTIDOR: conPersona(e.repartidor?.nombre, e.repartidorPersona) || '',
        ESTADO: EnvioDespachoService.ESTADO_LABEL[e.estado] || e.estado,
        TURNO: e.turnoEnvio || '',
        'N° PAQUETES': e.nroPaquetes ?? 1,
        'TOTAL VENTA': this.round2(totalPen),
        'MONTO A COBRAR': montoCobrar,
        'COSTO ENVÍO': this.round2(Number(e.costoEnvio ?? 0)),
        'FLETE LO PAGA': e.pagarFlete || '',
        'CÓDIGO GUÍA': e.codigoGuia || '',
      },
      envio: {
        DOCUMENTO: documento,
        FECHA: fechaTxt,
        COURIER: EnvioDespachoService.courierLabel(e.transportista, e.agenciaTransporte),
        DESTINATARIO: nombre,
        DNI: dni,
        TELEFONO: telefono,
        DESTINO: destino,
        'N° GUÍA / ORDEN': String(e.nroOrden || e.codigoGuia || '').trim(),
        CLAVE: String(e.claveEnvio || '').trim(),
        'N° PAQUETES': e.nroPaquetes ?? 1,
        CONTENIDO: detalle,
        ESTADO: EnvioDespachoService.ESTADO_LABEL[e.estado] || e.estado,
        'RASTREO COURIER': String(e.shalomEstado || e.olvaEstado || '').trim(),
        ENTREGADO: entregado ? 'SI' : 'NO',
        'TOTAL VENTA': this.round2(totalPen),
        'MONTO A COBRAR': montoCobrar,
        'COSTO ENVÍO': costoEnvio,
        'SEDE ORIGEN': c?.sede?.nombre || '',
        CARGA: faltan.length ? `FALTAN DATOS: ${faltan.join(', ')}` : 'OK',
      },
      meta: {
        completo: faltan.length === 0,
        cobra,
        montoCobrar,
        distrito: distrito || '(sin distrito)',
        destino,
        courier: EnvioDespachoService.courierLabel(e.transportista, e.agenciaTransporte),
        mes: diaIso.slice(0, 7) || '(sin fecha)',
        entregado,
        tipoVenta: e.tipoVentaReparto || '(sin tipo)',
        formaPago: cobra ? e.formaPagoCobro || '(sin forma)' : 'NO_COBRAR',
        estado: e.estado,
        repartidor: conPersona(e.repartidor?.nombre, e.repartidorPersona) || '(sin repartidor)',
        sede: c?.sede?.nombre || '(sin sede)',
        totalVenta: this.round2(totalPen),
        costoEnvio,
        // Lo que el negocio PAGA al courier por este despacho. Distinto de
        // `costoEnvio`, que es lo que se le cobra al cliente: con reparto propio
        // se puede cobrar S/15 al comprador y pagarle S/8 al motorizado.
        costoCourier: this.round2(Number(e.costoCourier ?? 0)),
      },
    };
  }

  /** Agrupa contando pedidos y sumando monto a cobrar; base de las estadísticas. */
  private agrupar(
    filas: ReturnType<EnvioDespachoService['filaReparto']>[],
    key:
      | 'distrito'
      | 'destino'
      | 'courier'
      | 'mes'
      | 'tipoVenta'
      | 'formaPago'
      | 'estado'
      | 'repartidor'
      | 'sede',
  ) {
    const map = new Map<
      string,
      { pedidos: number; montoCobrar: number; totalVenta: number; costoCourier: number }
    >();
    for (const f of filas) {
      const k = f.meta[key];
      const acc =
        map.get(k) ?? { pedidos: 0, montoCobrar: 0, totalVenta: 0, costoCourier: 0 };
      acc.pedidos += 1;
      acc.montoCobrar = this.round2(acc.montoCobrar + f.meta.montoCobrar);
      acc.totalVenta = this.round2(acc.totalVenta + f.meta.totalVenta);
      acc.costoCourier = this.round2(acc.costoCourier + f.meta.costoCourier);
      map.set(k, acc);
    }
    return [...map.entries()]
      .map(([nombre, v]) => ({ nombre, ...v }))
      .sort((a, b) => b.pedidos - a.pedidos || a.nombre.localeCompare(b.nombre));
  }

  async resumenReparto(empresaId: number, q: ExportarRepartoQueryDto) {
    const { items, fecha, fechaFin } = await this.despachosParaReporte(
      empresaId,
      q,
    );
    const filas = items.map((e) => this.filaReparto(e));
    const totales = filas.reduce(
      (acc, f) => ({
        pedidos: acc.pedidos + 1,
        completos: acc.completos + (f.meta.completo ? 1 : 0),
        contraentrega: acc.contraentrega + (f.meta.cobra ? 1 : 0),
        montoCobrar: this.round2(acc.montoCobrar + f.meta.montoCobrar),
        totalVenta: this.round2(acc.totalVenta + f.meta.totalVenta),
        costoEnvio: this.round2(acc.costoEnvio + f.meta.costoEnvio),
        costoCourier: this.round2(acc.costoCourier + f.meta.costoCourier),
        entregados: acc.entregados + (f.meta.entregado ? 1 : 0),
      }),
      { pedidos: 0, completos: 0, contraentrega: 0, montoCobrar: 0, totalVenta: 0, costoEnvio: 0, costoCourier: 0, entregados: 0 },
    );
    return {
      fecha,
      fechaFin,
      totales,
      courier: q.courier || 'PROPIOS',
      porDistrito: this.agrupar(filas, 'distrito'),
      porDestino: this.agrupar(filas, 'destino'),
      porCourier: this.agrupar(filas, 'courier'),
      porMes: this.agrupar(filas, 'mes').sort((a, b) =>
        a.nombre.localeCompare(b.nombre),
      ),
      porTipoVenta: this.agrupar(filas, 'tipoVenta'),
      porFormaPago: this.agrupar(filas, 'formaPago'),
      porEstado: this.agrupar(filas, 'estado'),
      porRepartidor: this.agrupar(filas, 'repartidor'),
      porSede: this.agrupar(filas, 'sede'),
      incompletos: filas
        .filter((f) => !f.meta.completo)
        .map((f) => ({ documento: f.interno.DOCUMENTO, falta: f.envio.CARGA })),
      otrasFechas: await this.pendientesOtrasFechas(empresaId, q, fecha, fechaFin),
    };
  }

  /**
   * Pedidos de reparto propio aún por entregar cuya fecha de entrega cae FUERA
   * del rango consultado (p. ej. vendidos hoy para entregar pasado mañana): el
   * panel los avisa para que no parezca que "faltan" en el Excel del día.
   */
  private async pendientesOtrasFechas(
    empresaId: number,
    q: ExportarRepartoQueryDto,
    fecha: string,
    fechaFin: string,
  ) {
    const items = await this.prisma.envioDespacho.findMany({
      where: {
        ...this.filtroCourier(q.courier),
        estado: { notIn: ['ENTREGADO', 'DEVUELTO'] as any },
        comprobante: {
          empresaId,
          estadoEnvioSunat: { not: 'ANULADO' as any },
          NOT: { estadoPago: 'ANULADO' as any },
          ...(q.sedeId ? { sedeId: Number(q.sedeId) } : {}),
        },
        ...(q.repartidorId ? { repartidorId: Number(q.repartidorId) } : {}),
      },
      select: { fechaEstimada: true, creadoEn: true, montoCOD: true },
    });
    const porFecha = new Map<string, { fecha: string; pedidos: number }>();
    for (const e of items) {
      const dia = e.fechaEstimada
        ? new Date(e.fechaEstimada).toISOString().slice(0, 10)
        : new Date(e.creadoEn).toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
      if (dia >= fecha && dia <= fechaFin) continue;
      const cur = porFecha.get(dia) ?? { fecha: dia, pedidos: 0 };
      cur.pedidos += 1;
      porFecha.set(dia, cur);
    }
    return [...porFecha.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
  }

  async exportarReparto(empresaId: number, q: ExportarRepartoQueryDto, user?: any) {
    const modo = this.modoReporte(q.courier);
    const { items, fecha, fechaFin } = await this.despachosParaReporte(
      empresaId,
      q,
    );
    const filas = items.map((e) => this.filaReparto(e));
    // "Datos de Shalom protegidos": la columna CLAVE sale vacía.
    if (tieneDatosCourierProtegidos(user)) {
      for (const f of filas) f.envio.CLAVE = '';
    }
    const resumen = await this.resumenReparto(empresaId, q);

    const wb = XLSX.utils.book_new();
    if (modo === 'AGENCIA') {
      // Envíos por agencia: una sola hoja de datos, pensada para leer y cruzar.
      // A propósito NO se emite la plantilla de carga masiva del courier: la
      // guía se genera desde el sistema (`crearGuiaDesdeDespacho`), y producir
      // aquí un Excel para subirlo a mano reconstruiría el paso manual que ese
      // flujo ya reemplaza.
      const wsEnvios = XLSX.utils.json_to_sheet(filas.map((f) => f.envio));
      wsEnvios['!cols'] = [
        16, 12, 14, 30, 11, 12, 34, 18, 10, 12, 40, 14, 16, 11, 14, 16, 14, 20,
        34,
      ].map((wch) => ({ wch }));
      XLSX.utils.book_append_sheet(wb, wsEnvios, 'ENVIOS');
    } else {
      // Hoja 1: EXACTAMENTE las 13 columnas de la plantilla del courier, sin extras,
      // para que se cargue tal cual en su sistema.
      const wsPedidos = XLSX.utils.json_to_sheet(filas.map((f) => f.courier));
      wsPedidos['!cols'] = [14, 34, 30, 18, 24, 40, 24, 18, 40, 18, 16, 30, 14].map((wch) => ({ wch }));
      XLSX.utils.book_append_sheet(wb, wsPedidos, 'PEDIDOS');
      // Hoja 2: qué documento/sede/repartidor es cada fila (mismo orden que PEDIDOS).
      const wsInterno = XLSX.utils.json_to_sheet(
        filas.map((f, i) => ({ FILA: i + 1, ...f.interno, DESTINATARIO: f.courier['NOMBRE DEL DESTINATARIO'], DISTRITO: f.courier['DISTRITO (SELECCIONE SOLO DEL LISTADO)'] })),
      );
      XLSX.utils.book_append_sheet(wb, wsInterno, 'DETALLE INTERNO');
    }
    // Hoja de resumen para estadísticas.
    const t = resumen.totales;
    const bloque = (titulo: string, grupos: { nombre: string; pedidos: number; montoCobrar: number; totalVenta: number }[]) => [
      [titulo, 'PEDIDOS', 'MONTO A COBRAR', 'TOTAL VENTA'],
      ...grupos.map((g) => [g.nombre, g.pedidos, g.montoCobrar, g.totalVenta]),
      [],
    ];
    const titulo =
      modo === 'AGENCIA'
        ? `RESUMEN ENVÍOS · ${q.courier === 'TODOS' ? 'TODOS LOS COURIERS' : q.courier}`
        : 'RESUMEN REPARTO PROPIO';
    const aoa: any[][] = [
      [titulo, fecha === fechaFin ? fecha : `${fecha} a ${fechaFin}`],
      [],
      ['Pedidos', t.pedidos],
      ['Con datos completos', t.completos],
      ['Contraentrega (pedidos)', t.contraentrega],
      ['Monto a cobrar (S/)', t.montoCobrar],
      ['Total venta (S/)', t.totalVenta],
      ['Costo de envío (S/)', t.costoEnvio],
      ['Entregados', t.entregados],
      [],
      // Mes a mes y destino van primero: son las dos preguntas del empresario
      // ("a dónde mando más por mes").
      ...bloque('POR MES', resumen.porMes),
      ...bloque(
        modo === 'PROPIOS'
          ? 'POR DISTRITO'
          : q.courier === 'TODOS'
            ? 'POR DESTINO'
            : 'POR AGENCIA DESTINO',
        resumen.porDestino,
      ),
      ...bloque('POR COURIER', resumen.porCourier),
      ...(modo === 'AGENCIA'
        ? []
        : [
            ...bloque('POR TIPO DE VENTA', resumen.porTipoVenta),
            ...bloque('POR FORMA DE PAGO', resumen.porFormaPago),
            ...bloque('POR REPARTIDOR', resumen.porRepartidor),
          ]),
      ...bloque('POR ESTADO', resumen.porEstado),
      ...bloque('POR SEDE', resumen.porSede),
    ];
    const wsResumen = XLSX.utils.aoa_to_sheet(aoa);
    wsResumen['!cols'] = [{ wch: 32 }, { wch: 14 }, { wch: 18 }, { wch: 14 }];
    XLSX.utils.book_append_sheet(wb, wsResumen, 'RESUMEN');

    const buffer: Buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' });
    const prefijo =
      modo === 'AGENCIA'
        ? `envios_${String(q.courier || '').toLowerCase()}`
        : 'reparto';
    const nombreArchivo = `${prefijo}_${fecha}${fechaFin !== fecha ? `_a_${fechaFin}` : ''}.xlsx`;
    return { buffer, nombreArchivo };
  }

  private withLegacyRepartidor<T>(envio: T): T {
    if (!envio) return envio;
    const data = envio as any;
    return {
      ...data,
      repartidor: data.repartidor?.nombre ?? null,
      repartidorData: data.repartidor ?? null,
    };
  }
  // ─── Operaciones logísticas: picking, packing y plantillas de courier ────

  private static readonly COURIER_OPERACION: Record<string, string> = {
    SHALOM_PRO: 'Shalom',
    SHALOM_COD: 'Shalom COD',
    OLVA: 'Olva',
    PROPIOS: 'Reparto propio',
  };

  /**
   * Los envíos elegidos en el Panel de Ventas, con lo que piden el picking, el
   * packing y cada plantilla. Respeta el orden en que llegaron (el del panel).
   */
  private async enviosParaOperaciones(empresaId: number, comprobanteIds: number[]) {
    const ids = [...new Set((comprobanteIds ?? []).map(Number))]
      .filter((n) => Number.isInteger(n) && n > 0)
      .slice(0, 500);
    if (!ids.length) throw new BadRequestException('Elige al menos un envío.');
    const envios = await this.prisma.envioDespacho.findMany({
      where: { comprobanteId: { in: ids }, comprobante: { empresaId } },
      include: {
        repartidor: { select: { id: true, nombre: true } },
        comprobante: {
          select: {
            id: true,
            tipoDoc: true,
            serie: true,
            correlativo: true,
            fechaEmision: true,
            mtoImpVenta: true,
            saldo: true,
            estadoPago: true,
            tipoMoneda: true,
            tipoCambio: true,
            sede: { select: { id: true, nombre: true } },
            cliente: { select: { nombre: true, nroDoc: true, telefono: true, direccion: true } },
            detalles: {
              select: { cantidad: true, descripcion: true, unidad: true, productoId: true },
              orderBy: { id: 'asc' },
            },
          },
        },
      },
    });
    const productoIds = [
      ...new Set(
        envios.flatMap((e) => e.comprobante.detalles.map((d) => d.productoId).filter((v): v is number => !!v)),
      ),
    ];
    const productos = productoIds.length
      ? await this.prisma.producto.findMany({
          where: { id: { in: productoIds }, empresaId },
          select: { id: true, codigo: true, imagenUrl: true },
        })
      : [];
    const porId = new Map(productos.map((p) => [p.id, p]));
    const orden = new Map(ids.map((id, i) => [id, i]));
    envios.sort((a, b) => (orden.get(a.comprobanteId) ?? 0) - (orden.get(b.comprobanteId) ?? 0));

    return envios.map((e) => {
      const fila = this.filaReparto(e);
      const c = e.comprobante;
      const carga = String(fila.courier.CARGA || '');
      const transportista = String(e.transportista || '').toUpperCase();
      const op: OperacionEnvio = {
        comprobanteId: c.id,
        referencia: `${c.serie}-${String(c.correlativo).padStart(8, '0')}`,
        fechaEmision: c.fechaEmision ? new Date(c.fechaEmision).toISOString() : '',
        fechaEnvio: String(fila.courier['FECHA DE ENTREGA (DIA/MES/AÑO)'] || ''),
        estado: EnvioDespachoService.ESTADO_LABEL[e.estado] || String(e.estado),
        courier: transportista,
        courierLabel:
          nombreDeOtraAgencia(e.transportista, e.agenciaTransporte) ??
          (EnvioDespachoService.COURIER_OPERACION[transportista] || String(e.transportista || 'Sin courier')),
        tipoEnvio: String(e.tipoEnvio || ''),
        nombre: String(fila.courier['NOMBRE DEL DESTINATARIO'] || ''),
        dni: String(e.dniDestinatario || c.cliente?.nroDoc || '').replace(/\D/g, ''),
        telefono: String(fila.courier['TELEFONO DESTINATARIO 9 DIGITOS'] || ''),
        agencia: String(e.agenciaDestino || '').trim(),
        agenciaShalomId: String(e.shalomAgenciaDestinoId || '').trim(),
        distrito: String(e.distrito || '').trim(),
        direccion: String(e.direccionDestino || c.cliente?.direccion || '').trim(),
        coordenadas: String(e.coordenadas || '').trim(),
        montoCobrar: Number(fila.interno['MONTO A COBRAR'] ?? 0),
        totalVenta: Number(fila.interno['TOTAL VENTA'] ?? 0),
        formaPago: e.formaPagoCobro && e.formaPagoCobro !== 'NO_COBRAR' ? String(e.formaPagoCobro) : '',
        tipoVenta: String(e.tipoVentaReparto || ''),
        empaquetador: String(e.empaquetador || '').trim(),
        repartidor: String(conPersona(e.repartidor?.nombre, e.repartidorPersona) || ''),
        observaciones: String(e.observaciones || '').trim(),
        turno: String(e.turnoEnvio || ''),
        nroPaquetes: Number(e.nroPaquetes ?? 1) || 1,
        tamano: tamanoShalomDelEnvio(e),
        contenido: [e.tipoMercaderia, e.contenidoPaquete].filter(Boolean).join(' '),
        revisarProducto: !!e.revisarProducto,
        sede: String(c.sede?.nombre || ''),
        faltan: carga.startsWith('FALTAN DATOS:')
          ? carga.replace('FALTAN DATOS:', '').split(',').map((v) => v.trim()).filter(Boolean)
          : [],
        items: c.detalles.map((d) => {
          const p = d.productoId ? porId.get(d.productoId) : undefined;
          return {
            codigo: String(p?.codigo || ''),
            descripcion: String(d.descripcion || '').trim(),
            cantidad: Number(d.cantidad || 0),
            unidad: String(d.unidad || ''),
            imagenUrl: p?.imagenUrl || null,
          };
        }),
      };
      return { op, dinsides: fila.courier };
    });
  }

  async operacionesDetalle(empresaId: number, comprobanteIds: number[]) {
    const [envios, empresa] = await Promise.all([
      this.enviosParaOperaciones(empresaId, comprobanteIds),
      this.prisma.empresa.findUnique({
        where: { id: empresaId },
        select: { razonSocial: true, nombreComercial: true, logo: true },
      }),
    ]);
    return {
      empresa: {
        nombre: empresa?.nombreComercial || empresa?.razonSocial || '',
        logo: empresa?.logo || null,
      },
      envios: envios.map((e) => e.op),
    };
  }

  /**
   * Antes de bajar el Excel de Shalom Pro: qué filas saldrían sin los datos que
   * Shalom exige (ORIGEN, MERCADERIA, DESTINO) y que harían que rechace el
   * archivo entero. Se avisa en la pantalla en vez de enterarse en el portal.
   */
  async revisarExcelShalom(empresaId: number, comprobanteIds: number[]) {
    const ops = (await this.enviosParaOperaciones(empresaId, comprobanteIds))
      .map((e) => e.op)
      .filter((o) => o.courier.includes('SHALOM'));
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { shalomAgenciaOrigenNombre: true, shalomAgenciaOrigenId: true, shalomTamanoDefault: true },
    });
    const origen = {
      nombre: empresa?.shalomAgenciaOrigenNombre || '',
      id: empresa?.shalomAgenciaOrigenId,
      tamanoDefault: empresa?.shalomTamanoDefault,
    };
    const filas = ops.map((o) => ({ ref: o.referencia, fila: filaShalom(o, origen) }));
    return {
      envios: ops.length,
      sinOrigen: ops.length > 0 && !String(filas[0]?.fila.ORIGEN ?? '').trim(),
      sinMercaderia: filas.filter((f) => !String(f.fila.MERCADERIA ?? '').trim()).map((f) => f.ref),
      sinDestino: filas.filter((f) => !String(f.fila.DESTINO ?? '').trim()).map((f) => f.ref),
    };
  }

  /**
   * Excel de los envíos elegidos: la plantilla de carga masiva de cada courier
   * (Shalom, Dinsides, Eva) con sus columnas exactas, o el general para llevar
   * el registro fuera del sistema.
   */
  async exportarOperaciones(empresaId: number, comprobanteIds: number[], formato: FormatoOperacion) {
    const todos = await this.enviosParaOperaciones(empresaId, comprobanteIds);
    const esAgencia = (c: string) => c.includes('SHALOM') || c.includes('OLVA');
    // Cada plantilla lleva solo los envíos de ese courier: un Shalom en la
    // plantilla del motorizado (o al revés) se cargaría en el portal equivocado.
    const elegidos =
      formato === 'SHALOM'
        ? todos.filter((e) => e.op.courier.includes('SHALOM'))
        : formato === 'GENERAL'
          ? todos
          : todos.filter((e) => !esAgencia(e.op.courier));
    if (!elegidos.length) {
      throw new BadRequestException(
        formato === 'SHALOM'
          ? 'No hay envíos por Shalom entre los elegidos.'
          : 'No hay envíos de reparto (sin Shalom/Olva) entre los elegidos.',
      );
    }
    const ops = elegidos.map((e) => e.op);
    const wb = XLSX.utils.book_new();
    const hoja = (filas: Record<string, unknown>[], nombre: string, anchos: number[]) => {
      const ws = XLSX.utils.json_to_sheet(filas);
      ws['!cols'] = anchos.map((wch) => ({ wch }));
      if (ws['!ref']) ws['!autofilter'] = { ref: ws['!ref'] };
      XLSX.utils.book_append_sheet(wb, ws, nombre);
    };

    if (formato === 'DINSIDES') {
      hoja(elegidos.map((e) => e.dinsides), 'PEDIDOS', [14, 34, 30, 18, 24, 40, 24, 18, 40, 18, 16, 30, 14]);
    } else if (formato === 'EVA') {
      hoja(ops.map(filaEva), 'FORMULARIO', [14, 32, 18, 24, 36, 28, 26, 26, 14, 32, 40, 12, 10, 14]);
    } else if (formato === 'SHALOM') {
      const empresa = await this.prisma.empresa.findUnique({
        where: { id: empresaId },
        select: { shalomAgenciaOrigenNombre: true, shalomAgenciaOrigenId: true, shalomTamanoDefault: true },
      });
      // "Hoja1" y los anchos son los de la plantilla Formato-Pro-Masivo de Shalom Pro.
      const origen = {
        nombre: empresa?.shalomAgenciaOrigenNombre || '',
        id: empresa?.shalomAgenciaOrigenId,
        tamanoDefault: empresa?.shalomTamanoDefault,
      };
      hoja(ops.map((o) => filaShalom(o, origen)), 'Hoja1', [20, 25, 20, 25, 20, 30, 34, 15, 10, 10, 10, 10, 11]);
    } else {
      hoja(ops.map(filaGeneral), 'ENVÍOS', [16, 12, 12, 14, 30, 10, 12, 24, 34, 44, 9, 10, 11, 11, 13, 16, 16, 9, 16, 30, 26]);
      hoja(
        consolidarProductos(ops).map((p) => ({
          CÓDIGO: p.codigo,
          PRODUCTO: p.descripcion,
          'TOTAL A SACAR': p.total,
          PEDIDOS: p.pedidos.join(', '),
        })),
        'PICKING',
        [12, 44, 14, 60],
      );
      const porCourier = new Map<string, { envios: number; cobrar: number }>();
      for (const o of ops) {
        const g = porCourier.get(o.courierLabel) ?? { envios: 0, cobrar: 0 };
        g.envios += 1;
        g.cobrar += o.montoCobrar;
        porCourier.set(o.courierLabel, g);
      }
      const ws = XLSX.utils.aoa_to_sheet([
        ['RESUMEN DE ENVÍOS'],
        [],
        ['Envíos', ops.length],
        ['Unidades', ops.reduce((s, o) => s + o.items.reduce((t, i) => t + i.cantidad, 0), 0)],
        ['Por cobrar (S/)', this.round2(ops.reduce((s, o) => s + o.montoCobrar, 0))],
        ['Con datos incompletos', ops.filter((o) => o.faltan.length).length],
        [],
        ['COURIER', 'ENVÍOS', 'POR COBRAR (S/)'],
        ...[...porCourier.entries()].map(([k, v]) => [k, v.envios, this.round2(v.cobrar)]),
      ]);
      ws['!cols'] = [{ wch: 24 }, { wch: 12 }, { wch: 16 }];
      XLSX.utils.book_append_sheet(wb, ws, 'RESUMEN');
    }

    // Lo que el portal del courier va a rechazar, para corregirlo antes de subir.
    const incompletos = ops.filter((o) => o.faltan.length);
    if (formato !== 'GENERAL' && formato !== 'DINSIDES' && incompletos.length) {
      hoja(
        incompletos.map((o) => ({ PEDIDO: o.referencia, DESTINATARIO: o.nombre, FALTA: o.faltan.join(', ') })),
        'POR REVISAR',
        [16, 32, 40],
      );
    }

    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
    const nombre = { DINSIDES: 'Dinsides', EVA: 'EvaCourier', SHALOM: 'Shalom', GENERAL: 'Envios' }[formato];
    const bookType = 'xlsx';
    const buffer: Buffer = XLSX.write(wb, { bookType, type: 'buffer' });
    return { buffer, nombreArchivo: `${nombre}_${hoy}.xlsx`, filas: ops.length, incompletos: incompletos.length };
  }
}
