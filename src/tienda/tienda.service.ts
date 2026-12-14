import { randomBytes } from 'crypto';
import { PagoTiendaInvalido, porcentajeAdelanto, prefijoVoucher, validarPagoTienda } from './pago-tienda';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  Logger,
  Optional,
} from '@nestjs/common';
import { PRODUCTO_DE_KIT_EXTRA, resolverItemsDeKit } from '../combos/kit-variantes';
import axios from 'axios';
import { EstadoProductoReview, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from '../s3/s3.service';
import {
  cambiaCobrosTienda,
  esAdministradorEmpresa,
} from './config-tienda.guard';
import { ConfigurarTiendaDto } from './dto/configurar-tienda.dto';
import { CrearPedidoDto } from './dto/crear-pedido.dto';
import { ActualizarEstadoPedidoDto } from './dto/actualizar-pedido.dto';
import { DisenoRubroService } from '../diseno-rubro/diseno-rubro.service';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { ShalomService } from '../shalom/shalom.service';
import { OlvaService } from '../olva/olva.service';
import {
  agenciasOlva,
  agenciasShalom,
  couriersValidos,
  envioAgenciaDelPedido,
  esCourierTienda,
} from './envio-agencia';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import {
  esRubroComputo,
  obtenerPlantillaComputo,
} from '../producto/ficha-tecnica-computo';

import {
  SELECT_CATEGORIAS_EXTRA,
  aplanarCategoriasExtra,
  categoriasParaMenu,
} from '../producto/categorias-extra.util';
import {
  MODOS_STOCK_TIENDA,
  StockTienda,
  mensajeSedeDistinta,
  conStockEnTienda,
  stockDeCombo,
  stockTiendaDe,
  type ContextoStockTienda,
} from './stock-tienda';
import {
  DIAS_MAS_VENDIDOS,
  TIPOS_INFORMALES,
  TIPOS_NO_VENTA,
  normalizarSortCatalogo,
  ordenEnBase,
  ordenarCatalogo,
  parseEnStock,
  type SortCatalogo,
} from './orden-catalogo';
import {
  Etiquetas,
  calcularFacetas,
  claveFiltros,
  crearStockFiltro,
  filtrarPerfiles,
  filtrosAplicados,
  hayFiltrosEnMemoria,
  parseFiltrosCatalogo,
  perfilDe,
  type CandidatoFiltro,
  type FiltrosCatalogo,
  type PerfilFiltro,
  type StockFiltro,
} from './filtros-catalogo';
import { precioLineaTienda } from './precio-tienda';
import { NOTA_CONVERTIDA } from '../comprobante/convertidos';
import type { DisponibilidadCarritoDto } from './dto/disponibilidad-carrito.dto';
import type { ValidarCuponTiendaDto } from './cupones/dto/cupon-tienda.dto';
import { GiftCardNoValidaException, GiftCardsTiendaService } from './gift-cards/gift-cards-tienda.service';
import { PuntosTiendaService } from './puntos/puntos-tienda.service';
import { PreventaTiendaService } from './preventa/preventa-tienda.service';
import { descuentoRecurrenteDe } from './recurrentes/recurrentes-tienda';
import { pedidoEntregado } from './puntos/puntos-tienda';
import { normalizarOrigen } from './analitica/analitica-tienda';
import { repartirGiftCards, sumaGiftCards } from './gift-cards/gift-card-tienda';
import type { PromocionParaEvaluar } from './promociones/promocion-tienda';
import {
  buscarDistritos,
  calcularEnvio,
  costoEnvioDelPedido,
  envioPublico,
  soloCamposDeEnvio,
  exigirDistrito,
  leerZonasEnvio,
  normalizarTexto,
  validarZonasEnvio,
  zonaDeUbigeo,
  type DistritoUbigeo,
} from './envio-tienda.util';
import { seguimientoPublico } from './seguimiento-publico';
import {
  MAX_CUPONES_POR_PEDIDO,
  MENSAJE_CUPON_NO_VALIDO,
  normalizarCodigoCupon,
  ordenarCupones,
  redondear2,
} from './cupones/cupon-tienda';
import {
  CuponNoValidoException,
  CuponesTiendaService,
  type CuponAplicado,
} from './cupones/cupones-tienda.service';
import {
  desgloseParaPedido,
  PromocionesTiendaService,
  PromocionNoDisponibleException,
} from './promociones/promociones-tienda.service';
import { cotizarCarrito, type Cotizacion, type CuponDeCotizacion } from './promociones/cotizacion-tienda';
import type { PromocionAplicada } from './promociones/promocion-tienda';
import type { CotizarCarritoTiendaDto } from './promociones/dto/promocion-tienda.dto';
import { lineasConCategorias } from './lineas-con-categorias';
import {
  camposDisenoPermitidos,
  disenoSegunFunciones,
  funcionesDeEmpresa,
  exigirFuncionPublica,
  funcionesDePlan,
  SELECT_FEATURES_PLAN,
} from './funciones-tienda';
import type { PlanConFeatures } from '../common/utils/plan-features';
import { filtroBusquedaTienda, sinTildes } from './busqueda-tienda.util';
import { contarOrganosSistemas, filtroOrganosSistemas } from './organos-sistemas';

const ESTADOS_ENVIO_NOTIFICABLES = new Set([
  'EN_CAMINO',
  'EN_REPARTO',
  'ENVIADO',
  'ENTREGADO',
]);

const MENSAJES_DEFAULT_TIENDA: Record<string, string> = {
  EN_CAMINO:
    'Hola {{nombre}}, tu pedido {{pedido}} ya está en camino 🚚. Repartidor: {{repartidor}}.',
  ENTREGADO:
    'Hola {{nombre}}, tu pedido {{pedido}} fue entregado exitosamente ✅. ¡Gracias por preferir {{empresa}}!',
};

const PEDIDO_ENTREGA_TO_DESPACHO: Record<string, string> = {
  PENDIENTE: 'PREPARANDO',
  CONFIRMADO: 'PREPARANDO',
  EN_TRANSITO: 'EN_CAMINO',
  REPROGRAMADO: 'PREPARANDO',
  ENTREGADO_COMPLETADO: 'ENTREGADO',
  CANCELADO_INTERNO: 'DEVUELTO',
  CANCELADO_CLIENTE: 'DEVUELTO',
};

const PEDIDO_ENVIO_TO_DESPACHO: Record<string, string> = {
  SIN_ASIGNAR: 'PREPARANDO',
  POR_COORDINAR: 'PREPARANDO',
  ENVIADO: 'EN_CAMINO',
  EN_REPARTO: 'EN_CAMINO',
  EN_CAMINO: 'EN_CAMINO',
  ENTREGADO: 'ENTREGADO',
  INCIDENCIA: 'DEVUELTO',
  NO_APLICA: 'PREPARANDO',
};

const TEMPLATE_IMAGE_FIELDS = new Set([
  'autopartesHeroImageUrl',
  'autopartesSideTopImageUrl',
  'autopartesSideBottomImageUrl',
  'autopartesVehicleImageUrl',
  'autopartesPromoLeftImageUrl',
  'autopartesPromoRightImageUrl',
  'autopartesCommunityImageUrl',
  'autopartesSupportImageUrl',
  'autopartesBrandsImageUrl',
  'autopartesProductImageUrl',
  'autopartesCategoryImageUrl',
  'autopartesWidgetOneImageUrl',
  'autopartesWidgetTwoImageUrl',
  'autopartesWidgetThreeImageUrl',
  'urbanoHeroImg',
  'urbanoCat1Img',
  'urbanoCat2Img',
  'urbanoCat3Img',
  'urbanoCat4Img',
  'urbanoBottomBannerImg',
  'urbanoShopTheLookImg',
  'urbanoFeatureModelImg',
  'urbanoGallery1',
  'urbanoGallery2',
  'urbanoGallery3',
  'urbanoGallery4',
  'urbanoGallery5',
  'urbanoProductMainImg',
  'urbanoProductMacroImg',
  'urbanoProductModel1Img',
  'urbanoProductModel2Img',
  'mayeHeroImageUrl',
  'mayeSideTopImageUrl',
  'mayeSideBottomImageUrl',
  'mayeVehicleImageUrl',
  'mayeCatalogBannerUrl',
  'mayePromoLeftImageUrl',
  'mayePromoRightImageUrl',
  'mayeCommunityImageUrl',
  'mayeSupportImageUrl',
  'mayeBrandsImageUrl',
  'mayeCategory1ImageUrl',
  'mayeCategory2ImageUrl',
  'mayeCategory3ImageUrl',
  'mayeWidgetOneImageUrl',
  'mayeWidgetTwoImageUrl',
  'mayeWidgetThreeImageUrl',
  'mayeCatalogBannerImageUrl',
  'tecnologiaHeroImageUrl',
  'tecnologiaPromoLeftImageUrl',
  'tecnologiaPromoRightImageUrl',
  'tecnologiaCategoryImageUrl',
  'tecnologiaProductImageUrl',
  'tecnologiaCommunityImageUrl',
  'tecnologiaSupportImageUrl',
  'tecnologiaBrandsImageUrl',
  'tecnologiaWidgetOneImageUrl',
  'tecnologiaWidgetTwoImageUrl',
  'tecnologiaWidgetThreeImageUrl',
  'modaHeroImg',
  'modaHeroImgMobile',
  'modaPromoImg',
  'modaTrend1Image',
  'modaTrend2Image',
  'modaTrend3Image',
  'modaTrend4Image',
  'modaStyle1Image',
  'modaStyle2Image',
  'modaStyle3Image',
  'modaStyle4Image',
  'modaStyle5Image',
  'modaCollection1Image',
  'modaCollection2Image',
  'modaCollection3Image',
  'modaCollection4Image',
]);

/**
 * Patrón de claves de imagen de plantilla (además del Set explícito de arriba).
 * Toda plantilla con editor en vivo nombra sus imágenes con estos sufijos
 * (p.ej. construccionHeroImageUrl, carterasHeroImage, joyeriaSlide2Image,
 * modaHeroImg, mayeCatalogBannerUrl, urbanoGallery1). La versión para celular
 * agrega `Mobile` al final (urbanoHeroImgMobile). Aceptarlas por patrón evita
 * que este allow-list quede desactualizado cada vez que se agrega una plantilla nueva.
 * Solo camelCase alfanumérico (sin puntos/guiones bajos) → sin riesgo de prototype pollution.
 */
const TEMPLATE_IMAGE_FIELD_PATTERN =
  /^[a-z][A-Za-z0-9]{2,64}(Image|ImageUrl|Img|Url|Gallery\d+)(Mobile)?$/;

export function isTemplateImageField(campo: string): boolean {
  return (
    typeof campo === 'string' &&
    (TEMPLATE_IMAGE_FIELDS.has(campo) ||
      TEMPLATE_IMAGE_FIELD_PATTERN.test(campo))
  );
}

const PREMIUM_TEMPLATE_PURCHASE_KEYS = [
  'plantillasPremiumCompradas',
  'premiumTemplatesPurchased',
  'templatesComprados',
  'plantillaPremiumComprada',
  'templatePremiumPurchased',
  'templateComprado',
];

interface CulqiChargeResponse {
  id: string;
  amount: number;
  currency_code: string;
  email?: string;
  paid?: boolean;
  outcome?: {
    type?: string;
    code?: string;
    user_message?: string;
    merchant_message?: string;
  };
}

/** Productos con precios por mayor (filtro `?wholesale=true`). */
const FILTRO_MAYORISTA: Prisma.ProductoWhereInput = {
  gruposModificadores: {
    some: { grupo: { nombre: { contains: 'Precios', mode: 'insensitive' } } },
  },
};

/**
 * `?atributos=procesador:i5|i7;memoriaRam:8GB` (texto libre de
 * `atributosTecnicos`, lo usan las plantillas de tecnología): AND entre
 * claves, OR dentro, por "contiene".
 */
function filtroAtributosTecnicos(atributos: string): Prisma.ProductoWhereInput[] {
  if (!atributos || !atributos.trim()) return [];
  const out: Prisma.ProductoWhereInput[] = [];
  for (const grupo of atributos.split(';').map((g) => g.trim()).filter(Boolean).slice(0, 20)) {
    const idx = grupo.indexOf(':');
    if (idx === -1) continue;
    const key = grupo.slice(0, idx).trim();
    const tokens = grupo
      .slice(idx + 1)
      .split('|')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 30);
    if (!key || key.length > 60 || tokens.length === 0) continue;
    out.push({
      OR: tokens.map((tok) => ({ atributosTecnicos: { path: [key], string_contains: tok } })),
    });
  }
  return out;
}

/** Campos mínimos del universo: filtros, facetas y orden (no la tarjeta). */
const SELECT_UNIVERSO = {
  id: true,
  descripcion: true,
  precioUnitario: true,
  precioOferta: true,
  fechaInicioOferta: true,
  fechaFinOferta: true,
  creadoEn: true,
  destacado: true,
  atributosTecnicos: true,
  opcionesAtributos: true,
  categoria: { select: { nombre: true, padre: { select: { nombre: true } } } },
  categoriasExtra: {
    select: { categoria: { select: { nombre: true, padre: { select: { nombre: true } } } } },
  },
  marca: { select: { nombre: true } },
  // Las variantes inactivas no se venden (la ficha tampoco las muestra).
  variantes: {
    where: { estado: 'ACTIVO' as const },
    select: { id: true, valoresAtributos: true },
  },
} satisfies Prisma.ProductoSelect;

/** Segundos que vale el universo/las facetas en memoria. */
const TTL_UNIVERSO_MS = 20_000;
const MAX_UNIVERSOS_CACHE = 50;

interface UniversoCatalogo {
  perfiles: PerfilFiltro[];
  etiquetas: Parameters<typeof calcularFacetas>[3];
  stock: () => Promise<StockFiltro>;
}

/** Tienda + sede + consulta base: lo que define el universo. */
function claveDeUniverso(
  ctx: ContextoStockTienda,
  base: { search: string; organo: string; sistema: string; wholesale: boolean; atributos: string },
): string {
  return JSON.stringify([
    ctx.empresaId,
    ctx.modo,
    ctx.sedeIds,
    base.search.trim().toLowerCase(),
    base.organo,
    base.sistema,
    base.wholesale,
    base.atributos,
  ]);
}

@Injectable()
export class TiendaService {
  private readonly logger = new Logger(TiendaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly s3: S3Service,
    private readonly disenoService: DisenoRubroService,
    private readonly whatsapp: WhatsAppService,
    private readonly notificaciones: NotificacionesService,
    // Opcionales: solo para listar agencias en la tienda; los tests que arman
    // el servicio a mano no los necesitan.
    @Optional() private readonly shalom?: ShalomService,
    @Optional() private readonly olva?: OlvaService,
  ) {}

  // Cupones (tienda/cupones). Perezoso por lo mismo que stockTienda: los
  // tests arman el servicio a mano sin pasar por la inyección.
  private cuponesInstancia?: CuponesTiendaService;
  private get cupones(): CuponesTiendaService {
    if (!this.cuponesInstancia) {
      this.cuponesInstancia = new CuponesTiendaService(this.prisma);
    }
    return this.cuponesInstancia;
  }

  // Promociones automáticas (tienda/promociones), perezoso como los cupones.
  private promocionesInstancia?: PromocionesTiendaService;
  private get promociones(): PromocionesTiendaService {
    if (!this.promocionesInstancia) {
      this.promocionesInstancia = new PromocionesTiendaService(this.prisma);
    }
    return this.promocionesInstancia;
  }

  // Gift cards (tienda/gift-cards), perezoso como los cupones.
  private giftCardsInstancia?: GiftCardsTiendaService;
  private get giftCards(): GiftCardsTiendaService {
    if (!this.giftCardsInstancia) {
      this.giftCardsInstancia = new GiftCardsTiendaService(this.prisma);
    }
    return this.giftCardsInstancia;
  }

  private preventaInstancia?: PreventaTiendaService;
  private get preventa(): PreventaTiendaService {
    this.preventaInstancia ??= new PreventaTiendaService(this.prisma);
    return this.preventaInstancia;
  }

  private puntosInstancia?: PuntosTiendaService;
  private get puntos(): PuntosTiendaService {
    if (!this.puntosInstancia) {
      this.puntosInstancia = new PuntosTiendaService(this.prisma);
    }
    return this.puntosInstancia;
  }

  // ==================== STOCK DE LA TIENDA POR SEDE ====================
  // Ver stock-tienda.ts. Perezoso: los tests que arman el servicio con
  // Object.create no pasan por el constructor.
  private stockTiendaInstancia?: StockTienda;
  private get stockTienda(): StockTienda {
    if (!this.stockTiendaInstancia) {
      this.stockTiendaInstancia = new StockTienda(this.prisma);
    }
    return this.stockTiendaInstancia;
  }

  /**
   * Empresa de la tienda pública + contexto de stock de la consulta. Sin
   * tienda en el plan, la tienda no existe (404 neutro).
   */
  private async contextoPublico(
    slug: string,
    sedePedida?: unknown,
    opciones: { estricto?: boolean } = {},
  ): Promise<{ empresaId: number; ctx: ContextoStockTienda }> {
    const empresa = await this.prisma.empresa.findUnique({
      where: { slugTienda: slug },
      select: {
        id: true,
        tiendaStockModo: true,
        tiendaSedeId: true,
        tiendaSedesIds: true,
        tiendaOcultarAgotados: true,
        plan: { select: { tieneTienda: true } },
      },
    });
    if (!empresa || !empresa.plan?.tieneTienda) {
      throw new NotFoundException('Tienda no encontrada');
    }
    const ctx = await this.stockTienda.contexto(empresa, sedePedida, opciones);
    return { empresaId: empresa.id, ctx };
  }

  /**
   * Productos que la tienda muestra: activos, sin variantes hijas, con el
   * filtro de stock de la sede (stock-tienda.ts → filtroCatalogo) y, si el
   * negocio publicó alguno, solo los publicados. Listado, categorías, marcas,
   * rango de precios y relacionados parten de aquí: un filtro nunca ofrece
   * algo que el listado no muestra.
   */
  private async whereCatalogoPublico(
    ctx: ContextoStockTienda,
  ): Promise<Prisma.ProductoWhereInput & { AND: Prisma.ProductoWhereInput[] }> {
    const filtroStock = await this.stockTienda.filtroCatalogo(ctx);
    const base = {
      empresaId: ctx.empresaId,
      estado: 'ACTIVO' as const,
      productoPadreId: null,
      AND: [
        filtroStock,
        ...(ctx.ocultarAgotados ? [await this.stockTienda.filtroConStock(ctx)] : []),
      ],
    };
    const publicados = await this.prisma.producto.count({
      where: { ...base, publicarEnTienda: true },
    });
    return publicados > 0 ? { ...base, publicarEnTienda: true } : base;
  }

  private parseImagenesExtra(value: unknown): string[] {
    if (Array.isArray(value))
      return value.filter(
        (url): url is string =>
          typeof url === 'string' && url.trim().length > 0,
      );
    if (typeof value !== 'string' || !value.trim()) return [];
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed)
        ? parsed.filter(
            (url): url is string =>
              typeof url === 'string' && url.trim().length > 0,
          )
        : [];
    } catch {
      return value.trim() ? [value.trim()] : [];
    }
  }

  private parseDisenoOverride(value: unknown): Record<string, any> {
    if (!value) return {};
    if (typeof value === 'object') return value as Record<string, any>;
    if (typeof value !== 'string') return {};

    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed
        : {};
    } catch {
      return {};
    }
  }

  private getPurchasedPremiumTemplates(diseno: Record<string, any>): string[] {
    const values = PREMIUM_TEMPLATE_PURCHASE_KEYS.flatMap((key) => {
      const raw = diseno[key];
      if (Array.isArray(raw)) return raw;
      if (typeof raw === 'string') return raw.split(',');
      return [];
    });
    const detailKeys =
      diseno.plantillasPremiumComprasDetalle &&
      typeof diseno.plantillasPremiumComprasDetalle === 'object' &&
      !Array.isArray(diseno.plantillasPremiumComprasDetalle)
        ? Object.keys(diseno.plantillasPremiumComprasDetalle)
        : [];

    return Array.from(
      new Set(
        [...values, ...detailKeys]
          .map((value) => String(value).trim())
          .filter(Boolean),
      ),
    );
  }

  private removePurchasedPremiumTemplate(
    diseno: Record<string, any>,
    plantillaId: string,
  ) {
    const plantilla = String(plantillaId || '').trim();
    const cleaned = { ...diseno };
    const remaining = this.getPurchasedPremiumTemplates(cleaned).filter(
      (id) => id !== plantilla,
    );

    PREMIUM_TEMPLATE_PURCHASE_KEYS.forEach((key) => delete cleaned[key]);
    if (remaining.length > 0) {
      cleaned.plantillasPremiumCompradas = remaining;
    }

    if (typeof cleaned.plantillaId === 'string') {
      const selected = cleaned.plantillaId
        .split(',')
        .map((id: string) => id.trim())
        .filter(Boolean);
      const nextSelected = selected.filter((id: string) => id !== plantilla);
      if (nextSelected.length > 0) {
        cleaned.plantillaId = nextSelected.join(',');
      } else {
        delete cleaned.plantillaId;
      }
    }

    const detalles = cleaned.plantillasPremiumComprasDetalle;
    if (detalles && typeof detalles === 'object' && !Array.isArray(detalles)) {
      delete detalles[plantilla];
      if (Object.keys(detalles).length > 0) {
        cleaned.plantillasPremiumComprasDetalle = detalles;
      } else {
        delete cleaned.plantillasPremiumComprasDetalle;
      }
    }

    return { diseno: cleaned, remaining };
  }

  private removePremiumPurchaseFields(campos: Record<string, any>) {
    const cleaned = { ...campos };
    PREMIUM_TEMPLATE_PURCHASE_KEYS.forEach((key) => delete cleaned[key]);
    return cleaned;
  }

  private async assertTemplateCanBeActivated(
    plantillaId: unknown,
    diseno: Record<string, any>,
  ) {
    const id = typeof plantillaId === 'string' ? plantillaId.trim() : '';
    if (!id) return;

    const config = await this.disenoService.obtenerPlantillaConfig(id);
    if (!config?.premium) return;

    if (!this.getPurchasedPremiumTemplates(diseno).includes(id)) {
      throw new ForbiddenException(
        'Esta plantilla es premium. Debes comprarla antes de activarla en tu tienda.',
      );
    }
  }

  private async assertPremiumTemplateExists(plantillaId: string) {
    const config = await this.disenoService.obtenerPlantillaConfig(plantillaId);
    if (!config?.premium) {
      throw new BadRequestException('Plantilla premium inválida');
    }
  }

  private stripPrivateDesignFields(diseno: any) {
    if (!diseno || typeof diseno !== 'object') return diseno || {};
    const cleaned = { ...diseno };
    PREMIUM_TEMPLATE_PURCHASE_KEYS.forEach((key) => delete cleaned[key]);
    return cleaned;
  }

  private async firmarGaleriaPorColor(
    atributosTecnicos: any,
    signIfS3: (url?: string | null) => Promise<string | null>,
  ) {
    if (
      !atributosTecnicos ||
      typeof atributosTecnicos !== 'object' ||
      Array.isArray(atributosTecnicos)
    ) {
      return atributosTecnicos;
    }
    const galeria = atributosTecnicos.galeriaPorColor;
    if (!galeria || typeof galeria !== 'object' || Array.isArray(galeria)) {
      return atributosTecnicos;
    }
    const galeriaFirmada: Record<string, string[]> = {};
    for (const [color, urls] of Object.entries(galeria)) {
      const lista = Array.isArray(urls)
        ? urls.filter((url): url is string => typeof url === 'string')
        : [];
      galeriaFirmada[color] = (
        await Promise.all(lista.map((url) => signIfS3(url)))
      ).filter(Boolean) as string[];
    }
    return { ...atributosTecnicos, galeriaPorColor: galeriaFirmada };
  }

  private handlePedidoSchemaError(error: unknown): never {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2022'
    ) {
      throw new InternalServerErrorException(
        'Falta aplicar la migración ecommerce de pedidos. Ejecuta prisma migrate deploy y prisma generate en backend.',
      );
    }

    throw error;
  }

  // ==================== CONFIGURACIÓN DE TIENDA ====================

  /**
   * `rol` = quién guarda. Sin rol (llamadas internas y tests) no se restringe;
   * desde el controlador siempre llega.
   */
  async configurarTienda(
    empresaId: number,
    dto: ConfigurarTiendaDto,
    rol?: string,
  ) {
    // Verificar que la empresa tenga plan con tienda
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      include: { plan: true },
    });

    if (!empresa) {
      throw new NotFoundException('Empresa no encontrada');
    }

    // Yape/Plin: a qué número le pagan los clientes. Igual que en
    // PUT /empresa/mia, solo el administrador lo cambia.
    if (
      rol !== undefined &&
      !esAdministradorEmpresa(rol) &&
      cambiaCobrosTienda(dto as Record<string, unknown>, empresa)
    ) {
      throw new ForbiddenException(
        'Solo el administrador de la empresa puede cambiar los números y QR de Yape/Plin.',
      );
    }

    if (!empresa.plan.tieneTienda) {
      throw new ForbiddenException(
        'Tu plan actual no incluye tienda virtual. Actualiza tu plan para activar esta funcionalidad.',
      );
    }

    // Si se está cambiando el slug, verificar que no exista
    if (dto.slugTienda && dto.slugTienda !== empresa.slugTienda) {
      const existeSlug = await this.prisma.empresa.findUnique({
        where: { slugTienda: dto.slugTienda },
      });

      if (existeSlug) {
        throw new BadRequestException('Este nombre de tienda ya está en uso');
      }
    }

    const data: ConfigurarTiendaDto = { ...dto };
    // Tarifas por distrito: se guardan limpias (envio-tienda.util.ts).
    if (dto.zonasEnvio !== undefined) {
      data.zonasEnvio = validarZonasEnvio(dto.zonasEnvio);
    }
    await this.validarConfigStockTienda(empresaId, data);
    const datos: Prisma.EmpresaUncheckedUpdateInput = {
      ...(data as Omit<ConfigurarTiendaDto, 'zonasEnvio'>),
      ...(data.zonasEnvio !== undefined ? { zonasEnvio: data.zonasEnvio as unknown as Prisma.InputJsonValue } : {}),
      // El dueño eligió el modo: el panel deja de mostrar el aviso de revisarlo.
      ...(dto.tiendaStockModo !== undefined
        ? { tiendaStockModoElegidoEn: new Date() }
        : {}),
    };

    return this.prisma.empresa.update({
      where: { id: empresaId },
      data: datos,
      select: {
        id: true,
        slugTienda: true,
        descripcionTienda: true,
        whatsappTienda: true,
        facebookUrl: true,
        instagramUrl: true,
        tiktokUrl: true,
        horarioAtencion: true,
        colorPrimario: true,
        colorSecundario: true,
        yapeQrUrl: true,
        yapeNumero: true,
        plinQrUrl: true,
        plinNumero: true,
        aceptaEfectivo: true,
        tiendaExigePago: true,
        tiendaAdelantoMinimoPct: true,
        // Devolver también campos de envío/recojo para que el frontend los persista
        costoEnvioFijo: true,
        envioGratisDesdeSoles: true,
        envioACoordinar: true,
        zonasEnvio: true,
        envioSoloZonas: true,
        minimoCompra: true,
        aceptaRecojo: true,
        aceptaEnvio: true,
        tiendaOcultarAgotados: true,
        direccionRecojo: true,
        tiempoPreparacionMin: true,
        couriersTienda: true,
        tiendaStockModo: true,
        tiendaSedeId: true,
        tiendaSedesIds: true,
        tiendaStockModoElegidoEn: true,
        // Información Bancaria
        bancoNombre: true,
        numeroCuenta: true,
        cci: true,
        monedaCuenta: true,
      },
    });
  }

  /**
   * "Stock de la tienda virtual": las sedes deben ser de la empresa y estar
   * activas. `tiendaSedeId: null` = la principal; `tiendaSedesIds: []` = todas.
   * Normaliza la lista (sin repetidos).
   */
  private async validarConfigStockTienda(
    empresaId: number,
    data: ConfigurarTiendaDto,
  ) {
    if (
      data.tiendaStockModo !== undefined &&
      !MODOS_STOCK_TIENDA.includes(data.tiendaStockModo)
    ) {
      throw new BadRequestException('tiendaStockModo debe ser SEDE, CLIENTE o TODAS');
    }
    if (data.tiendaSedesIds !== undefined) {
      data.tiendaSedesIds = [...new Set((data.tiendaSedesIds ?? []).map(Number))];
    }
    const ids = [
      ...(data.tiendaSedeId != null ? [Number(data.tiendaSedeId)] : []),
      ...(data.tiendaSedesIds ?? []),
    ];
    if (!ids.length) return;
    const unicos = [...new Set(ids)];
    const validas = await this.prisma.sede.findMany({
      where: { empresaId, activo: true, id: { in: unicos } },
      select: { id: true },
    });
    if (validas.length !== unicos.length) {
      throw new BadRequestException(
        'Las sedes de la tienda deben ser de tu empresa y estar activas.',
      );
    }
  }

  async obtenerConfiguracionTienda(empresaId: number) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: {
        id: true,
        slugTienda: true,
        descripcionTienda: true,
        // Para ordenar los distritos de las zonas de envío: primero los de su zona.
        provincia: true,
        departamento: true,
        whatsappTienda: true,
        facebookUrl: true,
        instagramUrl: true,
        tiktokUrl: true,
        horarioAtencion: true,
        colorPrimario: true,
        colorSecundario: true,
        yapeQrUrl: true,
        yapeNumero: true,
        plinQrUrl: true,
        plinNumero: true,
        aceptaEfectivo: true,
        tiendaExigePago: true,
        tiendaAdelantoMinimoPct: true,
        esAgenteRetencion: true,
        // Campos de envío/recojo
        costoEnvioFijo: true,
        envioGratisDesdeSoles: true,
        envioACoordinar: true,
        zonasEnvio: true,
        envioSoloZonas: true,
        minimoCompra: true,
        aceptaRecojo: true,
        aceptaEnvio: true,
        tiendaOcultarAgotados: true,
        direccionRecojo: true,
        tiempoPreparacionMin: true,
        couriersTienda: true,
        tiendaStockModo: true,
        tiendaSedeId: true,
        tiendaSedesIds: true,
        tiendaStockModoElegidoEn: true,
        // Información Bancaria
        bancoNombre: true,
        numeroCuenta: true,
        cci: true,
        monedaCuenta: true,
        // Logo
        logo: true,
        plan: {
          select: {
            tieneTienda: true,
            nombre: true,
          },
        },
        rubro: {
          select: {
            id: true,
            nombre: true,
          },
        },
      },
    });

    if (!empresa) {
      throw new NotFoundException('Empresa no encontrada');
    }

    // Firmar si son objetos S3 (para vista previa en admin)
    const signIfS3 = async (url?: string | null) => {
      try {
        if (!url) return url as any;
        const idx = url.indexOf('amazonaws.com/');
        if (idx === -1) return url as any;
        const key = url.substring(idx + 'amazonaws.com/'.length);
        if (!key) return url as any;
        const signed = await this.s3.getSignedGetUrl(key, 600);
        return signed || (url as any);
      } catch {
        return url as any;
      }
    };

    const diseno = await this.disenoService.obtenerDisenoPorEmpresa(empresaId);
    // Para el bloque "Stock de la tienda virtual": sedes que se pueden elegir y
    // si toca invitar a revisarlo (varias sedes y el modo lo puso la migración).
    const sedesTienda = await this.stockTienda.sedesActivas(empresaId);

    return {
      ...empresa,
      sedesTienda: sedesTienda.map(({ id, nombre, direccion, esPrincipal }) => ({
        id,
        nombre,
        direccion,
        esPrincipal,
      })),
      avisoStockTienda:
        sedesTienda.length > 1 && !empresa.tiendaStockModoElegidoEn,
      diseno: diseno || {},
      yapeQrSignedUrl: await signIfS3(empresa.yapeQrUrl as any),
      plinQrSignedUrl: await signIfS3(empresa.plinQrUrl as any),
      logoSignedUrl: await signIfS3(empresa.logo as any),
    } as any;
  }

  async actualizarDiseno(empresaId: number, campos: Record<string, any>) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { disenoOverride: true },
    });
    const overrideActual = this.parseDisenoOverride(empresa?.disenoOverride);
    // Secciones de la portada y popup de bienvenida solo con su función del plan.
    const camposSeguros = camposDisenoPermitidos(
      this.removePremiumPurchaseFields(campos || {}),
      await funcionesDeEmpresa(this.prisma, empresaId),
    );
    if (Object.prototype.hasOwnProperty.call(camposSeguros, 'plantillaId')) {
      await this.assertTemplateCanBeActivated(
        camposSeguros.plantillaId,
        overrideActual,
      );
    }
    const nuevoOverride = { ...overrideActual, ...camposSeguros };
    await this.prisma.empresa.update({
      where: { id: empresaId },
      data: { disenoOverride: JSON.stringify(nuevoOverride) },
    });
    return { success: true };
  }

  async activarCompraPlantillaPremium(
    empresaId: number,
    plantillaId: string,
    actor?: { nombre?: string; email?: string; precioPagado?: number },
  ) {
    const plantilla = String(plantillaId || '').trim();
    await this.assertPremiumTemplateExists(plantilla);

    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { id: true, disenoOverride: true },
    });
    if (!empresa) {
      throw new NotFoundException('Empresa no encontrada');
    }

    const overrideActual = this.parseDisenoOverride(empresa.disenoOverride);
    const compradas = this.getPurchasedPremiumTemplates(overrideActual);
    const plantillasPremiumCompradas = Array.from(
      new Set([...compradas, plantilla]),
    );
    const precioPagado = Number(actor?.precioPagado || 0);
    const comprasDetalle = {
      ...(overrideActual.plantillasPremiumComprasDetalle &&
      typeof overrideActual.plantillasPremiumComprasDetalle === 'object'
        ? overrideActual.plantillasPremiumComprasDetalle
        : {}),
      [plantilla]: {
        precioPagado: Number.isFinite(precioPagado) ? precioPagado : 0,
        activadoEn: new Date().toISOString(),
        autorNombre: actor?.nombre || 'Sistema',
        autorEmail: actor?.email || 'sistema@vendify.pe',
      },
    };
    const detallePrecio =
      Number.isFinite(precioPagado) && precioPagado > 0
        ? ` por S/ ${precioPagado.toFixed(2)}`
        : '';
    const nuevoOverride = {
      ...overrideActual,
      plantillasPremiumCompradas,
      plantillasPremiumComprasDetalle: comprasDetalle,
      plantillaId: plantilla,
    };

    await this.prisma.$transaction([
      this.prisma.empresa.update({
        where: { id: empresaId },
        data: { disenoOverride: JSON.stringify(nuevoOverride) },
      }),
      this.prisma.empresaLog.create({
        data: {
          empresaId,
          accion: 'PLANTILLA_PREMIUM_ACTIVADA',
          detalle: `Plantilla premium activada: ${plantilla}${detallePrecio}`,
          autorNombre: actor?.nombre || 'Sistema',
          autorEmail: actor?.email || 'sistema@vendify.pe',
        },
      }),
    ]);

    return {
      success: true,
      plantillaId: plantilla,
      plantillasPremiumCompradas,
    };
  }

  async listarEmpresasConPlantillaPremium(plantillaId: string) {
    const plantilla = String(plantillaId || '').trim();
    const plantillaLower = plantilla.toLowerCase();
    await this.assertPremiumTemplateExists(plantilla);

    const [empresas, logs] = await Promise.all([
      this.prisma.empresa.findMany({
        select: {
          id: true,
          razonSocial: true,
          nombreComercial: true,
          slugTienda: true,
          disenoOverride: true,
        },
        orderBy: [{ razonSocial: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.empresaLog.findMany({
        where: {
          accion: {
            in: ['PLANTILLA_PREMIUM_ACTIVADA', 'PLANTILLA_PREMIUM_DESACTIVADA'],
          },
        },
        orderBy: { creadoEn: 'asc' },
      }),
    ]);

    const estadoPorLog = new Map<number, any>();
    logs.forEach((log) => {
      const detalle = String(log.detalle || '');
      if (!detalle.toLowerCase().includes(plantillaLower)) return;
      if (log.accion === 'PLANTILLA_PREMIUM_ACTIVADA') {
        estadoPorLog.set(log.empresaId, {
          activado: true,
          activadoEn: log.creadoEn?.toISOString?.() || log.creadoEn,
          autorNombre: log.autorNombre,
          autorEmail: log.autorEmail,
        });
      }
      if (log.accion === 'PLANTILLA_PREMIUM_DESACTIVADA') {
        estadoPorLog.set(log.empresaId, { activado: false });
      }
    });

    const data = empresas
      .map((empresa) => {
        const diseno = this.parseDisenoOverride(empresa.disenoOverride);
        const compraEnDiseno =
          this.getPurchasedPremiumTemplates(diseno).includes(plantilla);
        const plantillasActivas =
          typeof diseno.plantillaId === 'string'
            ? diseno.plantillaId
                .split(',')
                .map((id: string) => id.trim())
                .filter(Boolean)
            : [];
        const usaPlantillaEnOverride = plantillasActivas.includes(plantilla);
        const compraEnLog = estadoPorLog.get(empresa.id);
        if (
          !compraEnDiseno &&
          !compraEnLog?.activado &&
          !usaPlantillaEnOverride
        )
          return null;
        const detalle =
          diseno.plantillasPremiumComprasDetalle?.[plantilla] || {};
        return {
          empresaId: empresa.id,
          nombre:
            empresa.nombreComercial ||
            empresa.razonSocial ||
            `Empresa #${empresa.id}`,
          razonSocial: empresa.razonSocial,
          slugTienda: empresa.slugTienda,
          precioPagado: Number(detalle.precioPagado || 0),
          activadoEn: detalle.activadoEn || compraEnLog?.activadoEn || null,
          autorNombre: detalle.autorNombre || compraEnLog?.autorNombre || null,
          autorEmail: detalle.autorEmail || compraEnLog?.autorEmail || null,
        };
      })
      .filter(Boolean);

    return { success: true, data };
  }

  async desactivarCompraPlantillaPremium(
    empresaId: number,
    plantillaId: string,
    actor?: { nombre?: string; email?: string },
  ) {
    const plantilla = String(plantillaId || '').trim();
    const plantillaLower = plantilla.toLowerCase();
    await this.assertPremiumTemplateExists(plantilla);

    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { id: true, disenoOverride: true },
    });
    if (!empresa) {
      throw new NotFoundException('Empresa no encontrada');
    }

    const overrideActual = this.parseDisenoOverride(empresa.disenoOverride);
    const tieneCompraEnDiseno =
      this.getPurchasedPremiumTemplates(overrideActual).includes(plantilla);
    if (!tieneCompraEnDiseno) {
      const logsPremium = await this.prisma.empresaLog.findMany({
        where: {
          empresaId,
          accion: {
            in: ['PLANTILLA_PREMIUM_ACTIVADA', 'PLANTILLA_PREMIUM_DESACTIVADA'],
          },
        },
        orderBy: { creadoEn: 'desc' },
      });
      const ultimoLog = logsPremium.find((log) =>
        String(log.detalle || '')
          .toLowerCase()
          .includes(plantillaLower),
      );
      const plantillasActivas =
        typeof overrideActual.plantillaId === 'string'
          ? overrideActual.plantillaId
              .split(',')
              .map((id: string) => id.trim())
              .filter(Boolean)
          : [];
      if (
        ultimoLog?.accion !== 'PLANTILLA_PREMIUM_ACTIVADA' &&
        !plantillasActivas.includes(plantilla)
      ) {
        throw new BadRequestException(
          'La empresa no tiene esta plantilla activada',
        );
      }
    }

    const { diseno: nuevoOverride, remaining } =
      this.removePurchasedPremiumTemplate(overrideActual, plantilla);

    await this.prisma.$transaction([
      this.prisma.empresa.update({
        where: { id: empresaId },
        data: { disenoOverride: JSON.stringify(nuevoOverride) },
      }),
      this.prisma.empresaLog.create({
        data: {
          empresaId,
          accion: 'PLANTILLA_PREMIUM_DESACTIVADA',
          detalle: `Plantilla premium desactivada: ${plantilla}`,
          autorNombre: actor?.nombre || 'Sistema',
          autorEmail: actor?.email || 'sistema@vendify.pe',
        },
      }),
    ]);

    return {
      success: true,
      plantillaId: plantilla,
      plantillasPremiumCompradas: remaining,
    };
  }

  // ==================== UPLOADS (QRs) ====================

  async subirQr(
    empresaId: number,
    tipo: 'yape' | 'plin',
    file: { buffer: Buffer; mimetype?: string },
  ) {
    if (!file || !file.buffer)
      throw new BadRequestException('Archivo no proporcionado');
    const ct = file.mimetype || 'image/jpeg';
    if (!/^image\//i.test(ct))
      throw new BadRequestException('El archivo debe ser una imagen');

    const s3Key = this.s3.generateTiendaQrKey(empresaId, tipo, ct);
    const url = await this.s3.uploadImage(file.buffer, s3Key, ct);

    const data: any = {};
    if (tipo === 'yape') data.yapeQrUrl = url;
    if (tipo === 'plin') data.plinQrUrl = url;

    await this.prisma.empresa.update({ where: { id: empresaId }, data });
    // Devolver también URL firmada para previsualizar inmediatamente
    const idx = url.indexOf('amazonaws.com/');
    const objKey =
      idx !== -1 ? url.substring(idx + 'amazonaws.com/'.length) : '';
    const signedUrl = objKey ? await this.s3.getSignedGetUrl(objKey, 600) : url;
    return { url, signedUrl };
  }

  // ==================== UPLOAD LOGO ====================

  async subirLogo(
    empresaId: number,
    file: { buffer: Buffer; mimetype?: string },
  ) {
    if (!file || !file.buffer)
      throw new BadRequestException('Archivo no proporcionado');
    const ct = file.mimetype || 'image/jpeg';
    if (!/^image\//i.test(ct))
      throw new BadRequestException('El archivo debe ser una imagen');

    const ext = ct.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
    const s3Key = `logos/empresa-${empresaId}/logo-${Date.now()}.${ext}`;
    const url = await this.s3.uploadImage(file.buffer, s3Key, ct);

    await this.prisma.empresa.update({
      where: { id: empresaId },
      data: { logo: url },
    });

    const idx = url.indexOf('amazonaws.com/');
    const objKey =
      idx !== -1 ? url.substring(idx + 'amazonaws.com/'.length) : '';
    const signedUrl = objKey ? await this.s3.getSignedGetUrl(objKey, 600) : url;
    return { url, signedUrl };
  }

  async subirImagenTemplate(
    empresaId: number,
    campo: string,
    file: { buffer: Buffer; mimetype?: string },
  ) {
    if (!isTemplateImageField(campo)) {
      throw new BadRequestException('Campo de template inválido');
    }
    if (!file || !file.buffer) {
      throw new BadRequestException('Archivo no proporcionado');
    }

    const ct = file.mimetype || 'image/jpeg';
    if (!/^image\//i.test(ct)) {
      throw new BadRequestException('El archivo debe ser una imagen');
    }

    const ext = ct.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
    const s3Key = `tiendas/empresa-${empresaId}/template/${campo}-${Date.now()}.${ext}`;
    // Imágenes de plantilla (hero/banners de la tienda) a mayor resolución.
    const url = await this.s3.uploadImage(file.buffer, s3Key, ct, 1920);

    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { disenoOverride: true },
    });

    const overrideActual = empresa?.disenoOverride
      ? JSON.parse(empresa.disenoOverride)
      : {};

    await this.prisma.empresa.update({
      where: { id: empresaId },
      data: {
        disenoOverride: JSON.stringify({
          ...overrideActual,
          [campo]: url,
        }),
      },
    });

    const idx = url.indexOf('amazonaws.com/');
    const objKey =
      idx !== -1 ? url.substring(idx + 'amazonaws.com/'.length) : '';
    const signedUrl = objKey ? await this.s3.getSignedGetUrl(objKey, 600) : url;
    return { field: campo, url, signedUrl };
  }

  // Sube una imagen suelta a S3 y devuelve su URL. No escribe en disenoOverride:
  // pensada para colecciones dinámicas (p. ej. imágenes de posts del blog) cuya
  // URL se guarda dentro del propio arreglo vía PATCH /tienda/diseno.
  async subirMediaTemplate(
    empresaId: number,
    file: { buffer: Buffer; mimetype?: string },
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException('Archivo no proporcionado');
    }
    const ct = file.mimetype || 'image/jpeg';
    if (!/^image\//i.test(ct)) {
      throw new BadRequestException('El archivo debe ser una imagen');
    }
    const ext = ct.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
    const s3Key = `tiendas/empresa-${empresaId}/media/media-${Date.now()}.${ext}`;
    const url = await this.s3.uploadImage(file.buffer, s3Key, ct, 1600);

    const idx = url.indexOf('amazonaws.com/');
    const objKey =
      idx !== -1 ? url.substring(idx + 'amazonaws.com/'.length) : '';
    const signedUrl = objKey ? await this.s3.getSignedGetUrl(objKey, 600) : url;
    return { url, signedUrl };
  }

  // ==================== TIENDA PÚBLICA ====================

  async obtenerTiendaPorSlug(slug: string) {
    try {
      const empresa = await this.prisma.empresa.findUnique({
        where: { slugTienda: slug },
        select: {
          id: true,
          nombreComercial: true,
          razonSocial: true,
          logo: true,
          descripcionTienda: true,
          whatsappTienda: true,
          facebookUrl: true,
          instagramUrl: true,
          tiktokUrl: true,
          horarioAtencion: true,
          colorPrimario: true,
          colorSecundario: true,
          // Campos de envío/recojo visibles en tienda pública
          costoEnvioFijo: true,
          envioACoordinar: true,
          zonasEnvio: true,
          envioSoloZonas: true,
          aceptaRecojo: true,
          aceptaEnvio: true,
          // Si el negocio trabaja por encargo, la tienda deja de pintar
          // "Agotado" y acepta el pedido igual. Sin este campo la plantilla no
          // tiene cómo saberlo y bloquea la compra por su cuenta.
          tiendaVentaSinStock: true,
          direccionRecojo: true,
          tiempoPreparacionMin: true,
          couriersTienda: true,
          direccion: true,
          distrito: true,
          provincia: true,
          departamento: true,
          // De qué sede(s) vende la tienda: sale como `stockTienda`.
          tiendaStockModo: true,
          tiendaSedeId: true,
          tiendaSedesIds: true,
          rubro: {
            select: {
              nombre: true,
            },
          },
          plan: {
            select: {
              tieneTienda: true,
              ...SELECT_FEATURES_PLAN,
            },
          },
          banners: {
            where: { activo: true },
            orderBy: { orden: 'asc' },
            select: {
              id: true,
              titulo: true,
              subtitulo: true,
              imagenUrl: true,
              linkUrl: true,
              orden: true,
              activo: true,
            },
          },
        },
      });

      if (!empresa) {
        console.error(
          'obtenerTiendaPorSlug: Tienda no encontrada para slug',
          slug,
        );
        throw new NotFoundException('Tienda no encontrada');
      }

      // Firmar banners si existen
      if (empresa.banners && empresa.banners.length > 0) {
        await Promise.all(
          empresa.banners.map(async (banner) => {
            if (
              banner.imagenUrl &&
              banner.imagenUrl.includes('amazonaws.com')
            ) {
              const urlParts = banner.imagenUrl.split('amazonaws.com/');
              if (urlParts.length > 1) {
                const key = urlParts[1];
                try {
                  banner.imagenUrl = await this.s3.getSignedGetUrl(key);
                } catch (e) {
                  console.error('Error signing banner:', e);
                }
              }
            }
          }),
        );
      }

      if (!empresa.plan.tieneTienda) {
        console.error('obtenerTiendaPorSlug: Plan sin tienda', slug);
        throw new ForbiddenException('Esta tienda no está disponible');
      }

      const diseno = await this.disenoService
        .obtenerDisenoPorEmpresa(empresa.id)
        .catch((e) => {
          console.error('Error obteniendo diseño:', e);
          return {}; // Fallback en caso de error de diseño
        });

      const funciones = funcionesDePlan(empresa.plan);
      const {
        tiendaStockModo,
        tiendaSedeId,
        tiendaSedesIds,
        plan: _plan,
        ...publico
      } = empresa;
      // Selector "Comprando en" (CLIENTE), dirección de recojo y "Disponible
      // en …": solo las sedes que la tienda usa.
      const ctxStock = await this.stockTienda.contexto({
        id: empresa.id,
        tiendaStockModo,
        tiendaSedeId,
        tiendaSedesIds,
      });
      return {
        ...envioPublico(publico),
        stockTienda: {
          modo: ctxStock.modo,
          sedeDefaultId: ctxStock.sedeDefaultId,
          sedes: await this.stockTienda.sedesPublicas(ctxStock),
        },
        // Funciones vendibles del plan (funciones-tienda.ts): la tienda solo
        // monta lo que está encendido. Sin portada configurable ni retención,
        // el diseño sale sin `secciones` ni `popupBienvenida`.
        funciones,
        // Productos en preventa (tienda/preventa): la tienda los vende sin
        // stock y muestra cuándo llegan. Vacío sin la función del plan.
        preventa: funciones.preventa ? await this.preventa.preventaPublica(empresa.id) : [],
        plan: { tieneTienda: true },
        diseno: disenoSegunFunciones(this.stripPrivateDesignFields(diseno), funciones),
      };
    } catch (e) {
      console.error('Error in obtenerTiendaPorSlug:', e);
      throw e;
    }
  }

  async obtenerCategoriasTienda(slug: string, sede?: unknown) {
    const { ctx } = await this.contextoPublico(slug, sede);

    // Las categorías de los productos que el listado muestra (mismo filtro).
    const productos = await this.prisma.producto.findMany({
      where: await this.whereCatalogoPublico(ctx),
      select: {
        categoria: {
          select: {
            id: true,
            nombre: true,
            imagenUrl: true,
            padre: { select: { nombre: true, imagenUrl: true } },
          },
        },
        // Una categoría que el producto tiene solo como adicional también
        // debe salir en el menú de la tienda.
        categoriasExtra: {
          select: {
            categoria: {
              select: {
                id: true,
                nombre: true,
                imagenUrl: true,
                padre: { select: { nombre: true, imagenUrl: true } },
              },
            },
          },
        },
      },
    });

    const result = categoriasParaMenu(
      productos.flatMap((p) => [
        p.categoria,
        ...(p.categoriasExtra ?? []).map((e) => e.categoria),
      ]),
    ).sort((a, b) => a.nombre.localeCompare(b.nombre));

    // Sign URLs if needed
    await Promise.all(
      result.flatMap((c) => [c, ...c.subcategorias]).map(async (cat) => {
        if (cat.imagenUrl && cat.imagenUrl.includes('amazonaws.com')) {
          const parts = cat.imagenUrl.split('amazonaws.com/');
          if (parts.length > 1) {
            try {
              cat.imagenUrl = await this.s3.getSignedGetUrl(parts[1]);
            } catch (e) {
              console.error('Error signing category image:', e);
            }
          }
        }
      }),
    );

    return result;
  }

  /**
   * Palabras con tilde del catálogo (órganos, sistemas y nombres) para buscar
   * sin tildes: "colageno" también encuentra "Colágeno". Cinco minutos en
   * memoria por empresa: es el mismo catálogo en cada búsqueda.
   */
  private vocabularioCache = new Map<number, { hasta: number; palabras: string[] }>();
  private async vocabularioOrganosSistemas(empresaId: number): Promise<string[]> {
    const guardado = this.vocabularioCache.get(empresaId);
    if (guardado && guardado.hasta > Date.now()) return guardado.palabras;
    const filas = await this.prisma.producto.findMany({
      where: { empresaId, estado: 'ACTIVO' },
      select: { descripcion: true, organos: true, sistemas: true },
    });
    const palabras = new Set<string>();
    for (const f of filas) {
      for (const w of `${f.descripcion} ${f.organos ?? ''} ${f.sistemas ?? ''}`.split(/[^\p{L}]+/u)) {
        if (w.length > 2 && sinTildes(w) !== w) palabras.add(w.toLowerCase());
      }
    }
    const lista = [...palabras];
    this.vocabularioCache.set(empresaId, { hasta: Date.now() + 5 * 60_000, palabras: lista });
    return lista;
  }

  /** Órganos y sistemas del catálogo publicado, con cuántos productos tiene cada uno. */
  async obtenerOrganosSistemasTienda(slug: string, sede?: unknown) {
    const { ctx } = await this.contextoPublico(slug, sede);
    const base = await this.whereCatalogoPublico(ctx);
    const productos = await this.prisma.producto.findMany({
      where: { ...base, AND: [...base.AND, { OR: [{ organos: { not: null } }, { sistemas: { not: null } }] }] },
      select: { organos: true, sistemas: true },
    });
    return contarOrganosSistemas(productos);
  }

  async obtenerMarcasTienda(slug: string, sede?: unknown) {
    const { ctx } = await this.contextoPublico(slug, sede);

    // Las marcas de los productos que el listado muestra (mismo filtro: antes
    // pedía stock > 0 y el listado ≥ 0, y una marca de agotados no salía).
    const base = await this.whereCatalogoPublico(ctx);
    const productos = await this.prisma.producto.findMany({
      where: { ...base, marcaId: { not: null } },
      select: {
        marca: {
          select: {
            id: true,
            nombre: true,
            imagenUrl: true,
          },
        },
      },
    });

    const marcasMap = new Map<string, any>();

    productos.forEach((p) => {
      if (p.marca?.nombre && p.marca?.imagenUrl) {
        if (!marcasMap.has(p.marca.nombre)) {
          marcasMap.set(p.marca.nombre, {
            nombre: p.marca.nombre,
            imagenUrl: p.marca.imagenUrl,
          });
        }
      }
    });

    const result = Array.from(marcasMap.values()).sort((a, b) =>
      a.nombre.localeCompare(b.nombre),
    );

    // Sign URLs if needed
    await Promise.all(
      result.map(async (marca) => {
        if (marca.imagenUrl && marca.imagenUrl.includes('amazonaws.com')) {
          const parts = marca.imagenUrl.split('amazonaws.com/');
          if (parts.length > 1) {
            try {
              marca.imagenUrl = await this.s3.getSignedGetUrl(parts[1]);
            } catch (e) {
              console.error('Error signing brand image:', e);
            }
          }
        }
      }),
    );

    return result;
  }

  async obtenerRangoPreciosTienda(slug: string, sede?: unknown) {
    const { ctx } = await this.contextoPublico(slug, sede);
    // Rango del precio que ve el comprador (oferta vigente) sobre lo que el
    // listado muestra: el filtro minPrice/maxPrice usa ese mismo precio.
    const clave = claveDeUniverso(ctx, { search: '', organo: '', sistema: '', wholesale: false, atributos: '' });
    const universo = await this.universoCatalogo(ctx, clave, () => this.whereCatalogoPublico(ctx));
    if (!universo.perfiles.length) return { min: 0, max: 1000 };
    let min = Infinity;
    let max = -Infinity;
    for (const p of universo.perfiles) {
      min = Math.min(min, p.precio);
      max = Math.max(max, p.precio);
    }
    return { min: Math.floor(min * 100) / 100, max: Math.ceil(max * 100) / 100 };
  }

  async obtenerProductosTienda(
    slug: string,
    page = 1,
    limit = 30,
    search = '',
    category = '',
    minPrice?: number,
    maxPrice?: number,
    brand = '',
    wholesale = false,
    atributos = '',
    sede?: unknown,
    organo = '',
    sistema = '',
    opciones: {
      sort?: unknown;
      enStock?: unknown;
      /** Query cruda: `attr[...]`, `enOferta`, `marca` (ver filtros-catalogo.ts). */
      query?: Record<string, unknown>;
    } = {},
  ) {
    try {
      // Sin tienda en el plan, la tienda no existe (404 neutro).
      const { empresaId, ctx } = await this.contextoPublico(slug, sede);
      const empresa = { id: empresaId };
      console.log('obtenerProductosTienda', {
        slug,
        page,
        limit,
        search,
        category,
        minPrice,
        maxPrice,
        brand,
      });

      const signIfS3 = async (url?: string | null) => {
        try {
          if (!url) return url as any;
          const idx = url.indexOf('amazonaws.com/');
          if (idx === -1) return url as any;
          const key = url.substring(idx + 'amazonaws.com/'.length);
          if (!key) return url as any;
          const signed = await this.s3.getSignedGetUrl(key, 600);
          return signed || (url as any);
        } catch {
          return url as any;
        }
      };

      const hydratePublicProducts = async (itemsRaw: any[]) => {
        const productIds = itemsRaw.map((item) => item.id);
        const ratings = productIds.length
          ? await this.prisma.productoReview.groupBy({
              by: ['productoId'],
              where: {
                empresaId: empresa.id,
                productoId: { in: productIds },
                estado: EstadoProductoReview.APROBADO,
              },
              _avg: { rating: true },
              _count: { rating: true },
            })
          : [];
        const ratingByProduct = new Map(
          ratings.map((item) => [
            item.productoId,
            {
              ratingAvg: item._avg.rating
                ? Number(item._avg.rating.toFixed(2))
                : 0,
              ratingCount: item._count.rating || 0,
            },
          ]),
        );

        return Promise.all(
          itemsRaw.map(async (product: any) => {
            const imagenesExtra = this.parseImagenesExtra(
              product.imagenesExtra,
            );
            return {
              ...product,
              categoriasExtra: aplanarCategoriasExtra(product.categoriasExtra),
              ...(ratingByProduct.get(product.id) || {
                ratingAvg: 0,
                ratingCount: 0,
              }),
              imagenUrl: await signIfS3(product.imagenUrl),
              imagenesExtra: await Promise.all(
                imagenesExtra.map((url) => signIfS3(url)),
              ),
              atributosTecnicos: await this.firmarGaleriaPorColor(
                product.atributosTecnicos,
                signIfS3,
              ),
              variantes: Array.isArray(product.variantes)
                ? await Promise.all(
                    product.variantes.map(async (variant: any) => ({
                      ...variant,
                      imagenUrl: await signIfS3(variant.imagenUrl),
                    })),
                  )
                : product.variantes,
            };
          }),
        );
      };

      const take = Math.max(1, Math.min(100, Number(limit) || 30));
      const pageNumber = Math.max(1, Math.floor(Number(page) || 1));
      // Con el `take` ya acotado: con limit=200 la página 2 empezaba en 200.
      const skip = (pageNumber - 1) * take;

      const select = {
        id: true,
        codigo: true,
        descripcion: true,
        descripcionLarga: true,
        organos: true,
        sistemas: true,
        videoUrl: true,
        precioUnitario: true,
        precioOferta: true,
        fechaInicioOferta: true,
        fechaFinOferta: true,
        stock: true,
        imagenUrl: true,
        imagenesExtra: true,
        destacado: true,
        ratingAvg: true,
        ratingCount: true,
        atributosTecnicos: true,
        opcionesAtributos: true,
        categoria: {
          select: { id: true, nombre: true, padre: { select: { nombre: true } } },
        },
        categoriasExtra: SELECT_CATEGORIAS_EXTRA,
        unidadMedida: { select: { codigo: true, nombre: true } },
        marca: { select: { id: true, nombre: true } },
        variantes: {
          select: {
            id: true,
            codigo: true,
            descripcion: true,
            precioUnitario: true,
            stock: true,
            valoresAtributos: true,
            imagenUrl: true,
          },
        },
      } as const;

      // Productos de la tienda (publicados, o todos si no publicó ninguno) con
      // el filtro de stock de la sede; encima, los filtros del comprador.
      const where: any = await this.whereCatalogoPublico(ctx);
      // Con texto, las palabras con tilde del catálogo sirven de vocabulario
      // para que "higado" encuentre "Hígado" (ver busqueda-tienda.util.ts).
      const vocabulario = search.trim() ? await this.vocabularioOrganosSistemas(ctx.empresaId) : [];
      where.AND.push(...filtroBusquedaTienda(search, vocabulario));
      where.AND.push(...filtroOrganosSistemas(organo, sistema));
      const claveUniverso = claveDeUniverso(ctx, { search, organo, sistema, wholesale, atributos });

      // Filtro por mayorista
      if (wholesale) where.AND.push(FILTRO_MAYORISTA);

      where.AND.push(...filtroAtributosTecnicos(atributos));

      // Categoría, marca, precio del comprador, atributos, oferta y stock se
      // resuelven en memoria con el MISMO predicado que /facetas (los conteos
      // cuadran siempre). Sin ninguno y con un orden que la base sabe hacer,
      // se pagina directo en la base como siempre.
      const filtros = parseFiltrosCatalogo({
        ...(opciones.query ?? {}),
        category,
        brand,
        minPrice,
        maxPrice,
        enStock: opciones.enStock,
      });
      const sortAplicado = normalizarSortCatalogo(opciones.sort);
      const soloEnStock = filtros.enStock;
      const orderBy = ordenEnBase(sortAplicado);
      let total: number;
      let itemsRaw: any[];
      if (orderBy && !hayFiltrosEnMemoria(filtros)) {
        total = await this.prisma.producto.count({ where });
        itemsRaw =
          total > 0
            ? await this.prisma.producto.findMany({
                where,
                select,
                orderBy,
                skip,
                take,
              })
            : [];
      } else {
        const ids = await this.idsCatalogoFiltrados(
          ctx,
          where,
          claveUniverso,
          filtros,
          sortAplicado,
        );
        total = ids.length;
        const pagina = ids.slice(skip, skip + take);
        const filas: any[] = pagina.length
          ? await this.prisma.producto.findMany({
              where: { id: { in: pagina }, empresaId: ctx.empresaId },
              select,
            })
          : [];
        const porId = new Map(filas.map((f) => [f.id, f]));
        itemsRaw = pagina.map((id) => porId.get(id)).filter(Boolean);
      }

      // `stock` y `variantes[].stock` pasan a ser los de la tienda (sede/modo).
      const conStock = await this.stockTienda.aplicar(ctx, itemsRaw);
      const items = await hydratePublicProducts(conStock);

      // `sortAplicado`: la tienda sabe que el orden vino del servidor y no
      // reordena lo cargado (un backend viejo no lo manda).
      return {
        data: items,
        total,
        page: pageNumber,
        limit: take,
        sortAplicado,
        enStock: soloEnStock,
        enOferta: filtros.enOferta,
        filtros: filtrosAplicados(filtros),
      };
    } catch (e: any) {
      console.error('Error in obtenerProductosTienda:', e);
      if (e?.code === 'P2002') console.error('Prisma Unique constraint failed');
      throw e;
    }
  }

  /**
   * Universo del catálogo para filtrar en memoria: los productos de la tienda
   * con lo que piden los filtros de la consulta base (búsqueda, órganos,
   * mayorista, atributos técnicos), solo con los campos que usan los filtros,
   * las facetas y el orden. Caché corta por tienda+sede+consulta base:
   * /products y /facetas de una misma vista leen la base una sola vez.
   */
  private universoCache = new Map<string, { hasta: number; universo: Promise<UniversoCatalogo> }>();
  private universoCatalogo(
    ctx: ContextoStockTienda,
    clave: string,
    where: () => Promise<Prisma.ProductoWhereInput>,
  ): Promise<UniversoCatalogo> {
    const ahora = Date.now();
    const guardado = this.universoCache.get(clave);
    if (guardado && guardado.hasta > ahora) return guardado.universo;
    if (this.universoCache.size >= MAX_UNIVERSOS_CACHE) {
      for (const [k, v] of this.universoCache) {
        if (v.hasta <= ahora || this.universoCache.size >= MAX_UNIVERSOS_CACHE) this.universoCache.delete(k);
        if (this.universoCache.size < MAX_UNIVERSOS_CACHE / 2) break;
      }
    }
    const universo = where().then((w) => this.cargarUniverso(ctx, w)).catch((e) => {
      this.universoCache.delete(clave); // un error no queda guardado
      throw e;
    });
    this.universoCache.set(clave, { hasta: ahora + TTL_UNIVERSO_MS, universo });
    return universo;
  }

  private async cargarUniverso(
    ctx: ContextoStockTienda,
    where: Prisma.ProductoWhereInput,
  ): Promise<UniversoCatalogo> {
    const filas = ((await this.prisma.producto.findMany({
      where,
      select: SELECT_UNIVERSO,
    })) ?? []) as unknown as CandidatoFiltro[];
    const etiquetas = {
      claves: new Etiquetas(),
      valores: new Etiquetas(),
      categorias: new Etiquetas(),
      marcas: new Etiquetas(),
    };
    const ahora = new Date();
    const perfiles = filas.map((p) => perfilDe(p, ahora, etiquetas));
    let stock: Promise<StockFiltro> | null = null;
    return {
      perfiles,
      etiquetas,
      // El stock por sede solo se lee si algún filtro o faceta lo necesita.
      stock: () =>
        (stock ??= this.stockTienda
          .cargarEnLotes(ctx, StockTienda.idsConVariantes(filas as any))
          .then((mapa) => crearStockFiltro(ctx, perfiles, mapa))),
    };
  }

  /**
   * Ids del catálogo con los filtros del comprador, ya ordenados. La página
   * se carga después con el select completo.
   */
  private async idsCatalogoFiltrados(
    ctx: ContextoStockTienda,
    where: Prisma.ProductoWhereInput,
    claveUniverso: string,
    filtros: FiltrosCatalogo,
    sort: SortCatalogo,
  ): Promise<number[]> {
    const universo = await this.universoCatalogo(ctx, claveUniverso, async () => where);
    const stock = filtros.enStock ? await universo.stock() : null;
    const lista = filtrarPerfiles(universo.perfiles, filtros, stock).map((p) => p.producto);
    const ventas =
      sort === 'mas_vendidos' && lista.length
        ? await this.unidadesVendidasRecientes(ctx.empresaId, lista)
        : undefined;
    return ordenarCatalogo(lista, sort, { ventas }).map((p) => p.id);
  }

  /**
   * `GET /public/store/:slug/facetas`: conteos por categoría, marca, atributo,
   * rango de precio del comprador, en stock y en oferta, con los mismos
   * filtros de entrada que /products (ver filtros-catalogo.ts).
   */
  async obtenerFacetasTienda(slug: string, query: Record<string, unknown> = {}) {
    const q = query && typeof query === 'object' ? query : {};
    const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : '');
    const { ctx } = await this.contextoPublico(slug, q.sede);
    const search = str(q.search);
    const organo = str(q.organo);
    const sistema = str(q.sistema);
    const atributos = str(q.atributos);
    const wholesale = str(q.wholesale) === 'true';
    const filtros = parseFiltrosCatalogo(q);

    const clave = claveDeUniverso(ctx, { search, organo, sistema, wholesale, atributos });
    const claveFacetas = `${clave}#${claveFiltros(filtros)}`;
    const ahora = Date.now();
    const guardada = this.facetasCache.get(claveFacetas);
    if (guardada && guardada.hasta > ahora) return guardada.facetas;

    const universo = await this.universoCatalogo(ctx, clave, async () => {
      const where = await this.whereCatalogoPublico(ctx);
      const vocabulario = search.trim() ? await this.vocabularioOrganosSistemas(ctx.empresaId) : [];
      where.AND.push(...filtroBusquedaTienda(search, vocabulario));
      where.AND.push(...filtroOrganosSistemas(organo, sistema));
      if (wholesale) where.AND.push(FILTRO_MAYORISTA);
      where.AND.push(...filtroAtributosTecnicos(atributos));
      return where;
    });
    const stock = await universo.stock();
    const facetas = {
      ...calcularFacetas(universo.perfiles, filtros, stock, universo.etiquetas),
      filtros: filtrosAplicados(filtros),
    };
    if (this.facetasCache.size >= MAX_UNIVERSOS_CACHE * 4) this.facetasCache.clear();
    this.facetasCache.set(claveFacetas, { hasta: ahora + TTL_UNIVERSO_MS, facetas });
    return facetas;
  }
  private facetasCache = new Map<string, { hasta: number; facetas: unknown }>();

  /**
   * Unidades vendidas en los últimos DIAS_MAS_VENDIDOS días por producto
   * (sumando sus variantes). Mismo criterio que el ranking del dashboard: sin
   * anulados, sin notas de crédito/débito, cotizaciones ni OT, y sin las notas
   * ya convertidas a boleta/factura (cuenta su formal). Si la consulta falla,
   * el catálogo sigue saliendo (orden por destacados y nombre).
   */
  private async unidadesVendidasRecientes(
    empresaId: number,
    productos: Array<{ id: number; variantes?: Array<{ id: number }> | null }>,
  ): Promise<Map<number, number>> {
    const desde = new Date(Date.now() - DIAS_MAS_VENDIDOS * 24 * 60 * 60 * 1000);
    let filas: Array<{ productoId: number | null; _sum: { cantidad: number | null } }> = [];
    try {
      filas = (await this.prisma.detalleComprobante.groupBy({
        by: ['productoId'],
        where: {
          productoId: { not: null },
          comprobante: {
            empresaId,
            fechaEmision: { gte: desde },
            estadoEnvioSunat: { not: 'ANULADO' },
            tipoDoc: { notIn: TIPOS_NO_VENTA },
            NOT: { tipoDoc: { in: TIPOS_INFORMALES }, ...NOTA_CONVERTIDA },
          },
        },
        _sum: { cantidad: true },
      })) as any;
    } catch (e) {
      console.error('Más vendidos de la tienda: no se pudo leer ventas', e);
      return new Map();
    }
    const porProducto = new Map<number, number>();
    for (const f of filas ?? []) {
      if (f.productoId != null) porProducto.set(f.productoId, Number(f._sum?.cantidad ?? 0));
    }
    return new Map(
      productos.map((p) => [
        p.id,
        [p.id, ...(p.variantes ?? []).map((v) => v.id)].reduce(
          (acc, id) => acc + (porProducto.get(id) ?? 0),
          0,
        ),
      ]),
    );
  }

  async obtenerProductosRelacionados(
    slug: string,
    id: number,
    limit = 10,
    sede?: unknown,
  ) {
    const { empresaId, ctx } = await this.contextoPublico(slug, sede);
    const producto = await this.prisma.producto.findFirst({
      where: { id, empresaId },
      select: { categoriaId: true },
    });

    if (!producto) throw new NotFoundException('Producto no encontrado');

    // Mismo conjunto que el listado (sin variantes hijas, stock de la sede).
    const base = await this.whereCatalogoPublico(ctx);
    let related: any[] = [];

    // 1. Try fetching by same category, excluding current
    if (producto.categoriaId) {
      related = await this.prisma.producto.findMany({
        where: {
          ...base,
          categoriaId: producto.categoriaId,
          id: { not: id },
        },
        take: 20, // Fetch more to shuffle
        select: {
          id: true,
          descripcion: true,
          precioUnitario: true,
          precioOferta: true,
          fechaInicioOferta: true,
          fechaFinOferta: true,
          imagenUrl: true,
          categoria: { select: { nombre: true } },
          stock: true,
        },
      });
    }

    // 2. If not enough, fetch random active products
    if (related.length < limit) {
      const more = await this.prisma.producto.findMany({
        where: {
          ...base,
          id: { not: id }, // and not in related? (simplified for now)
        },
        take: 20,
        select: {
          id: true,
          descripcion: true,
          precioUnitario: true,
          precioOferta: true,
          fechaInicioOferta: true,
          fechaFinOferta: true,
          imagenUrl: true,
          categoria: { select: { nombre: true } },
          stock: true,
        },
      });

      // Merge and deduplicate
      const seen = new Set(related.map((p) => p.id));
      more.forEach((p) => {
        if (!seen.has(p.id)) {
          related.push(p);
          seen.add(p.id);
        }
      });
    }

    // Shuffle array
    related = related.sort(() => 0.5 - Math.random()).slice(0, limit);
    related = await this.stockTienda.aplicar(ctx, related);

    // Sign images
    const signIfS3 = async (url?: string | null) => {
      try {
        if (!url) return url as any;
        const idx = url.indexOf('amazonaws.com/');
        if (idx === -1) return url as any;
        const key = url.substring(idx + 'amazonaws.com/'.length);
        if (!key) return url as any;
        return await this.s3.getSignedGetUrl(key, 600);
      } catch {
        return url as any;
      }
    };

    return Promise.all(
      related.map(async (p) => ({
        ...p,
        imagenUrl: await signIfS3(p.imagenUrl),
      })),
    );
  }

  async obtenerProductoDetalle(
    slug: string,
    productoId: number,
    sede?: unknown,
  ) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { slugTienda: slug },
      select: {
        id: true,
        rubroId: true,
        rubro: { select: { nombre: true } },
        tiendaStockModo: true,
        tiendaSedeId: true,
        tiendaSedesIds: true,
      },
    });

    if (!empresa) {
      throw new NotFoundException('Tienda no encontrada');
    }
    const ctx = await this.stockTienda.contexto(empresa, sede);

    const select = {
      id: true,
      codigo: true,
      descripcion: true,
      descripcionLarga: true,
      organos: true,
      sistemas: true,
      videoUrl: true,
      precioUnitario: true,
      precioOferta: true,
      fechaInicioOferta: true,
      fechaFinOferta: true,
      stock: true,
      imagenUrl: true,
      imagenesExtra: true,
      destacado: true,
      ratingAvg: true,
      ratingCount: true,
      atributosTecnicos: true,
      categoria: {
        select: {
          padre: { select: { nombre: true } },
          id: true,
          nombre: true,
        },
      },
      categoriasExtra: SELECT_CATEGORIAS_EXTRA,
      marca: {
        select: {
          id: true,
          nombre: true,
        },
      },
      unidadMedida: {
        select: {
          codigo: true,
          nombre: true,
        },
      },
      opcionesAtributos: true,
      variantes: {
        where: { estado: 'ACTIVO' as const },
        select: {
          id: true,
          codigo: true,
          descripcion: true,
          precioUnitario: true,
          stock: true,
          valoresAtributos: true,
          imagenUrl: true,
        },
      },
      // Presentaciones del producto (ej. "por metro" / "por rollo de 12 m").
      // Viven en ProductoCodigoBarras porque nacieron para escanear la caja en
      // el POS, pero son la misma idea de cara al comprador: una forma distinta
      // de llevarse el mismo producto, con su precio. Solo se exponen las que
      // tienen nombre propio (`alias`): un código de barras alterno sin alias
      // es el mismo producto suelto y no es una opción de compra.
      codigosBarras: {
        where: { alias: { not: null } },
        select: {
          codigo: true,
          alias: true,
          unidadesPorPaquete: true,
          precioPaquete: true,
          imagenUrl: true,
        },
        orderBy: { unidadesPorPaquete: 'asc' as const },
      },
    } as const;

    // Primero intentar con publicarEnTienda=true
    let producto = await this.prisma.producto.findFirst({
      where: {
        id: productoId,
        empresaId: empresa.id,
        publicarEnTienda: true,
        estado: 'ACTIVO',
      },
      select,
    });

    // Fallback: ACTIVO con stock>0 aunque no esté marcado para publicar
    // SOLO si la tienda NO tiene ningún producto marcado como publicarEnTienda=true.
    if (!producto) {
      const filtroStock = await this.stockTienda.filtroCatalogo(ctx);
      const countTotalPublicados = await this.prisma.producto.count({
        where: {
          empresaId: empresa.id,
          publicarEnTienda: true,
          estado: 'ACTIVO',
          productoPadreId: null,
          AND: [filtroStock],
        },
      });
      if (countTotalPublicados === 0) {
        producto = await this.prisma.producto.findFirst({
          where: {
            id: productoId,
            empresaId: empresa.id,
            estado: 'ACTIVO',
            AND: [filtroStock],
          },
          select,
        });
      }
    }

    if (!producto) {
      throw new NotFoundException('Producto no encontrado');
    }

    // Stock de la tienda (sede/modo). En CLIENTE la ficha también se abre si
    // el producto está oculto en la sede elegida pero existe en otra
    // habilitada: sale sin stock y con `disponibleEn` (un enlace compartido
    // desde otra sede no debe dar 404).
    const mapaStock = await this.stockTienda.cargar(
      ctx,
      StockTienda.idsConVariantes([producto as any]),
      // SEDE también: para avisar "hay en otra sede" (sin cambiar la visibilidad).
      { todasHabilitadas: ctx.modo === 'CLIENTE' || ctx.modo === 'SEDE' },
    );
    const visibleEnTienda = stockTiendaDe(
      ctx,
      mapaStock.get(producto.id),
      ctx.modo === 'CLIENTE'
        ? ctx.sedesHabilitadas.map((s) => s.id)
        : ctx.sedeIds,
    ).visible;
    if (!visibleEnTienda) {
      throw new NotFoundException('Producto no encontrado');
    }
    producto = StockTienda.aplicarConMapa(ctx, [producto as any], mapaStock, {
      conDisponibleEn: true,
    })[0] as typeof producto;

    // Firmar imágenes si son S3
    const signIfS3 = async (url?: string | null) => {
      try {
        if (!url) return url as any;
        const idx = url.indexOf('amazonaws.com/');
        if (idx === -1) return url as any;
        const key = url.substring(idx + 'amazonaws.com/'.length);
        if (!key) return url as any;
        const signed = await this.s3.getSignedGetUrl(key, 600);
        return signed || (url as any);
      } catch {
        return url as any;
      }
    };

    const imagenesExtra = this.parseImagenesExtra(
      (producto as any).imagenesExtra,
    );
    const imagenesExtraFirmadas = await Promise.all(
      imagenesExtra.map((u) => signIfS3(u)),
    );
    const atributosTecnicosFirmados = await this.firmarGaleriaPorColor(
      (producto as any).atributosTecnicos,
      signIfS3,
    );
    const variantesFirmadas = Array.isArray((producto as any).variantes)
      ? await Promise.all(
          (producto as any).variantes.map(async (variant: any) => ({
            ...variant,
            imagenUrl: await signIfS3(variant.imagenUrl),
          })),
        )
      : (producto as any).variantes;

    // Presentaciones con su precio ya resuelto: `precioPaquete` manda y, si no
    // lo tiene, se cobra unitario × unidades. La regla se calcula acá para que
    // la tienda y el checkout no la dupliquen (y no puedan discrepar).
    const presentaciones = await this.presentacionesPublicas(
      producto as any,
      signIfS3,
    );

    return {
      ...producto,
      codigosBarras: undefined,
      categoriasExtra: aplanarCategoriasExtra(producto.categoriasExtra),
      imagenUrl: await signIfS3((producto as any).imagenUrl),
      imagenesExtra: imagenesExtraFirmadas as any,
      atributosTecnicos: atributosTecnicosFirmados,
      variantes: variantesFirmadas,
      presentaciones,
      fichaTecnica: await this.construirFichaTecnicaPublica(
        empresa,
        producto as any,
      ),
    } as any;
  }

  /**
   * Precio efectivo de una presentación: el `precioPaquete` si lo tiene, y si
   * no, el unitario del producto por las unidades que trae.
   */
  private precioDePresentacion(
    precioUnitarioProducto: unknown,
    pres: { unidadesPorPaquete?: number | null; precioPaquete?: unknown },
  ): number {
    const propio = Number(pres.precioPaquete ?? 0);
    if (propio > 0) return propio;
    const unidades = Math.max(1, Number(pres.unidadesPorPaquete ?? 1));
    return Number(precioUnitarioProducto ?? 0) * unidades;
  }

  /** Presentaciones listas para la tienda (precio resuelto e imagen firmada). */
  private async presentacionesPublicas(
    producto: any,
    signIfS3: (u?: string | null) => Promise<string | null | undefined>,
  ) {
    const filas: any[] = Array.isArray(producto?.codigosBarras)
      ? producto.codigosBarras
      : [];
    if (!filas.length) return [];
    return Promise.all(
      filas.map(async (p) => ({
        codigo: p.codigo,
        nombre: p.alias,
        unidadesPorPaquete: Math.max(1, Number(p.unidadesPorPaquete ?? 1)),
        precio: this.precioDePresentacion(producto?.precioUnitario, p),
        imagenUrl: await signIfS3(p.imagenUrl),
      })),
    );
  }

  private getFichaTecnicaComputoDefault(
    params: {
      categoriaNombre?: string | null;
      descripcion?: string | null;
    } = {},
  ) {
    return obtenerPlantillaComputo(params);
  }

  private esRubroComputo(nombre?: string | null) {
    return esRubroComputo(nombre);
  }

  private formatearValorFichaTecnica(value: any, campo: any) {
    if (value === null || value === undefined || value === '') return '';
    if (campo?.tipo === 'booleano') {
      return value === true ||
        value === 'true' ||
        value === '1' ||
        value === 'Sí'
        ? 'Sí'
        : 'No';
    }
    const formatted = String(value).trim();
    return campo?.unidad && formatted
      ? `${formatted} ${campo.unidad}`
      : formatted;
  }

  private async construirFichaTecnicaPublica(empresa: any, producto: any) {
    const atributos = {
      ...(producto?.atributosTecnicos || {}),
      ...(producto?.marca?.nombre ? { marca: producto.marca.nombre } : {}),
    };
    if (!atributos || Object.keys(atributos).length === 0) return null;

    const candidates = await this.prisma.fichaTecnicaPlantilla.findMany({
      where: {
        activo: true,
        OR: [
          {
            empresaId: empresa.id,
            categoriaId: producto.categoria?.id || undefined,
          },
          { empresaId: empresa.id, categoriaId: null },
          { empresaId: null, categoriaId: producto.categoria?.id || undefined },
          { empresaId: null, rubroId: empresa.rubroId || undefined },
        ],
      },
      orderBy: [
        { empresaId: 'desc' },
        { categoriaId: 'desc' },
        { rubroId: 'desc' },
        { id: 'asc' },
      ],
      take: 10,
    });
    const exactCategory = candidates.find(
      (item) =>
        producto.categoria?.id && item.categoriaId === producto.categoria.id,
    );
    const companyDefault = candidates.find(
      (item) => item.empresaId === empresa.id && !item.categoriaId,
    );
    const rubroDefault = candidates.find(
      (item) => item.rubroId === empresa.rubroId,
    );
    const computedDefault = this.esRubroComputo(empresa.rubro?.nombre)
      ? this.getFichaTecnicaComputoDefault({
          categoriaNombre: producto.categoria?.nombre,
          descripcion: producto.descripcion,
        })
      : null;
    const shouldPreferComputed =
      computedDefault && (computedDefault as any).familia !== 'general';
    const plantilla =
      exactCategory ||
      companyDefault ||
      (shouldPreferComputed ? computedDefault : rubroDefault) ||
      candidates[0] ||
      computedDefault;

    if (!plantilla) return null;

    const campos = Array.isArray((plantilla as any).campos)
      ? (plantilla as any).campos
      : [];
    const destacadosKeys = Array.isArray((plantilla as any).destacados)
      ? (plantilla as any).destacados
      : [];
    const valuesByKey = new Map<string, any>();

    const gruposMap = new Map<string, any[]>();
    for (const campo of campos.sort(
      (a: any, b: any) => Number(a.orden || 0) - Number(b.orden || 0),
    )) {
      const rawValue = atributos[campo.key];
      const value = this.formatearValorFichaTecnica(rawValue, campo);
      if (!value) continue;
      valuesByKey.set(campo.key, value);
      const grupo = campo.grupo || 'Características';
      const current = gruposMap.get(grupo) || [];
      current.push({ key: campo.key, label: campo.label, value });
      gruposMap.set(grupo, current);
    }

    const destacados = destacadosKeys
      .map((key: string) => {
        const campo = campos.find((item: any) => item.key === key);
        const value = valuesByKey.get(key);
        return campo && value ? { key, label: campo.label, value } : null;
      })
      .filter(Boolean);

    const grupos = Array.from(gruposMap.entries()).map(([nombre, items]) => ({
      nombre,
      items,
    }));
    if (!destacados.length && !grupos.length) return null;
    return { destacados, grupos };
  }

  private async recalcularRatingProducto(productoId: number) {
    const aggregate = await this.prisma.productoReview.aggregate({
      where: { productoId, estado: EstadoProductoReview.APROBADO },
      _avg: { rating: true },
      _count: { rating: true },
    });

    await this.prisma.producto.update({
      where: { id: productoId },
      data: {
        ratingAvg: aggregate._avg.rating
          ? Number(aggregate._avg.rating.toFixed(2))
          : 0,
        ratingCount: aggregate._count.rating || 0,
      },
    });
  }

  async listarReviewsPublicas(slug: string, productoId: number) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { slugTienda: slug },
      select: { id: true },
    });
    if (!empresa) throw new NotFoundException('Tienda no encontrada');

    const producto = await this.prisma.producto.findFirst({
      where: { id: productoId, empresaId: empresa.id, estado: 'ACTIVO' },
      select: { id: true, ratingAvg: true, ratingCount: true },
    });
    if (!producto) throw new NotFoundException('Producto no encontrado');

    const reviews = await this.prisma.productoReview.findMany({
      where: {
        empresaId: empresa.id,
        productoId,
        estado: EstadoProductoReview.APROBADO,
      },
      orderBy: { creadoEn: 'desc' },
      take: 20,
      select: {
        id: true,
        clienteNombre: true,
        rating: true,
        comentario: true,
        compraVerificada: true,
        creadoEn: true,
      },
    });

    const rating = await this.prisma.productoReview.aggregate({
      where: {
        empresaId: empresa.id,
        productoId,
        estado: EstadoProductoReview.APROBADO,
      },
      _avg: { rating: true },
      _count: { rating: true },
    });

    return {
      ratingAvg: rating._avg.rating ? Number(rating._avg.rating.toFixed(2)) : 0,
      ratingCount: rating._count.rating || 0,
      reviews,
    };
  }

  async crearReviewPublica(slug: string, productoId: number, dto: any) {
    const rating = Number(dto?.rating);
    const comentario = String(dto?.comentario || '').trim();
    const clienteNombre = String(dto?.clienteNombre || '').trim();
    const clienteEmail = String(dto?.clienteEmail || '').trim() || null;
    const clienteTelefono =
      String(dto?.clienteTelefono || '')
        .replace(/\s+/g, '')
        .trim() || null;
    const codigoSeguimiento =
      String(dto?.codigoSeguimiento || '').trim() || null;

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new BadRequestException('La calificación debe ser de 1 a 5');
    }
    if (clienteNombre.length < 2) {
      throw new BadRequestException('Ingresa tu nombre');
    }
    if (comentario.length < 8 || comentario.length > 800) {
      throw new BadRequestException(
        'El comentario debe tener entre 8 y 800 caracteres',
      );
    }

    const empresa = await this.prisma.empresa.findUnique({
      where: { slugTienda: slug },
      select: { id: true },
    });
    if (!empresa) throw new NotFoundException('Tienda no encontrada');

    const producto = await this.prisma.producto.findFirst({
      where: { id: productoId, empresaId: empresa.id, estado: 'ACTIVO' },
      select: { id: true },
    });
    if (!producto) throw new NotFoundException('Producto no encontrado');

    let pedido: { id: number } | null = null;
    if (codigoSeguimiento) {
      const identidadCliente = [
        clienteTelefono ? { clienteTelefono } : null,
        clienteEmail ? { clienteEmail } : null,
      ].filter(Boolean);
      pedido = await this.prisma.pedidoTienda.findFirst({
        where: {
          empresaId: empresa.id,
          codigoSeguimiento,
          items: { some: { productoId } },
          ...(identidadCliente.length > 0
            ? { OR: identidadCliente as any }
            : {}),
        },
        select: { id: true },
      });
    }

    const review = await this.prisma.productoReview.create({
      data: {
        empresaId: empresa.id,
        productoId,
        pedidoId: pedido?.id,
        clienteNombre,
        clienteEmail,
        clienteTelefono,
        rating,
        comentario,
        compraVerificada: Boolean(pedido),
        estado: EstadoProductoReview.PENDIENTE,
      },
      select: {
        id: true,
        estado: true,
        compraVerificada: true,
      },
    });

    return {
      ...review,
      message:
        'Gracias por tu reseña. Será publicada cuando la tienda la apruebe.',
    };
  }

  async listarReviewsAdmin(
    empresaId: number,
    estado?: string,
    page = 1,
    limit = 50,
  ) {
    const where: any = { empresaId };
    if (
      estado &&
      Object.values(EstadoProductoReview).includes(
        estado as EstadoProductoReview,
      )
    ) {
      where.estado = estado;
    }

    const take = Math.max(1, Math.min(Number(limit) || 50, 100));
    const skip = Math.max(0, (Number(page) || 1) - 1) * take;

    const [items, total] = await Promise.all([
      this.prisma.productoReview.findMany({
        where,
        orderBy: { creadoEn: 'desc' },
        skip,
        take,
        include: {
          producto: {
            select: { id: true, descripcion: true, imagenUrl: true },
          },
          pedido: { select: { id: true, codigoSeguimiento: true } },
        },
      }),
      this.prisma.productoReview.count({ where }),
    ]);

    return { items, total, page: Number(page) || 1, limit: take };
  }

  async actualizarEstadoReviewAdmin(
    empresaId: number,
    reviewId: number,
    estado: EstadoProductoReview,
  ) {
    if (!Object.values(EstadoProductoReview).includes(estado)) {
      throw new BadRequestException('Estado de reseña inválido');
    }

    const review = await this.prisma.productoReview.findFirst({
      where: { id: reviewId, empresaId },
      select: { id: true, productoId: true },
    });
    if (!review) throw new NotFoundException('Reseña no encontrada');

    const updated = await this.prisma.productoReview.update({
      where: { id: reviewId },
      data: {
        estado,
        aprobadoEn:
          estado === EstadoProductoReview.APROBADO ? new Date() : null,
      },
    });

    await this.recalcularRatingProducto(review.productoId);
    return updated;
  }

  async obtenerConfiguracionPago(slug: string) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { slugTienda: slug },
      select: {
        id: true,
        yapeQrUrl: true,
        yapeNumero: true,
        plinQrUrl: true,
        plinNumero: true,
        aceptaEfectivo: true,
        tiendaExigePago: true,
        tiendaAdelantoMinimoPct: true,
        whatsappTienda: true,
        plan: {
          select: {
            tieneCulqi: true,
          },
        },
        cuentasBancarias: {
          where: { activo: true },
          select: {
            id: true,
            banco: true,
            numeroCuenta: true,
            cci: true,
            tipoCuenta: true,
            moneda: true,
            alias: true,
          },
        },
      },
    });

    if (!empresa) {
      throw new NotFoundException('Tienda no encontrada');
    }

    // Si el bucket es privado, firmar URLs de S3 para visualización
    const signIfS3 = async (url?: string | null) => {
      try {
        if (!url) return url;
        // Detectar URL de S3 y extraer key
        const idx = url.indexOf('amazonaws.com/');
        if (idx === -1) return url; // no es S3
        const key = url.substring(idx + 'amazonaws.com/'.length);
        if (!key) return url;
        const signed = await this.s3.getSignedGetUrl(key, 600);
        return signed || url;
      } catch {
        return url;
      }
    };

    const culqiPublicKey = (process.env.CULQI_PUBLIC_KEY || '').trim();
    const culqiSecretKey = (process.env.CULQI_SECRET_KEY || '').trim();
    const aceptaTarjeta = Boolean(empresa.plan?.tieneCulqi && culqiPublicKey);

    return {
      yapeQrUrl: await signIfS3(empresa.yapeQrUrl),
      yapeNumero: empresa.yapeNumero,
      plinQrUrl: await signIfS3(empresa.plinQrUrl),
      plinNumero: empresa.plinNumero,
      // Con pago obligatorio no hay contra entrega (pago-tienda.ts).
      aceptaEfectivo: empresa.aceptaEfectivo && !empresa.tiendaExigePago,
      exigePago: empresa.tiendaExigePago,
      adelantoMinimoPct: porcentajeAdelanto(empresa.tiendaAdelantoMinimoPct),
      whatsappTienda: empresa.whatsappTienda,
      aceptaTarjeta,
      culqiPublicKey: aceptaTarjeta ? culqiPublicKey : null,
      culqiBackendReady: Boolean(culqiSecretKey),
      cuentasBancarias: empresa.cuentasBancarias || [],
    };
  }

  /** Los 1 874 distritos cambian casi nunca: se leen una vez por proceso. */
  private ubigeosCache?: Promise<DistritoUbigeo[]>;
  private ubigeos(): Promise<DistritoUbigeo[]> {
    this.ubigeosCache ??= this.prisma.ubigeo
      .findMany({ select: { codigo: true, distrito: true, provincia: true, departamento: true } })
      // En la tabla hay nombres con espacios de más ("Lima ").
      .then((filas) =>
        filas.map((u) => ({ codigo: u.codigo, distrito: u.distrito.trim(), provincia: u.provincia.trim(), departamento: u.departamento.trim() })),
      )
      .catch((e) => {
        this.ubigeosCache = undefined;
        throw e;
      });
    return this.ubigeosCache;
  }

  /** Checkout: "¿a qué distrito?" con la tarifa de cada uno (envio-tienda.util.ts). */
  async buscarDistritosEnvio(slug: string, q: string) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { slugTienda: slug },
      select: {
        costoEnvioFijo: true,
        envioACoordinar: true,
        zonasEnvio: true,
        envioSoloZonas: true,
        plan: { select: { tieneTienda: true } },
      },
    });
    if (!empresa || !empresa.plan?.tieneTienda) throw new NotFoundException('Tienda no encontrada');
    if (empresa.envioACoordinar) return [];
    return buscarDistritos(empresa, await this.ubigeos(), String(q || '').slice(0, 60));
  }

  async obtenerConfiguracionEnvioPublica(slug: string) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { slugTienda: slug },
      select: {
        costoEnvioFijo: true,
        envioGratisDesdeSoles: true,
        envioACoordinar: true,
        zonasEnvio: true,
        envioSoloZonas: true,
        minimoCompra: true,
        aceptaRecojo: true,
        aceptaEnvio: true,
        tiendaOcultarAgotados: true,
        direccionRecojo: true,
        tiempoPreparacionMin: true,
        couriersTienda: true,
        direccion: true,
      },
    });

    if (!empresa) {
      throw new NotFoundException('Tienda no encontrada');
    }

    return envioPublico(empresa);
  }

  /**
   * Agencias de un courier para el checkout. Solo de los couriers que la
   * tienda encendió: si no, la tienda ofrecería un envío que el negocio no
   * hace.
   */
  async agenciasParaTienda(slug: string, courier: string) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { slugTienda: slug },
      select: { couriersTienda: true, aceptaEnvio: true },
    });
    if (!empresa) throw new NotFoundException('Tienda no encontrada');
    const c = String(courier ?? '').toUpperCase();
    if (!empresa.aceptaEnvio || !esCourierTienda(c) || !couriersValidos(empresa.couriersTienda).includes(c)) {
      throw new BadRequestException('Esta tienda no envía por esa agencia.');
    }
    if (c === 'SHALOM') {
      const r = await this.shalom?.getAgencias();
      return agenciasShalom(r?.data ?? []);
    }
    const r = await this.olva?.getAgencias();
    return agenciasOlva(r?.data ?? []);
  }

  /**
   * El pedido quedó convertido en un comprobante (nota de venta, boleta o
   * factura) desde el punto de venta. Sin este vínculo el pedido seguía
   * "por documentar" y se podía cobrar dos veces; con él, el estado del
   * despacho de ese comprobante se refleja en el pedido.
   */
  async vincularComprobante(empresaId: number, pedidoId: number, comprobanteId: number, usuarioId?: number) {
    const [pedido, comprobante] = await Promise.all([
      this.prisma.pedidoTienda.findFirst({
        where: { id: pedidoId, empresaId },
        select: {
          id: true,
          estado: true,
          comprobanteId: true,
          total: true,
          montoPagado: true,
          sedeId: true,
          sede: { select: { nombre: true } },
        },
      }),
      this.prisma.comprobante.findFirst({
        where: { id: comprobanteId, empresaId },
        select: {
          id: true,
          serie: true,
          correlativo: true,
          mtoImpVenta: true,
          saldo: true,
          sedeId: true,
          sede: { select: { nombre: true } },
        },
      }),
    ]);
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    if (!comprobante) throw new NotFoundException('Comprobante no encontrado');
    if (pedido.comprobanteId && pedido.comprobanteId !== comprobanteId) {
      throw new BadRequestException('Este pedido ya tiene un comprobante.');
    }
    // El pedido con sede se vendió con el stock de esa sede: un comprobante de
    // otra habría descontado donde el cliente no compró.
    if (
      pedido.sedeId &&
      comprobante.sedeId &&
      pedido.sedeId !== comprobante.sedeId
    ) {
      throw new ConflictException(
        mensajeSedeDistinta(pedido.sede?.nombre, comprobante.sede?.nombre),
      );
    }
    // Un comprobante sale de un solo pedido: vincularlo a otro haría que dos
    // pedidos figuren cobrados con la misma venta.
    const otro = await this.prisma.pedidoTienda.findFirst({
      where: { empresaId, comprobanteId, NOT: { id: pedidoId } },
      select: { codigoSeguimiento: true },
    });
    if (otro) {
      throw new BadRequestException(
        `Ese comprobante ya es del pedido ${otro.codigoSeguimiento}.`,
      );
    }
    const confirmar = pedido.estado === 'PENDIENTE';
    // Lo cobrado en el comprobante cuenta como pagado en el pedido: si la nota
    // se emitió al contado, el pedido no puede seguir "Por pagar". Nunca baja
    // lo que ya figuraba pagado (un adelanto por la tienda, por ejemplo).
    const total = Number(pedido.total);
    const cobradoEnComprobante = Math.max(
      Number(comprobante.mtoImpVenta ?? 0) - Number(comprobante.saldo ?? 0),
      0,
    );
    const montoPagado = Math.min(
      Math.max(Number(pedido.montoPagado ?? 0), cobradoEnComprobante),
      total,
    );
    const [actualizado] = await this.prisma.$transaction([
      this.prisma.pedidoTienda.update({
        where: { id: pedidoId },
        data: {
          comprobanteId,
          montoPagado,
          saldoPendiente: Math.max(total - montoPagado, 0),
          // Pedido sin sede (modo TODAS): queda en la sede de la que salió.
          ...(!pedido.sedeId && comprobante.sedeId
            ? { sedeId: comprobante.sedeId }
            : {}),
          ...(confirmar
            ? { estado: 'CONFIRMADO', fechaConfirmacion: new Date(), usuarioConfirma: usuarioId ?? null }
            : {}),
        },
      }),
      this.prisma.historialEstadoPedido.create({
        data: {
          pedidoId,
          estadoAnterior: pedido.estado,
          estadoNuevo: confirmar ? 'CONFIRMADO' : pedido.estado,
          usuarioId: usuarioId ?? null,
          notas: `Comprobante ${comprobante.serie}-${comprobante.correlativo}`,
        },
      }),
    ]);
    return actualizado;
  }

  // ==================== PEDIDOS ====================

  /**
   * `opts.clienteTiendaId`: cuenta del comprador con sesión en ESTA tienda
   * (ya validada por el controlador); null = invitado.
   *
   * `opts.recurrente`: el pedido lo genera una compra recurrente
   * (tienda/recurrentes). Su descuento se aplica como el de los puntos (sobre
   * lo que queda de los productos) y el pedido queda ligado a la suscripción.
   */
  /**
   * Captura del pago que sube el comprador en el checkout (pago-tienda.ts).
   * Va a una carpeta por empresa; `crearPedido` solo acepta referencias de esa
   * carpeta. Devuelve también un enlace firmado para mostrarla en el checkout.
   */
  async subirVoucherPago(slug: string, foto?: Express.Multer.File) {
    if (!foto?.buffer?.length) throw new BadRequestException('Adjunta la captura de tu pago.');
    const empresa = await this.prisma.empresa.findUnique({
      where: { slugTienda: slug },
      select: { id: true },
    });
    if (!empresa) throw new NotFoundException('Tienda no encontrada');
    const key = `${prefijoVoucher(empresa.id)}${Date.now()}-${randomBytes(6).toString('hex')}`;
    const url = await this.s3.uploadImage(foto.buffer, key, foto.mimetype, 1600);
    const subida = url.substring(url.indexOf('amazonaws.com/') + 'amazonaws.com/'.length);
    const firmada = await this.s3.getSignedGetUrl(subida, 600).catch(() => null);
    return { voucherKey: url, url: firmada || url };
  }

  async crearPedido(
    slug: string,
    dto: CrearPedidoDto,
    opts: {
      clienteTiendaId?: number | null;
      recurrente?: { compraRecurrenteId: number; descuentoPct: number } | null;
    } = {},
  ) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { slugTienda: slug },
      select: {
        id: true,
        costoEnvioFijo: true,
        envioGratisDesdeSoles: true,
        envioACoordinar: true,
        zonasEnvio: true,
        envioSoloZonas: true,
        minimoCompra: true,
        aceptaRecojo: true,
        aceptaEnvio: true,
        // Si el negocio trabaja por encargo, el pedido entra aunque no haya
        // stock. Sin este campo el guard de abajo lo rechaza por su cuenta.
        tiendaVentaSinStock: true,
        aceptaEfectivo: true,
        tiendaExigePago: true,
        tiendaAdelantoMinimoPct: true,
        couriersTienda: true,
        tiendaStockModo: true,
        tiendaSedeId: true,
        tiendaSedesIds: true,
        // Funciones vendibles (funciones-tienda.ts): promos y cupones avanzados.
        plan: { select: { tieneTienda: true, ...SELECT_FEATURES_PLAN } },
      },
    });

    if (!empresa) {
      throw new NotFoundException('Tienda no encontrada');
    }

    // Sede del pedido (stock-tienda.ts): SEDE → la configurada; CLIENTE → la
    // elegida (obligatoria si hay varias, y habilitada); TODAS → sin sede hasta
    // generar la nota. El stock se valida con la misma sede.
    const ctxStock = await this.stockTienda.contexto(empresa, dto.sedeId, {
      estricto: true,
    });
    const filtroStock = await this.stockTienda.filtroCatalogo(ctxStock);

    const tipoEntrega = dto.tipoEntrega || 'RECOJO';
    if (tipoEntrega === 'RECOJO' && !empresa.aceptaRecojo) {
      throw new BadRequestException(
        'Esta tienda no acepta pedidos para recojo',
      );
    }
    if (tipoEntrega === 'ENVIO' && !empresa.aceptaEnvio) {
      throw new BadRequestException('Esta tienda no acepta pedidos con envío');
    }

    // Recoge en una agencia de Shalom u Olva: la agencia es su dirección de
    // entrega, y su DNI es lo que la agencia le pide (ver envio-agencia.ts).
    const envioAgencia = envioAgenciaDelPedido(
      { ...dto, tipoEntrega },
      couriersValidos(empresa.couriersTienda),
    );
    if (envioAgencia && !dto.clienteDireccion?.trim()) {
      dto.clienteDireccion = envioAgencia.agenciaEnvio;
    }

    if (tipoEntrega === 'ENVIO' && !dto.clienteDireccion) {
      throw new BadRequestException(
        'La dirección es obligatoria para pedidos con envío',
      );
    }

    // Tarifas por distrito (envio-tienda.util.ts): solo para el delivery a
    // domicilio. El recojo en agencia sigue con la regla general.
    const ubigeoEnvio = tipoEntrega === 'ENVIO' && !envioAgencia ? dto.ubigeoEnvio || null : null;
    if (tipoEntrega === 'ENVIO' && !envioAgencia) exigirDistrito(empresa, ubigeoEnvio);
    const zonaEnvio = zonaDeUbigeo(leerZonasEnvio(empresa.zonasEnvio), ubigeoEnvio);
    const distritoEnvio = ubigeoEnvio
      ? await this.prisma.ubigeo.findUnique({ where: { codigo: ubigeoEnvio }, select: { distrito: true, provincia: true } })
      : null;
    if (ubigeoEnvio && !distritoEnvio) throw new BadRequestException('El distrito elegido no existe.');
    // El negocio lee el pedido por la dirección: el distrito va escrito ahí.
    if (distritoEnvio && dto.clienteDireccion && !normalizarTexto(dto.clienteDireccion).includes(normalizarTexto(distritoEnvio.distrito))) {
      dto.clienteDireccion = `${dto.clienteDireccion.trim()}, ${distritoEnvio.distrito}`;
    }

    // Un solo instante para todo el pedido: las líneas (oferta vigente), las
    // promociones y los cupones se evalúan con el mismo `ahora`.
    const ahora = new Date();
    const { itemsData, pedidoPorProducto, subtotal, unidadesVenta } =
      await this.resolverLineasPedido(empresa.id, dto.items, filtroStock, ahora);

    // Preventa (tienda/preventa): esas líneas no exigen stock y quedan marcadas.
    const enPreventa = await this.preventa.enPreventa(empresa.id, [...pedidoPorProducto.keys()]);
    await this.validarStockDelPedido(
      ctxStock,
      pedidoPorProducto,
      empresa.tiendaVentaSinStock === true,
      enPreventa,
    );
    if (enPreventa.size) {
      await this.preventa.validarCupo(
        empresa.id,
        new Map([...pedidoPorProducto].map(([id, l]) => [id, l.cantidad])),
        enPreventa,
      );
      itemsData.forEach((item) => {
        if (enPreventa.has(item.productoId)) item.esPreventa = true;
      });
    }

    // Promociones y cupón (tienda/promociones, tienda/cupones): se recalculan
    // aquí con los precios del servidor, nunca con lo que dijo el navegador.
    // Las promos aplican siempre, aunque el checkout no las haya mostrado.
    // Sin promos activas ni código, todo sigue igual que antes.
    const costoEnvioSinCupon = costoEnvioDelPedido(empresa, tipoEntrega, subtotal, ubigeoEnvio);
    const cotizado = await this.cotizarLineas(empresa, itemsData, unidadesVenta, {
      cuponCodigos: codigosDelPedido(dto.cuponCodigos, dto.cuponCodigo),
      celular: dto.clienteTelefono,
      documento: dto.clienteDocumento,
      tipoEntrega,
      costoEnvio: costoEnvioSinCupon,
      ahora,
    });
    const { cotizacion } = cotizado;
    // Cualquier código que no valga (o que no se combina con el otro) frena el pedido.
    const rechazado = cotizacion.cupones.find((c) => !c.resultado.valido);
    if (rechazado) {
      throw new CuponNoValidoException(rechazado.resultado.motivo || MENSAJE_CUPON_NO_VALIDO);
    }
    // Un cupón válido que no se combina con una promo que ahorra más queda
    // fuera: el pedido sale sin él y no gasta su uso. Los aplicados van en el
    // orden en que descuentan (porcentaje, monto fijo, envío gratis).
    const cupones: CuponAplicado[] = ordenarCupones(
      cotizacion.cupones.flatMap((c) => {
        const cargado = cotizado.cupones[c.indice];
        if (!c.aplicado || !cargado) return [];
        return [
          {
            ...c.resultado,
            descuento: c.descuento,
            valido: true as const,
            tipo: cargado.cupon.tipo,
            cuponId: cargado.cupon.id,
            codigo: cargado.cupon.codigo,
            limites: cargado.limites,
          },
        ];
      }),
    );
    const { descuentoCupon, descuentoPromociones, costoEnvio } = cotizacion;
    // Puntos de fidelidad (tienda/puntos): descuento como el cupón, sobre lo
    // que queda de los productos. Se validan aquí y se descuentan antes de cobrar.
    const canjePuntos = await this.puntos.evaluarParaPedido(
      empresa.id,
      opts.clienteTiendaId,
      dto.puntosCanjear,
      cotizacion.baseProductos,
    );
    const descuentoPuntos = canjePuntos.descuento;
    // Compra recurrente (tienda/recurrentes): "Suscríbete y ahorra X %".
    const descuentoRecurrente = opts.recurrente
      ? descuentoRecurrenteDe(Math.max(0, cotizacion.baseProductos - descuentoPuntos), opts.recurrente.descuentoPct)
      : 0;
    const baseProductos = redondear2(Math.max(0, cotizacion.baseProductos - descuentoPuntos - descuentoRecurrente));
    const total = redondear2(Math.max(0, cotizacion.total - descuentoPuntos - descuentoRecurrente));
    const promosAplicadas = cotizacion.promociones.aplicadas;
    // La línea guarda lo que la promo le descontó: el comprobante lo pliega en su precio.
    if (descuentoPromociones > 0) {
      itemsData.forEach((item, i) => {
        const d = cotizacion.promociones.descuentoPorLinea[i] ?? 0;
        if (d > 0) item.descuentoPromocion = d;
      });
    }
    const igv = baseProductos - baseProductos / 1.18;

    // Gift cards (tienda/gift-cards): son un medio de pago. Pagan parte o
    // todo el pedido y la tarjeta, Mercado Pago o Yape cubren el resto. Se
    // validan aquí y el saldo se descuenta justo antes de cobrar.
    const codigosGift = dto.giftCardCodigos ?? [];
    if (codigosGift.length && !funcionesDePlan(empresa.plan).giftCards) {
      throw new GiftCardNoValidaException('Esta tienda no acepta gift cards.');
    }
    const giftCardsAplicadas = repartirGiftCards(
      await this.giftCards.cargarParaPedido(empresa.id, codigosGift, ahora),
      total,
    );
    const montoGiftCard = sumaGiftCards(giftCardsAplicadas);
    const aCobrar = redondear2(Math.max(total - montoGiftCard, 0));
    // Cubierto entero: no hay nada que cobrar por otro medio.
    const medioPago = aCobrar <= 0 ? 'GIFT_CARD' : dto.medioPago;
    if (medioPago === 'GIFT_CARD' && aCobrar > 0) {
      throw new GiftCardNoValidaException('Tu gift card no cubre todo el pedido: elige cómo pagar el resto.');
    }
    // Lo pagado con gift card cuenta como pagado; el adelanto (o el cobro
    // con tarjeta) es sobre lo que falta.
    // Contra entrega apagado, pago obligatorio y adelanto mínimo (pago-tienda.ts).
    let pagoValidado: { adelanto: number; conVoucher: boolean };
    try {
      // La compra recurrente la crea el sistema (sin cobro automático, se paga
      // al recibir el aviso): no lleva voucher, pero tampoco cae en efectivo
      // si la tienda lo apagó (mediosDeTienda ya lo respeta).
      const reglas = opts.recurrente ? { ...empresa, tiendaExigePago: false } : empresa;
      pagoValidado = validarPagoTienda(reglas, { ...dto, medioPago }, aCobrar);
    } catch (e) {
      if (e instanceof PagoTiendaInvalido) throw new BadRequestException(e.message);
      throw e;
    }
    if (pagoValidado.conVoucher && !String(dto.voucherKey).includes(`/${prefijoVoucher(empresa.id)}`)) {
      throw new BadRequestException('La captura del pago no es válida. Súbela de nuevo.');
    }
    const adelanto =
      medioPago === 'TARJETA'
        ? aCobrar
        : pagoValidado.adelanto;
    const montoPagado = Math.min(redondear2(montoGiftCard + adelanto), total);
    const saldoPendiente = Math.max(total - montoPagado, 0);
    const estadoEnvioInicial =
      tipoEntrega === 'ENVIO' ? 'POR_COORDINAR' : 'NO_APLICA';
    const agenciaEnvioInicial =
      tipoEntrega === 'ENVIO'
        ? dto.agenciaEnvio?.trim() || null
        : 'RECOJO EN TIENDA';

    // El mínimo de la tienda se mide antes del cupón y las promos: un
    // descuento no puede dejar al comprador sin poder comprar lo que ya
    // alcanzaba el mínimo.
    const minimoCompra = Number(empresa.minimoCompra || 0);
    if (minimoCompra > 0 && subtotal + costoEnvioSinCupon < minimoCompra) {
      throw new BadRequestException(
        `El monto mínimo de pedido es S/ ${minimoCompra.toFixed(2)}`,
      );
    }

    // Generar un código de seguimiento único y corto
    const codigoSeguimiento =
      `PT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`.toUpperCase();

    // La tarjeta se cobra con el total del servidor, pero el formulario de
    // Niubiz/Culqi se abrió con el que calculó el navegador: si el servidor
    // cobraría más de lo que el comprador vio (un precio que cambió con el
    // carrito abierto, una oferta que venció), no se cobra.
    if (
      medioPago === 'TARJETA' &&
      dto.total != null &&
      Number.isFinite(Number(dto.total)) &&
      Math.round(aCobrar * 100) > Math.round(Number(dto.total) * 100)
    ) {
      throw new BadRequestException(
        `El total de tu pedido cambió a S/ ${aCobrar.toFixed(2)}. Revisa tu carrito antes de pagar.`,
      );
    }

    // El saldo se descuenta antes de cobrar: si otro pedido lo gastó mientras
    // tanto, aquí se frena y no se cobra de menos. Si el cobro o el pedido
    // fallan después, el saldo vuelve a la tarjeta.
    const movimientoPuntos = canjePuntos.puntos > 0 && opts.clienteTiendaId
      ? await this.puntos.canjear(empresa.id, opts.clienteTiendaId, canjePuntos.puntos)
      : null;
    const deshacerPuntos = () =>
      movimientoPuntos && opts.clienteTiendaId
        ? this.puntos.deshacerCanje(empresa.id, opts.clienteTiendaId, canjePuntos.puntos).catch((err) =>
            this.logger.error(`No se pudieron devolver los puntos (empresa ${empresa.id}): ${err?.message ?? err}`),
          )
        : undefined;
    const movimientosGift = await this.giftCards.canjear(empresa.id, giftCardsAplicadas, ahora).catch(async (e) => {
      await deshacerPuntos();
      throw e;
    });
    const pedido = await (async () => {
      let referenciaTarjeta: string | null = null;
      if (medioPago === 'TARJETA') {
        if (!empresa.id) {
          throw new BadRequestException(
            'No se pudo identificar la empresa para cobro con tarjeta',
          );
        }
      const culqiToken = (dto.culqiToken || '').trim();
      if (!culqiToken) {
        throw new BadRequestException('Falta el token de pago con tarjeta');
      }

      const empresaConPlan = await this.prisma.empresa.findUnique({
        where: { id: empresa.id },
        select: {
          nombreComercial: true,
          razonSocial: true,
          plan: { select: { tieneCulqi: true } },
        },
      });

      if (!empresaConPlan?.plan?.tieneCulqi) {
        throw new ForbiddenException(
          'Tu plan actual no incluye pagos con tarjeta',
        );
      }

      const emailPago = (dto.culqiEmail || dto.clienteEmail || '').trim();
      if (!emailPago) {
        throw new BadRequestException(
          'Para pagar con tarjeta debes registrar un correo electrónico',
        );
      }

      const charge = await this.crearCargoCulqi({
        token: culqiToken,
        email: emailPago,
        amountInSoles: aCobrar,
        empresaNombre:
          empresaConPlan.nombreComercial ||
          empresaConPlan.razonSocial ||
          'Tienda',
        orderCode: codigoSeguimiento,
      });

      referenciaTarjeta = `culqi_charge:${charge.id}`;
      }

      // Crear pedido
      const datosPedido: Prisma.PedidoTiendaUncheckedCreateInput = {
        empresaId: empresa.id,
        codigoSeguimiento,
        clienteNombre: dto.clienteNombre,
        clienteTelefono: dto.clienteTelefono,
        clienteEmail: dto.clienteEmail,
        clienteDireccion: dto.clienteDireccion,
        clienteReferencia: dto.clienteReferencia,
        ubigeoEnvio,
        zonaEnvio: zonaEnvio?.nombre ?? null,
        tipoEntrega,
        costoEnvio,
        subtotal,
        igv,
        total,
        medioPago,
        montoPagado,
        saldoPendiente,
        ...(pagoValidado.conVoucher
          ? { voucherPagoUrl: String(dto.voucherKey), nroOperacionPago: String(dto.nroOperacion).replace(/\s+/g, '') }
          : {}),
        ...(montoGiftCard > 0 ? { montoGiftCard, giftCardsAplicadas: giftCardsAplicadas as unknown as Prisma.InputJsonValue } : {}),
        ...(canjePuntos.puntos > 0 ? { puntosCanjeados: canjePuntos.puntos, descuentoPuntos } : {}),
        ...(opts.recurrente
          ? { compraRecurrenteId: opts.recurrente.compraRecurrenteId, descuentoRecurrente }
          : {}),
        // Analítica: de qué canal llegó (normalizado) y el visitante anónimo.
        ...(dto.origenVisita ? { origenVisita: normalizarOrigen(dto.origenVisita) } : {}),
        ...(dto.visitanteId ? { visitanteId: dto.visitanteId } : {}),
        estadoEntrega: 'PENDIENTE',
        estadoEnvio: estadoEnvioInicial,
        agenciaEnvio: envioAgencia?.agenciaEnvio ?? agenciaEnvioInicial,
        ...(envioAgencia
          ? {
              envioCourier: envioAgencia.envioCourier,
              envioAgenciaId: envioAgencia.envioAgenciaId,
              envioAgenciaNombre: envioAgencia.envioAgenciaNombre,
              clienteDocumento: envioAgencia.clienteDocumento,
            }
          : {}),
        vendedorNombre: 'Tienda online',
        ...(opts.clienteTiendaId ? { clienteTiendaId: opts.clienteTiendaId } : {}),
        sedeId: ctxStock.modo === 'TODAS' ? null : (ctxStock.sede?.id ?? null),
        observaciones: dto.observaciones,
        referenciaTransf: referenciaTarjeta || dto.referenciaTransf,
        items: {
          create: itemsData,
        },
        ...(cupones.length
          ? {
              cuponId: cupones[0].cuponId,
              cuponCodigo: cupones.map((c) => c.codigo).join(' + '),
              descuentoCupon,
              cuponIds: cupones.map((c) => c.cuponId),
              cuponesAplicados: cupones.map((c) => ({
                cuponId: c.cuponId,
                codigo: c.codigo,
                tipo: c.tipo,
                descuento: c.descuento,
                envioGratis: c.envioGratis,
              })),
            }
          : {}),
        ...(descuentoPromociones > 0
          ? {
              descuentoPromociones,
              promocionesAplicadas: desgloseParaPedido(
                promosAplicadas,
                itemsData.map((i) => i.productoId),
              ),
              promocionIds: promosAplicadas.map((a) => a.promocionId),
            }
          : {}),
      };
      const incluirItems = {
        items: {
          include: {
            producto: {
              select: {
                descripcion: true,
                imagenUrl: true,
              },
            },
          },
        },
      } satisfies Prisma.PedidoTiendaInclude;
      // Con cupón o con promos de usos limitados, el pedido entra en una
      // transacción que bloquea esas filas y recuenta sus usos.
      const promosConTope = descuentoPromociones > 0
        ? promosAplicadas.filter((a) => cotizado.conTope.has(a.promocionId))
        : [];
      return cupones.length || promosConTope.length
        ? await this.crearPedidoConDescuentos(empresa.id, datosPedido, incluirItems, cupones, promosConTope, {
            celular: dto.clienteTelefono,
            documento: dto.clienteDocumento,
            yaCobrado: referenciaTarjeta != null,
          })
        : await this.prisma.pedidoTienda.create({ data: datosPedido, include: incluirItems });
    })().catch(async (e) => {
      await this.giftCards.deshacerCanje(giftCardsAplicadas).catch((err) =>
        this.logger.error(`No se pudo devolver el saldo de gift card (empresa ${empresa.id}): ${err?.message ?? err}`),
      );
      await deshacerPuntos();
      throw e;
    });
    await this.giftCards.ligarAlPedido(movimientosGift, pedido.id).catch((err) =>
      this.logger.error(`Canje de gift card sin ligar al pedido ${pedido.id}: ${err?.message ?? err}`),
    );
    await this.puntos.ligarAlPedido(movimientoPuntos, pedido.id).catch((err) =>
      this.logger.error(`Canje de puntos sin ligar al pedido ${pedido.id}: ${err?.message ?? err}`),
    );

    // Crear registro inicial en historial de estados
    await this.prisma.historialEstadoPedido.create({
      data: {
        pedidoId: pedido.id,
        estadoAnterior: null,
        estadoNuevo: 'PENDIENTE',
        notas: 'Pedido creado',
      },
    });

    // Notificar al empresario (in-app web/mobile + correo) y confirmar al cliente.
    // Nunca debe romper la compra.
    void this.notificarNuevoPedido(empresa.id, slug, pedido).catch((err) =>
      this.logger.error(
        `No se pudo notificar el nuevo pedido ${pedido.id}: ${err?.message ?? err}`,
      ),
    );

    return pedido;
  }

  /**
   * Pedido con cupón o con promos de usos limitados: en una transacción que
   * bloquea esas filas (primero el cupón, luego las promos por id: siempre en
   * el mismo orden) se recuentan los usos y recién entonces se inserta. Si
   * mientras tanto otro pedido se llevó el último uso, se rechaza con un
   * mensaje claro... salvo que la tarjeta ya se haya cobrado con el
   * descuento: ahí se respeta (y queda en el log) antes que dejar un cobro
   * sin pedido.
   */
  private async crearPedidoConDescuentos<I extends Prisma.PedidoTiendaInclude>(
    empresaId: number,
    data: Prisma.PedidoTiendaUncheckedCreateInput,
    include: I,
    cupones: CuponAplicado[],
    promos: PromocionAplicada[],
    cliente: { celular?: unknown; documento?: unknown; yaCobrado: boolean },
  ) {
    return this.prisma.$transaction(async (tx) => {
      // Las filas de cupón se bloquean en orden de id: dos pedidos con los
      // mismos dos cupones nunca se esperan en cruz.
      for (const cupon of [...cupones].sort((a, b) => a.cuponId - b.cuponId)) {
        const motivo = await this.cupones.reservarUso(tx, empresaId, cupon, cliente);
        if (motivo) {
          if (!cliente.yaCobrado) throw new CuponNoValidoException(motivo);
          this.logger.warn(
            `Cupón ${cupon.codigo} (empresa ${empresaId}) aplicado pese a "${motivo}": la tarjeta ya se había cobrado con el descuento.`,
          );
        }
      }
      if (promos.length) {
        const agotada = await this.promociones.reservarUsos(tx, empresaId, promos);
        if (agotada) {
          if (!cliente.yaCobrado) {
            throw new PromocionNoDisponibleException(
              `La promoción «${agotada}» ya no está disponible. Revisa el total de tu pedido y vuelve a confirmarlo.`,
            );
          }
          this.logger.warn(
            `Promoción «${agotada}» (empresa ${empresaId}) aplicada sin usos disponibles: la tarjeta ya se había cobrado con el descuento.`,
          );
        }
      }
      return tx.pedidoTienda.create({ data, include });
    });
  }

  /**
   * Promociones + cupón sobre líneas ya resueltas (cotizacion-tienda.ts). Lo
   * comparten crear el pedido, cotizar el carrito y validar el cupón.
   */
  private async cotizarLineas(
    empresa: { id: number; envioACoordinar?: boolean | null; plan?: PlanConFeatures },
    itemsData: Array<{ productoId: number; subtotal: number }>,
    unidadesVenta: number[],
    opts: {
      /** Ya normalizados y sin repetir (`codigosDelPedido`). */
      cuponCodigos: string[];
      celular?: unknown;
      documento?: unknown;
      tipoEntrega?: 'RECOJO' | 'ENVIO';
      costoEnvio: number;
      /**
       * Instante de la cotización: el mismo con el que se resolvieron las
       * líneas (precio de oferta), para que promos y cupones no evalúen
       * vigencias distintas a las del precio.
       */
      ahora: Date;
    },
  ): Promise<{
    cotizacion: Cotizacion;
    conCodigo: boolean;
    /** Cupón cargado de cada código (null si no existe), en el mismo orden. */
    cupones: Array<Awaited<ReturnType<CuponesTiendaService['cargarParaCanje']>>>;
    /** Promos con usos máximos: las que hay que bloquear al crear el pedido. */
    conTope: Set<number>;
  }> {
    const { ahora } = opts;
    const codigos = opts.cuponCodigos.slice(0, MAX_CUPONES_POR_PEDIDO);
    const conCodigo = codigos.length > 0;
    const cliente = { celular: opts.celular, documento: opts.documento };
    // Funciones del plan (funciones-tienda.ts). Sin promociones no se leen ni
    // aplican promos; sin cupones avanzados vale un solo cupón y ningún código
    // de lote: el 2.º código o uno de lote salen como "Cupón no válido" (igual
    // que uno que no existe). El cupón simple queda exactamente como antes.
    const funciones = funcionesDePlan(empresa.plan);
    const [{ promociones, usos }, cupones] = await Promise.all([
      funciones.promociones
        ? this.promociones.vigentes(empresa.id, ahora)
        : Promise.resolve({ promociones: [] as PromocionParaEvaluar[], usos: {} }),
      Promise.all(
        codigos.map((c, i) =>
          !funciones.cuponesAvanzados && i > 0
            ? Promise.resolve(null)
            : this.cupones.cargarParaCanje(empresa.id, c, cliente, undefined, {
                conLotes: funciones.cuponesAvanzados,
              }),
        ),
      ),
    ]);
    const base = itemsData.map((it, i) => {
      const unidades = Math.max(1, Number(unidadesVenta[i]) || 1);
      return {
        productoId: it.productoId,
        unidades,
        precioUnidad: Number(it.subtotal) / unidades,
        subtotal: Number(it.subtotal),
      };
    });
    // Las categorías (y el padre de cada variante) solo hacen falta si algo
    // tiene alcance: una consulta menos en el caso más común.
    const conAlcance =
      promociones.some(
        (p) => p.alcance !== 'TODO' || (p.llevaIgualCompra === false && p.llevaAlcance !== 'TODO'),
      ) || cupones.some((c) => c != null && c.cupon.alcance !== 'TODO');
    const lineas = conAlcance ? await lineasConCategorias(this.prisma, empresa.id, base) : base;
    const cotizacion = cotizarCarrito({
      lineas,
      promociones,
      usosPromociones: usos,
      ahora,
      costoEnvio: opts.costoEnvio,
      cupones: cupones.map(
        (cupon, i): CuponDeCotizacion => ({
          codigo: codigos[i],
          cupon: cupon?.cupon ?? null,
          usos: cupon?.usos ?? {
            usosTotales: 0,
            usosDelCliente: 0,
            pedidosPreviosCliente: 0,
            clienteIdentificado: false,
          },
          tipoEntrega: opts.tipoEntrega,
          envioACoordinar: empresa.envioACoordinar,
        }),
      ),
    });
    const conTope = new Set(promociones.filter((p) => p.usosMaximos != null).map((p) => p.id));
    return { cotizacion, conCodigo, cupones, conTope };
  }

  /** Empresa y líneas del carrito como las resuelve el pedido (sin tocar stock). */
  private async carritoPublico(
    slug: string,
    items: CotizarCarritoTiendaDto['items'],
    sedeId?: number,
  ) {
    // Un solo instante para la cotización (ver `cotizarLineas`).
    const ahora = new Date();
    const empresa = await this.prisma.empresa.findUnique({
      where: { slugTienda: slug },
      select: {
        id: true,
        costoEnvioFijo: true,
        envioGratisDesdeSoles: true,
        envioACoordinar: true,
        zonasEnvio: true,
        envioSoloZonas: true,
        tiendaStockModo: true,
        tiendaSedeId: true,
        tiendaSedesIds: true,
        plan: { select: { tieneTienda: true, ...SELECT_FEATURES_PLAN } },
      },
    });
    if (!empresa || !empresa.plan?.tieneTienda) {
      throw new NotFoundException('Tienda no encontrada');
    }
    const ctxStock = await this.stockTienda.contexto(empresa, sedeId);
    const filtroStock = await this.stockTienda.filtroCatalogo(ctxStock);
    const lineas = await this.resolverLineasPedido(empresa.id, items, filtroStock, ahora);
    return { empresa, ahora, ...lineas };
  }

  /**
   * "Aplicar cupón" en el checkout: mismas líneas, precios y promociones que
   * crear el pedido, sin tocar stock ni crear nada. Con promos que no se
   * combinan, `aplicado` dice si el cupón quedó y `mensaje` por qué.
   */
  async validarCuponPublico(slug: string, dto: ValidarCuponTiendaDto) {
    const { empresa, ahora, itemsData, subtotal, unidadesVenta } = await this.carritoPublico(slug, dto.items, dto.sedeId);
    const tipoEntrega = dto.tipoEntrega;
    // El código nuevo va al final: si choca con uno ya aplicado, el que no
    // vale es el nuevo (el comprador no pierde el que ya tenía).
    const nuevo = normalizarCodigoCupon(dto.codigo);
    const previos = codigosDelPedido(dto.codigosPrevios, null).filter((c) => c !== nuevo);
    // Sin cupones avanzados en el plan, un cupón por pedido (como siempre).
    const avanzados = funcionesDePlan(empresa.plan).cuponesAvanzados;
    const maximo = avanzados ? MAX_CUPONES_POR_PEDIDO : 1;
    if (previos.length >= maximo) {
      return {
        valido: false,
        motivo: avanzados ? `Puedes usar hasta ${MAX_CUPONES_POR_PEDIDO} cupones por pedido` : MENSAJE_CUPON_NO_VALIDO,
        codigo: nuevo,
        descuento: 0,
        subtotalElegible: 0,
        envioGratis: false,
        aplicado: false,
      };
    }
    const { cotizacion } = await this.cotizarLineas(empresa, itemsData, unidadesVenta, {
      cuponCodigos: nuevo ? [...previos, nuevo] : previos,
      celular: dto.celular,
      documento: dto.documento,
      tipoEntrega,
      costoEnvio: costoEnvioDelPedido(empresa, tipoEntrega ?? 'RECOJO', subtotal, dto.ubigeoEnvio),
      ahora,
    });
    const este = cotizacion.cupones[cotizacion.cupones.length - 1];
    const r = este?.resultado ?? null;
    // Solo lo que el checkout necesita: ni ids ni límites del cupón.
    return {
      valido: !!r?.valido,
      ...(r?.valido ? {} : { motivo: r?.motivo || MENSAJE_CUPON_NO_VALIDO }),
      codigo: r?.valido && r.codigo ? r.codigo : nuevo,
      tipo: r?.valido ? r.tipo : undefined,
      descuento: este?.aplicado ? este.descuento : (r?.descuento ?? 0),
      subtotalElegible: r?.subtotalElegible ?? 0,
      envioGratis: !!r?.envioGratis,
      aplicado: !!este?.aplicado,
      ...(este?.mensaje || cotizacion.mensajeCupon ? { mensaje: este?.mensaje ?? cotizacion.mensajeCupon } : {}),
      // Con varios cupones, el checkout repinta todo con la cotización completa.
      cupones: cotizacion.cupones.map(cuponPublico),
      descuentoCupon: cotizacion.descuentoCupon,
    };
  }

  /**
   * "Cotizar carrito": promociones (y el cupón, si viene) del carrito con los
   * precios del servidor. El checkout pinta con esto sus líneas "Promo…",
   * el total y los avisos "agrega 1 más".
   */
  async cotizarCarritoPublico(slug: string, dto: CotizarCarritoTiendaDto) {
    const { empresa, ahora, itemsData, subtotal, unidadesVenta } = await this.carritoPublico(slug, dto.items, dto.sedeId);
    const tipoEntrega = dto.tipoEntrega ?? 'RECOJO';
    const envio = calcularEnvio(empresa, tipoEntrega, subtotal, dto.ubigeoEnvio);
    const { cotizacion: c } = await this.cotizarLineas(empresa, itemsData, unidadesVenta, {
      cuponCodigos: codigosDelPedido(dto.cuponCodigos, dto.cuponCodigo),
      celular: dto.celular,
      documento: dto.documento,
      tipoEntrega,
      costoEnvio: envio.costo,
      ahora,
    });
    return {
      subtotal: c.subtotal,
      promociones: c.promociones.aplicadas.map((a) => ({
        id: a.promocionId,
        nombre: a.nombre,
        tipo: a.tipo,
        etiqueta: a.etiqueta,
        descuento: a.descuento,
        combinableConCupon: a.combinableConCupon,
        // Línea del carrito (mismo orden que `items`) y cuánto le descuenta.
        lineas: a.lineas.map((l) => ({ indice: l.indice, unidades: l.unidades, descuento: l.descuento })),
      })),
      descuentoPromociones: c.descuentoPromociones,
      avisos: c.promociones.avisos.map((a) => ({
        promocionId: a.promocionId,
        nombre: a.nombre,
        mensaje: a.mensaje,
        faltan: a.faltan,
        ...(a.montoFaltante != null ? { montoFaltante: a.montoFaltante } : {}),
      })),
      cupon: c.cupon
        ? {
            codigo: c.cupon.valido && c.cupon.codigo ? c.cupon.codigo : (c.cupones[0]?.codigo ?? ''),
            valido: c.cupon.valido,
            aplicado: c.cuponAplicado,
            ...(c.cupon.valido ? { tipo: c.cupon.tipo } : { motivo: c.cupon.motivo }),
            descuento: c.cupones.length > 1 ? (c.cupones[0].descuento ?? 0) : c.descuentoCupon,
            envioGratis: c.cupones.length > 1 ? c.cupones[0].envioGratis : c.cuponAplicado && c.cupon.envioGratis,
            ...(c.mensajeCupon ? { mensaje: c.mensajeCupon } : {}),
          }
        : null,
      /** Cada cupón pedido, en el orden en que se escribió. */
      cupones: c.cupones.map(cuponPublico),
      descuentoPedido: c.promociones.descuentoPedido ?? 0,
      descuentoCupon: c.descuentoCupon,
      costoEnvio: c.costoEnvio,
      // Delivery al distrito elegido: si la tienda no llega, el checkout lo dice.
      envioDisponible: envio.disponible,
      zonaEnvio: envio.zona ? { nombre: envio.zona.nombre, tiempo: envio.zona.tiempo } : null,
      total: c.total,
    };
  }

  /** Promos vigentes para las insignias de la tienda. */
  async promocionesPublicas(slug: string) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { slugTienda: slug },
      select: { id: true, plan: { select: { tieneTienda: true, ...SELECT_FEATURES_PLAN } } },
    });
    if (!empresa || !empresa.plan?.tieneTienda) {
      throw new NotFoundException('Tienda no encontrada');
    }
    // Sin la función, ninguna insignia (lista vacía: la tienda no se rompe).
    if (!funcionesDePlan(empresa.plan).promociones) return [];
    return this.promociones.publicas(empresa.id);
  }

  /**
   * Líneas del pedido con el precio que resuelve el servidor (oferta vigente,
   * variante, presentación; ver precio-tienda.ts). La usan crear el pedido y
   * validar un cupón, para que el descuento que ve el checkout sea el mismo
   * que después se cobra. `ahora` es uno solo para todo el pedido: una oferta
   * que vence a mitad del cálculo no deja líneas con reglas distintas.
   */
  private async resolverLineasPedido(
    empresaId: number,
    items: Array<{
      productoId: number;
      cantidad: number;
      observacion?: string;
      varianteId?: number;
      presentacionCodigo?: string;
    }>,
    filtroStock: Prisma.ProductoWhereInput,
    ahora = new Date(),
  ) {
    let subtotal = 0;
    const itemsData: {
      productoId: number;
      cantidad: number;
      precioUnit: number;
      subtotal: number;
      observacion?: string;
      descuentoPromocion?: number;
      /// Se pide en preventa (tienda/preventa): sin stock, llega después.
      esPreventa?: boolean;
    }[] = [];
    // Unidades de venta de cada línea (una presentación "rollo" es 1): las
    // promociones cuentan en lo que eligió el comprador, no en unidades base.
    const unidadesVenta: number[] = [];
    // Lo pedido por producto real (variante incluida), en unidades base: dos
    // líneas del mismo producto se validan juntas contra el stock.
    const pedidoPorProducto = new Map<
      number,
      { descripcion: string; cantidad: number }
    >();

    for (const item of items) {
      let producto = await this.prisma.producto.findFirst({
        where: {
          id: item.productoId,
          empresaId,
          publicarEnTienda: true,
          estado: 'ACTIVO',
        },
      });

      // Fallback: si no está publicado, intentar con ACTIVO y stock > 0
      if (!producto) {
        producto = await this.prisma.producto.findFirst({
          where: {
            id: item.productoId,
            empresaId,
            estado: 'ACTIVO',
            AND: [filtroStock],
          },
        });
      }

      if (!producto) {
        throw new BadRequestException(
          `Producto con ID ${item.productoId} no disponible o sin stock`,
        );
      }

      // Variante elegida (color/talla/medida): es un Producto hijo real, así que
      // la línea pasa a ser suya y el stock y el comprobante salen solos.
      let esVariante = false;
      if (item.varianteId && item.varianteId !== item.productoId) {
        const variante = await this.prisma.producto.findFirst({
          where: {
            id: item.varianteId,
            empresaId,
            productoPadreId: producto.id,
            estado: 'ACTIVO',
          },
        });
        if (!variante) {
          throw new BadRequestException(
            `La presentación elegida de ${producto.descripcion} ya no está disponible`,
          );
        }
        producto = variante;
        esVariante = true;
      }

      // Presentación elegida (ej. "rollo de 12 m"): el producto es el mismo y
      // lo que cambia es cuánto se lleva. La línea se guarda en UNIDADES BASE
      // (cantidad × unidadesPorPaquete) para que el stock y el comprobante
      // cuadren, y el precio del paquete se reparte entre esas unidades: así el
      // subtotal es exactamente el precio que vio el comprador.
      // Sin presentación: el precio que muestra la tienda (oferta vigente si
      // la hay). Antes se cobraba siempre el regular aunque la tienda mostrara
      // la oferta.
      let cantidadBase = item.cantidad;
      let precioUnit = precioLineaTienda(producto, { esVariante }, ahora);
      let observacion = item.observacion;

      if (item.presentacionCodigo) {
        const pres = await this.prisma.productoCodigoBarras.findFirst({
          where: {
            codigo: item.presentacionCodigo,
            empresaId,
            productoId: producto.id,
          },
        });
        if (!pres) {
          throw new BadRequestException(
            `La presentación elegida de ${producto.descripcion} ya no está disponible`,
          );
        }
        const unidades = Math.max(1, Number(pres.unidadesPorPaquete ?? 1));
        const precioPresentacion = this.precioDePresentacion(
          producto.precioUnitario,
          pres,
        );
        cantidadBase = item.cantidad * unidades;
        precioUnit = precioPresentacion / unidades;
        const etiqueta = `${item.cantidad} × ${pres.alias || pres.codigo}`;
        observacion = observacion ? `${etiqueta} — ${observacion}` : etiqueta;
      }

      const acumulado = pedidoPorProducto.get(producto.id);
      pedidoPorProducto.set(producto.id, {
        descripcion: producto.descripcion,
        cantidad: (acumulado?.cantidad ?? 0) + cantidadBase,
      });

      const itemSubtotal = precioUnit * cantidadBase;
      subtotal += itemSubtotal;

      itemsData.push({
        productoId: producto.id,
        cantidad: cantidadBase,
        precioUnit,
        subtotal: itemSubtotal,
        observacion,
      });
      unidadesVenta.push(item.cantidad);
    }

    return { itemsData, pedidoPorProducto, subtotal, unidadesVenta };
  }

  /**
   * Stock del pedido con la regla de la tienda (stock-tienda.ts) y la misma
   * sede en que queda el pedido:
   *   - oculto o no vendible en la sede → no se puede pedir, ni con "vender
   *     sin stock" (el dueño lo sacó de esa sede a propósito);
   *   - con "aceptar pedidos sin stock" el negocio asume que lo trae por
   *     encargo: el pedido entra igual y el stock puede quedar en negativo,
   *     que es la señal de lo que debe reponer;
   *   - los servicios no llevan stock.
   */
  private async validarStockDelPedido(
    ctx: ContextoStockTienda,
    pedidoPorProducto: Map<number, { descripcion: string; cantidad: number }>,
    ventaSinStock: boolean,
    enPreventa: Set<number> = new Set(),
  ) {
    if (!pedidoPorProducto.size) return;
    const mapa = await this.stockTienda.cargar(ctx, [...pedidoPorProducto.keys()]);
    // Con una sola sede nombrarla no aporta nada.
    const donde =
      ctx.sede && ctx.sedesActivas.length > 1 ? ` en ${ctx.sede.nombre}` : '';
    for (const [productoId, linea] of pedidoPorProducto) {
      const enStock = mapa.get(productoId);
      const st = stockTiendaDe(ctx, enStock);
      if (!st.visible || !st.vendible) {
        throw new BadRequestException(
          `${linea.descripcion} no está disponible${donde}.`,
        );
      }
      if (enStock?.esServicio || ventaSinStock || enPreventa.has(productoId)) continue;
      if (st.stock < linea.cantidad) {
        throw new BadRequestException(
          `Stock insuficiente para ${linea.descripcion}${donde}. Disponible: ${st.stock}`,
        );
      }
    }
  }

  /**
   * Avisa al empresario de un nuevo pedido de tienda: notificación in-app en
   * tiempo real (web + mobile via WebSocket) y correo con el resumen del pedido.
   * Además envía un correo de confirmación al cliente si dejó su email.
   * Tolerante a fallos: cualquier error se registra pero no interrumpe el flujo.
   */
  private async notificarNuevoPedido(
    empresaId: number,
    slug: string,
    pedido: any,
  ) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { nombreComercial: true, razonSocial: true, brand: true },
    });
    const empresaNombre =
      empresa?.nombreComercial || empresa?.razonSocial || 'Tu tienda';
    const money = (v: any) => `S/ ${Number(v || 0).toFixed(2)}`;
    const tipoEntregaLabel =
      pedido.tipoEntrega === 'ENVIO' ? 'Envío a domicilio' : 'Recojo en tienda';

    // 1) Notificación in-app a los ADMIN_EMPRESA (se empuja por WebSocket a web + mobile)
    try {
      await this.notificaciones.notificarAdminsEmpresa({
        empresaId,
        tipo: 'INFO',
        titulo: '🛒 Nuevo pedido en tu tienda',
        mensaje: `${pedido.clienteNombre} realizó un pedido por ${money(pedido.total)} (${pedido.codigoSeguimiento}).`,
        metaData: {
          pedidoId: pedido.id,
          codigoSeguimiento: pedido.codigoSeguimiento,
          total: Number(pedido.total || 0),
          tipoEntrega: pedido.tipoEntrega,
        },
      });
    } catch (err: any) {
      this.logger.error(
        `Notificación in-app de pedido ${pedido.id} falló: ${err?.message ?? err}`,
      );
    }

    // 2) Correo al administrador de la empresa
    try {
      const resendKey = process.env.RESEND_API_KEY;
      if (!resendKey) return;

      const admin = await this.prisma.usuario.findFirst({
        where: { empresaId, rol: 'ADMIN_EMPRESA', estado: 'ACTIVO' },
        select: { nombre: true, email: true },
        orderBy: { id: 'asc' },
      });
      if (!admin?.email) return;

      const appName = process.env.APP_BRAND_NAME || 'Vendify';
      const accessUrl =
        process.env.APP_URL ||
        process.env.FRONTEND_URL ||
        'https://app.vendify.pe';
      const fromEmail =
        process.env.RESEND_FROM_EMAIL ||
        process.env.MAIL_FROM ||
        'noreply@vendify.pe';

      const { Resend } = await import('resend');
      const { render } = await import('@react-email/render');
      const { NuevoPedidoEmail } = await import('./emails/NuevoPedidoEmail.js');
      const resend = new Resend(resendKey);

      const items = (pedido.items || []).map((it: any) => ({
        descripcion: it?.producto?.descripcion || 'Producto',
        cantidad: Number(it?.cantidad || 0),
        subtotal: money(it?.subtotal),
      }));

      const html = await render(
        (NuevoPedidoEmail as any)({
          empresaNombre,
          adminNombre: admin.nombre,
          appName,
          codigoSeguimiento: pedido.codigoSeguimiento,
          clienteNombre: pedido.clienteNombre,
          clienteTelefono: pedido.clienteTelefono,
          clienteEmail: pedido.clienteEmail,
          tipoEntrega: tipoEntregaLabel,
          direccion: pedido.clienteDireccion,
          medioPago: pedido.medioPago,
          total: money(pedido.total),
          items,
          fecha: new Date(pedido.creadoEn || Date.now()).toLocaleString(
            'es-PE',
            { timeZone: 'America/Lima' },
          ),
          accessUrl,
        }),
      );

      const { error } = await resend.emails.send({
        from: `${appName} <${fromEmail}>`,
        to: admin.email,
        subject: `🛒 Nuevo pedido en ${empresaNombre} — ${pedido.codigoSeguimiento}`,
        html,
      });
      if (error) throw new Error(error.message);
    } catch (err: any) {
      this.logger.error(
        `Correo de nuevo pedido ${pedido.id} falló: ${err?.message ?? err}`,
      );
    }

    // 3) Correo de confirmación al cliente (solo si dejó su email)
    try {
      const clienteEmail = String(pedido.clienteEmail || '').trim();
      const resendKey = process.env.RESEND_API_KEY;
      if (!resendKey || !clienteEmail) return;

      const appName = process.env.APP_BRAND_NAME || 'Vendify';
      const storeUrl =
        process.env.STORE_URL ||
        process.env.APP_URL ||
        process.env.FRONTEND_URL ||
        'https://app.vendify.pe';
      const trackingUrl = `${storeUrl.replace(/\/$/, '')}/tienda/${slug}/seguimiento`;
      const fromEmail =
        process.env.RESEND_FROM_EMAIL ||
        process.env.MAIL_FROM ||
        'noreply@vendify.pe';

      const { Resend } = await import('resend');
      const { render } = await import('@react-email/render');
      const { ConfirmacionPedidoClienteEmail } = await import(
        './emails/ConfirmacionPedidoClienteEmail.js'
      );
      const resend = new Resend(resendKey);

      const items = (pedido.items || []).map((it: any) => ({
        descripcion: it?.producto?.descripcion || 'Producto',
        cantidad: Number(it?.cantidad || 0),
        subtotal: money(it?.subtotal),
      }));

      const html = await render(
        (ConfirmacionPedidoClienteEmail as any)({
          empresaNombre,
          appName,
          clienteNombre: pedido.clienteNombre,
          codigoSeguimiento: pedido.codigoSeguimiento,
          tipoEntrega: tipoEntregaLabel,
          direccion: pedido.clienteDireccion,
          medioPago: pedido.medioPago,
          total: money(pedido.total),
          items,
          trackingUrl,
        }),
      );

      const { error } = await resend.emails.send({
        from: `${empresaNombre} <${fromEmail}>`,
        to: clienteEmail,
        subject: `✅ Recibimos tu pedido — ${pedido.codigoSeguimiento}`,
        html,
      });
      if (error) throw new Error(error.message);
    } catch (err: any) {
      this.logger.error(
        `Correo de confirmación al cliente del pedido ${pedido.id} falló: ${err?.message ?? err}`,
      );
    }
  }

  private generarCodigoSeguimiento(): string {
    const timestamp = Date.now().toString(36).toUpperCase();
    const random = Math.random().toString(36).substring(2, 6).toUpperCase();
    return `PED-${timestamp}-${random}`;
  }

  private validarMontoCulqiEnCentavos(montoSoles: number): number {
    if (!Number.isFinite(montoSoles) || montoSoles <= 0) {
      throw new BadRequestException('Monto inválido para cobro con tarjeta');
    }
    return Math.round(montoSoles * 100);
  }

  /** Empresa dueña de la tienda pública, por su slug. */
  /** "Usar gift card" del checkout: saldo y vencimiento (o por qué no sirve). */
  async consultarGiftCardPublico(slug: string, codigo: string) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { slugTienda: slug },
      select: { id: true, plan: { select: { tieneTienda: true, ...SELECT_FEATURES_PLAN } } },
    });
    if (!empresa?.plan?.tieneTienda) throw new NotFoundException('Tienda no encontrada');
    exigirFuncionPublica(funcionesDePlan(empresa.plan), 'giftCards');
    return this.giftCards.consultarPublico(empresa.id, codigo);
  }

  async obtenerEmpresaIdPorSlug(slug: string): Promise<number> {
    const empresa = await this.prisma.empresa.findFirst({
      where: { slugTienda: slug },
      select: { id: true },
    });
    if (!empresa) throw new BadRequestException('Tienda no encontrada');
    return empresa.id;
  }

  private async crearCargoCulqi(params: {
    token: string;
    email: string;
    amountInSoles: number;
    empresaNombre: string;
    orderCode: string;
  }): Promise<CulqiChargeResponse> {
    const secretKey = (process.env.CULQI_SECRET_KEY || '').trim();
    if (!secretKey) {
      throw new BadRequestException('Pasarela de tarjeta no configurada');
    }

    const payload = {
      amount: this.validarMontoCulqiEnCentavos(params.amountInSoles),
      currency_code: 'PEN',
      email: params.email,
      source_id: params.token,
      description: `Pedido tienda ${params.empresaNombre} - ${params.orderCode}`,
      metadata: {
        orderCode: params.orderCode,
        empresa: params.empresaNombre,
      },
    };

    try {
      const { data } = await axios.post<CulqiChargeResponse>(
        'https://api.culqi.com/v2/charges',
        payload,
        {
          headers: {
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/json',
          },
          timeout: 20000,
        },
      );

      if (!data?.id) {
        throw new BadRequestException(
          'No se pudo confirmar el cobro con tarjeta',
        );
      }

      const estadoPagoValido =
        data.paid === true ||
        data.outcome?.type === 'venta_exitosa' ||
        data.outcome?.type === 'venta_autorizada';

      if (!estadoPagoValido) {
        throw new BadRequestException(
          data.outcome?.user_message ||
            data.outcome?.merchant_message ||
            'El pago con tarjeta no fue aprobado por Culqi',
        );
      }

      return data;
    } catch (error: unknown) {
      let messageFromCulqi: string | null = null;

      if (axios.isAxiosError(error)) {
        const errorData = error.response?.data as
          | {
              user_message?: string;
              merchant_message?: string;
              message?: string;
            }
          | undefined;
        messageFromCulqi =
          errorData?.user_message ||
          errorData?.merchant_message ||
          errorData?.message ||
          null;
      }

      throw new BadRequestException(
        messageFromCulqi || 'No se pudo procesar el pago con tarjeta',
      );
    }
  }

  async listarPedidos(
    empresaId: number,
    estado?: string,
    page = 1,
    limit = 50,
    sedeId?: string,
  ) {
    const where: any = { empresaId };

    if (estado) {
      where.estado = estado;
    }
    // `sedeId=<id>` solo esa sede; `sedeId=sin-sede` los que aún no tienen
    // (modo TODAS, antes de generar la nota). Otro valor: 400.
    if (sedeId != null && sedeId !== '') {
      if (sedeId === 'sin-sede') {
        where.sedeId = null;
      } else {
        const id = Number(sedeId);
        if (!Number.isInteger(id) || id <= 0) {
          throw new BadRequestException('sedeId inválido');
        }
        where.sedeId = id;
      }
    }

    // Pagination
    const skip = Math.max(0, (Number(page) || 1) - 1) * (Number(limit) || 50);
    const take = Math.max(1, Math.min(100, Number(limit) || 50)); // Max 100 per request

    try {
      // Get total count for pagination info
      const total = await this.prisma.pedidoTienda.count({ where });

      const data = await this.prisma.pedidoTienda.findMany({
        where,
        include: {
          sede: { select: { id: true, nombre: true } },
          items: {
            include: {
              producto: {
                select: {
                  codigo: true,
                  descripcion: true,
                  imagenUrl: true,
                  atributosTecnicos: true,
                  // El punto de venta arma las líneas del pedido con esto: sin
                  // la afectación, un exonerado/inafecto salía gravado.
                  tipoAfectacionIGV: true,
                },
              },
            },
          },
        },
        orderBy: { creadoEn: 'desc' },
        skip,
        take,
      });

      return {
        data,
        total,
        page: Number(page) || 1,
        limit: take,
        totalPages: Math.ceil(total / take),
      };
    } catch (error) {
      this.handlePedidoSchemaError(error);
    }
  }

  async obtenerPedido(empresaId: number, pedidoId: number) {
    const pedido = await this.prisma.pedidoTienda.findFirst({
      where: {
        id: pedidoId,
        empresaId,
      },
      include: {
        sede: { select: { id: true, nombre: true } },
        items: {
          include: {
            producto: {
              select: {
                descripcion: true,
                imagenUrl: true,
                codigo: true,
                atributosTecnicos: true,
                tipoAfectacionIGV: true,
              },
            },
          },
        },
      },
    });

    if (!pedido) {
      throw new NotFoundException('Pedido no encontrado');
    }

    // Captura del pago (pago-tienda.ts): el bucket no es público.
    if (pedido.voucherPagoUrl) {
      const i = pedido.voucherPagoUrl.indexOf('amazonaws.com/');
      const firmada =
        i >= 0
          ? await this.s3.getSignedGetUrl(pedido.voucherPagoUrl.substring(i + 'amazonaws.com/'.length), 3600).catch(() => null)
          : null;
      return { ...pedido, voucherPagoUrl: firmada || pedido.voucherPagoUrl };
    }
    return pedido;
  }

  async actualizarEstadoPedido(
    empresaId: number,
    pedidoId: number,
    dto: ActualizarEstadoPedidoDto,
  ) {
    const pedido = await this.prisma.pedidoTienda.findFirst({
      where: {
        id: pedidoId,
        empresaId,
      },
    });

    if (!pedido) {
      throw new NotFoundException('Pedido no encontrado');
    }

    const estadoAnterior = pedido.estado;
    const estadoNuevo = dto.estado || pedido.estado;
    const dataToUpdate: any = {};

    if (dto.estado) dataToUpdate.estado = dto.estado;
    if (dto.estadoEntrega !== undefined)
      dataToUpdate.estadoEntrega = dto.estadoEntrega;
    if (dto.agenciaEnvio !== undefined)
      dataToUpdate.agenciaEnvio = dto.agenciaEnvio;
    if (dto.estadoEnvio !== undefined)
      dataToUpdate.estadoEnvio = dto.estadoEnvio;
    if (dto.numeroTracking !== undefined)
      dataToUpdate.numeroTracking = dto.numeroTracking;
    if (dto.repartidorId !== undefined)
      dataToUpdate.repartidorId = dto.repartidorId || null;
    if (dto.clienteDireccion !== undefined)
      dataToUpdate.clienteDireccion = dto.clienteDireccion;
    if (dto.clienteTelefono !== undefined)
      dataToUpdate.clienteTelefono = dto.clienteTelefono;
    if (dto.notasInternas !== undefined)
      dataToUpdate.notasInternas = dto.notasInternas;
    if (dto.usuarioConfirma !== undefined)
      dataToUpdate.vendedorId = dto.usuarioConfirma;
    if (dto.vendedorNombre !== undefined)
      dataToUpdate.vendedorNombre = dto.vendedorNombre;
    const pagoCompletoConfirmado =
      dto.montoPagado !== undefined &&
      Number(pedido.saldoPendiente) > 0.01 &&
      Number(dto.montoPagado) >= Number(pedido.total);

    if (dto.montoPagado !== undefined) {
      const montoPagado = Math.min(
        Math.max(Number(dto.montoPagado) || 0, 0),
        Number(pedido.total),
      );
      dataToUpdate.montoPagado = montoPagado;
      dataToUpdate.saldoPendiente = Math.max(
        Number(pedido.total) - montoPagado,
        0,
      );
    }

    if (dto.estado === 'CONFIRMADO' && !pedido.fechaConfirmacion) {
      dataToUpdate.fechaConfirmacion = new Date();
      dataToUpdate.usuarioConfirma = dto.usuarioConfirma;
    }

    const notas =
      [
        dto.estado
          ? `Estado comercial: ${estadoAnterior} -> ${dto.estado}`
          : null,
        dto.estadoEntrega ? `Entrega: ${dto.estadoEntrega}` : null,
        dto.estadoEnvio ? `Envío: ${dto.estadoEnvio}` : null,
        dto.agenciaEnvio ? `Agencia: ${dto.agenciaEnvio}` : null,
        dto.repartidorId !== undefined
          ? `Repartidor ID: ${dto.repartidorId || 'Sin asignar'}`
          : null,
        dto.numeroTracking ? `Tracking: ${dto.numeroTracking}` : null,
        dto.montoPagado !== undefined
          ? `Pagado: S/ ${Number(dto.montoPagado).toFixed(2)}`
          : null,
      ]
        .filter(Boolean)
        .join(' · ') || 'Pedido actualizado';

    // Reactivar un pedido cancelado que llevaba cupón le vuelve a consumir un
    // uso (cancelar lo había liberado): si ya no alcanza, no se reactiva.
    // Igual con las promociones de usos limitados que llevaba.
    const reactiva = estadoAnterior === 'CANCELADO' && estadoNuevo !== 'CANCELADO';
    const cuponesDelPedido: number[] = reactiva
      ? [...new Set((pedido.cuponIds?.length ? pedido.cuponIds : pedido.cuponId != null ? [pedido.cuponId] : []) as number[])].sort((a, b) => a - b)
      : [];
    const reactivaCupon = cuponesDelPedido.length > 0;
    const promosDelPedido: number[] = reactiva ? (pedido.promocionIds ?? []) : [];

    // Actualizar pedido y registrar en historial en una transacción
    const escribir = (db: Prisma.TransactionClient) => [
      db.pedidoTienda.update({
        where: { id: pedidoId },
        data: dataToUpdate,
        include: {
          sede: { select: { id: true, nombre: true } },
          items: {
            include: {
              producto: {
                select: {
                  codigo: true,
                  descripcion: true,
                  imagenUrl: true,
                },
              },
            },
          },
          repartidor: {
            select: {
              id: true,
              nombre: true,
              celular: true,
            },
          },
        },
      }),
      this.prisma.historialEstadoPedido.create({
        data: {
          pedidoId,
          estadoAnterior,
          estadoNuevo,
          usuarioId: dto.usuarioConfirma,
          notas,
        },
      }),
    ] as const;
    // Gift cards: cancelar devuelve a cada tarjeta lo que pagó; reactivar lo
    // vuelve a cobrar (si ya no alcanza, no se reactiva).
    const cancela = estadoAnterior !== 'CANCELADO' && estadoNuevo === 'CANCELADO';
    const mueveGiftCards = Number(pedido.montoGiftCard ?? 0) > 0 && (cancela || reactiva);
    // Puntos: cancelar devuelve los canjeados y quita los ganados; reactivar
    // vuelve a descontar los canjeados (los ganados vuelven al entregarse).
    const muevePuntos =
      !!pedido.clienteTiendaId &&
      (pedido.puntosCanjeados > 0 || pedido.puntosGanados > 0) &&
      (cancela || reactiva);
    const [pedidoActualizado] = reactivaCupon || promosDelPedido.length || mueveGiftCards || muevePuntos
      ? await this.prisma.$transaction(async (tx) => {
          if (mueveGiftCards && cancela) {
            await this.giftCards.devolverDePedido(tx, pedidoId, dto.usuarioConfirma);
          }
          if (muevePuntos && cancela) {
            await this.puntos.alCancelar(tx, pedido, dto.usuarioConfirma);
          }
          if (muevePuntos && reactiva) {
            const sinPuntos = await this.puntos.motivoParaReactivar(tx, pedido, dto.usuarioConfirma);
            if (sinPuntos) {
              throw new BadRequestException(`No se puede reactivar el pedido: ${sinPuntos}.`);
            }
          }
          if (mueveGiftCards && reactiva) {
            const sinSaldo = await this.giftCards.motivoParaReactivar(tx, pedido, dto.usuarioConfirma);
            if (sinSaldo) {
              throw new BadRequestException(`No se puede reactivar el pedido: ${sinSaldo}.`);
            }
          }
          let motivo: string | null = null;
          for (const cuponId of cuponesDelPedido) {
            motivo = await this.cupones.motivoParaReactivar(tx, empresaId, {
              cuponId,
              celular: pedido.clienteTelefono,
              documento: pedido.clienteDocumento,
            });
            if (motivo) break;
          }
          if (motivo) {
            throw new BadRequestException(
              `No se puede reactivar el pedido: su cupón ${pedido.cuponCodigo ?? ''} ya no tiene usos disponibles (${motivo}).`,
            );
          }
          const promoAgotada = promosDelPedido.length
            ? await this.promociones.motivoParaReactivar(tx, empresaId, promosDelPedido)
            : null;
          if (promoAgotada) {
            throw new BadRequestException(
              `No se puede reactivar el pedido: la promoción «${promoAgotada}» ya no tiene usos disponibles.`,
            );
          }
          const [actualizado, historial] = escribir(tx);
          return [await actualizado, await historial] as const;
        })
      : await this.prisma.$transaction([...escribir(this.prisma)]);

    // Entregado: el comprador con cuenta gana sus puntos (una sola vez).
    if (pedido.clienteTiendaId && pedidoEntregado(pedidoActualizado)) {
      void this.puntos.otorgarSinFallar(pedidoId, dto.usuarioConfirma);
    }

    const estadoEnvioCambia =
      dto.estadoEnvio && dto.estadoEnvio !== pedido.estadoEnvio;
    if (
      estadoEnvioCambia &&
      dto.estadoEnvio &&
      ESTADOS_ENVIO_NOTIFICABLES.has(dto.estadoEnvio)
    ) {
      this.notificarCambioEstadoEnvio(
        pedido.empresaId,
        dto.estadoEnvio,
        pedido.clienteTelefono,
        pedido.clienteNombre,
        pedido.codigoSeguimiento,
        (pedidoActualizado as any).repartidor?.nombre ?? null,
      ).catch((e) => this.logger.warn(`WA tienda fallido: ${e.message}`));
    }

    // WA: paquete en agencia (pendiente de pago)
    const llegoAAgencia =
      dto.estadoEntrega === 'EN_AGENCIA' &&
      pedido.estadoEntrega !== 'EN_AGENCIA';
    if (llegoAAgencia && pedido.clienteTelefono) {
      this.notificarEnAgencia(
        pedido.empresaId,
        pedido.clienteTelefono,
        pedido.clienteNombre,
        pedido.codigoSeguimiento,
        Number(pedido.saldoPendiente),
        pedido.agenciaEnvio ?? null,
      ).catch((e) => this.logger.warn(`WA agencia fallido: ${e.message}`));
    }

    // WA: pago completo confirmado
    if (pagoCompletoConfirmado && pedido.clienteTelefono) {
      this.notificarPagoCompleto(
        pedido.empresaId,
        pedido.clienteTelefono,
        pedido.clienteNombre,
        pedido.codigoSeguimiento,
      ).catch((e) =>
        this.logger.warn(`WA pago completo fallido: ${e.message}`),
      );
    }

    await this.syncDespachoByPedido(pedidoActualizado as any, dto);

    return pedidoActualizado;
  }

  private async syncDespachoByPedido(
    pedido: { comprobanteId?: number | null },
    dto: ActualizarEstadoPedidoDto,
  ) {
    if (!pedido.comprobanteId) return;
    const estadoDespacho = dto.estadoEnvio
      ? PEDIDO_ENVIO_TO_DESPACHO[dto.estadoEnvio]
      : dto.estadoEntrega
        ? PEDIDO_ENTREGA_TO_DESPACHO[dto.estadoEntrega]
        : null;
    if (!estadoDespacho) return;

    const envio = await this.prisma.envioDespacho.findUnique({
      where: { comprobanteId: pedido.comprobanteId },
      select: { estado: true, historial: true },
    });
    if (!envio || envio.estado === estadoDespacho) return;

    const historial = Array.isArray(envio.historial)
      ? (envio.historial as any[])
      : [];
    await this.prisma.envioDespacho.update({
      where: { comprobanteId: pedido.comprobanteId },
      data: {
        estado: estadoDespacho as any,
        historial: [
          ...historial,
          {
            estado: estadoDespacho,
            fecha: new Date().toISOString(),
            nota: 'Sincronizado desde pedido tienda',
          },
        ],
      },
    });
  }

  private async notificarCambioEstadoEnvio(
    empresaId: number,
    estadoEnvio: string,
    telefono: string,
    clienteNombre: string,
    pedidoRef: string,
    repartidorNombre: string | null,
  ): Promise<void> {
    if (!telefono) return;

    const [empresa, config] = await Promise.all([
      this.prisma.empresa.findUnique({
        where: { id: empresaId },
        select: { razonSocial: true },
      }),
      this.prisma.despachoMensajeTemplate.findUnique({ where: { empresaId } }),
    ]);

    const esEnCamino = ['EN_CAMINO', 'EN_REPARTO', 'ENVIADO'].includes(
      estadoEnvio,
    );
    const habilitado = esEnCamino
      ? (config?.notificarEnCamino ?? true)
      : (config?.notificarEntregado ?? true);
    if (!habilitado) return;

    const plantilla = esEnCamino
      ? (config?.mensajeEnCamino ?? MENSAJES_DEFAULT_TIENDA.EN_CAMINO)
      : (config?.mensajeEntregado ?? MENSAJES_DEFAULT_TIENDA.ENTREGADO);

    const mensaje = plantilla
      .replace(/\{\{nombre\}\}/g, clienteNombre ?? 'Cliente')
      .replace(/\{\{pedido\}\}/g, pedidoRef)
      .replace(/\{\{repartidor\}\}/g, repartidorNombre ?? 'Sin asignar')
      .replace(/\{\{empresa\}\}/g, empresa?.razonSocial ?? '');

    await this.whatsapp.enviarTexto(telefono, mensaje);
  }

  private async notificarEnAgencia(
    empresaId: number,
    telefono: string,
    clienteNombre: string,
    pedidoRef: string,
    saldo: number,
    agencia: string | null,
  ): Promise<void> {
    if (!telefono) return;
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { razonSocial: true },
    });
    const nombreAgencia =
      agencia && agencia !== 'RECOJO EN TIENDA' ? agencia : 'la agencia';
    const msg = `Hola ${clienteNombre}! 📦 Tu pedido ${pedidoRef} llegó a ${nombreAgencia}. Para que puedas retirarlo necesitamos confirmar el pago restante de S/ ${saldo.toFixed(2)}. Una vez confirmado te avisamos. — ${empresa?.razonSocial ?? ''}`;
    await this.whatsapp.enviarTexto(telefono, msg);
  }

  private async notificarPagoCompleto(
    empresaId: number,
    telefono: string,
    clienteNombre: string,
    pedidoRef: string,
  ): Promise<void> {
    if (!telefono) return;
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { razonSocial: true },
    });
    const msg = `Hola ${clienteNombre}! ✅ Tu pago fue confirmado. Ya puedes retirar tu pedido ${pedidoRef} de la agencia. ¡Gracias por tu compra! — ${empresa?.razonSocial ?? ''}`;
    await this.whatsapp.enviarTexto(telefono, msg);
  }

  // Métodos nuevos para configuración de envío
  async obtenerConfiguracionEnvio(empresaId: number) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: {
        costoEnvioFijo: true,
        envioGratisDesdeSoles: true,
        envioACoordinar: true,
        zonasEnvio: true,
        envioSoloZonas: true,
        minimoCompra: true,
        aceptaRecojo: true,
        aceptaEnvio: true,
        tiendaOcultarAgotados: true,
        direccionRecojo: true,
        tiempoPreparacionMin: true,
        couriersTienda: true,
      },
    });

    if (!empresa) {
      throw new NotFoundException('Empresa no encontrada');
    }

    return empresa;
  }

  async actualizarConfiguracionEnvio(empresaId: number, dto: any) {
    // La config de stock por sede solo entra por PATCH /tienda/config, que la
    // valida (sedes de la empresa y activas).
    //
    // Solo pasan los campos de envío. El cuerpo llega sin tipar y antes iba
    // casi entero a `empresa.update`: con esta ruta se podía escribir
    // cualquier columna de la empresa (plan, fecha de vencimiento, estado,
    // credenciales) con solo mandarla en la petición.
    const datos = soloCamposDeEnvio(dto);
    if (datos.zonasEnvio !== undefined) datos.zonasEnvio = validarZonasEnvio(datos.zonasEnvio);
    return this.prisma.empresa.update({
      where: { id: empresaId },
      data: datos,
      select: {
        costoEnvioFijo: true,
        envioGratisDesdeSoles: true,
        envioACoordinar: true,
        zonasEnvio: true,
        envioSoloZonas: true,
        minimoCompra: true,
        aceptaRecojo: true,
        aceptaEnvio: true,
        tiendaOcultarAgotados: true,
        direccionRecojo: true,
        tiempoPreparacionMin: true,
        couriersTienda: true,
      },
    });
  }

  // ==================== COMBOS ====================

  async obtenerCombosTienda(slug: string, sede?: unknown) {
    const { empresaId, ctx } = await this.contextoPublico(slug, sede);

    const combos = await this.prisma.combo.findMany({
      where: {
        empresaId,
        activo: true,
        OR: [{ fechaInicio: null }, { fechaInicio: { lte: new Date() } }],
        AND: [
          {
            OR: [{ fechaFin: null }, { fechaFin: { gte: new Date() } }],
          },
        ],
      },
      include: {
        items: {
          include: {
            producto: {
              select: {
                id: true,
                descripcion: true,
                imagenUrl: true,
                precioUnitario: true,
                stock: true,
                ...PRODUCTO_DE_KIT_EXTRA,
                categoria: {
                  select: {
                    id: true,
                    nombre: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { creadoEn: 'desc' },
    });

    return { code: 1, data: await this.combosConStockTienda(ctx, combos) };
  }

  /**
   * Combos con el stock de la tienda: `items[].producto.stock` pasa a ser el
   * de la sede/modo y cada combo trae `stockDisponible` y `vendible`.
   */
  private async combosConStockTienda<
    C extends { items: Array<{ productoId: number; cantidad: number; producto: any }> },
  >(ctx: ContextoStockTienda, combos: C[]) {
    const mapa = await this.stockTienda.cargar(
      ctx,
      combos.flatMap((c) => c.items.map((i) => i.productoId)),
    );
    return combos.map(resolverItemsDeKit).map((c) => {
      const st = stockDeCombo(ctx, c.items, mapa);
      return {
        ...c,
        stockDisponible: st.stock,
        vendible: st.vendible,
        items: c.items.map((i) => {
          const sp = stockTiendaDe(ctx, mapa.get(i.productoId));
          return {
            ...i,
            producto: i.producto
              ? { ...i.producto, stock: sp.stock, vendible: sp.vendible }
              : i.producto,
          };
        }),
      };
    });
  }

  async obtenerComboDetalle(slug: string, comboId: number, sede?: unknown) {
    const { empresaId, ctx } = await this.contextoPublico(slug, sede);

    const combo = await this.prisma.combo.findFirst({
      where: {
        id: comboId,
        empresaId,
      },
      include: {
        items: {
          include: {
            producto: {
              select: {
                id: true,
                descripcion: true,
                imagenUrl: true,
                precioUnitario: true,
                stock: true,
                ...PRODUCTO_DE_KIT_EXTRA,
                categoria: {
                  select: {
                    id: true,
                    nombre: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!combo) {
      throw new NotFoundException('Combo no encontrado');
    }

    const [conStock] = await this.combosConStockTienda(ctx, [combo]);
    return { code: 1, data: conStock };
  }

  async verificarStockCombo(slug: string, comboId: number, sede?: unknown) {
    const { empresaId, ctx } = await this.contextoPublico(slug, sede);

    const combo = await this.prisma.combo.findFirst({
      where: {
        id: comboId,
        empresaId,
      },
      select: { items: { select: { productoId: true, cantidad: true } } },
    });

    if (!combo) {
      throw new NotFoundException('Combo no encontrado');
    }

    // Stock de la tienda (sede/modo) de cada componente.
    const mapa = await this.stockTienda.cargar(
      ctx,
      combo.items.map((i) => i.productoId),
    );
    const st = stockDeCombo(ctx, combo.items, mapa);

    return {
      code: 1,
      data: {
        comboId,
        stockDisponible: st.stock,
        vendible: st.vendible,
      },
    };
  }

  /**
   * Revalida el carrito contra el stock de la tienda (al cambiar de sede en
   * modo CLIENTE, o antes de pagar). Misma regla que el pedido: lo pedido de
   * un mismo producto se suma entre líneas (y combos), en unidades base.
   * `disponible` ya considera "aceptar pedidos sin stock"; `motivo` dice por
   * qué no: NO_EXISTE, NO_VENDIBLE (oculto o no vendible en la sede) o
   * SIN_STOCK.
   */
  async disponibilidadCarrito(slug: string, dto: DisponibilidadCarritoDto) {
    const empresa = await this.prisma.empresa.findUnique({
      where: { slugTienda: slug },
      select: {
        id: true,
        tiendaVentaSinStock: true,
        tiendaStockModo: true,
        tiendaSedeId: true,
        tiendaSedesIds: true,
        tiendaOcultarAgotados: true,
        plan: { select: { tieneTienda: true } },
      },
    });
    if (!empresa || !empresa.plan?.tieneTienda) {
      throw new NotFoundException('Tienda no encontrada');
    }
    // Una sede mandada y no habilitada es un 400 (el carrito quedaría
    // validado contra otra sede sin que el comprador lo sepa); sin sede, la
    // de por defecto.
    const ctx = await this.stockTienda.contexto(empresa, dto.sedeId, {
      estricto: dto.sedeId != null,
    });
    const ventaSinStock = empresa.tiendaVentaSinStock === true;
    const items = dto.items ?? [];

    // Producto real de cada línea (variante si la hay) y combos.
    const idsLinea = items.flatMap((i) =>
      i.comboId ? [] : [i.productoId, i.varianteId].filter((v): v is number => !!v),
    );
    const comboIds = items.map((i) => i.comboId).filter((v): v is number => !!v);
    const codigosPresentacion = items
      .map((i) => i.presentacionCodigo)
      .filter((c): c is string => !!c);
    const [productos, combos, presentaciones] = await Promise.all([
      idsLinea.length
        ? this.prisma.producto.findMany({
            where: { id: { in: idsLinea }, empresaId: empresa.id, estado: 'ACTIVO' },
            select: { id: true, productoPadreId: true },
          })
        : ([] as Array<{ id: number; productoPadreId: number | null }>),
      comboIds.length
        ? this.prisma.combo.findMany({
            where: { id: { in: comboIds }, empresaId: empresa.id, activo: true },
            select: { id: true, items: { select: { productoId: true, cantidad: true } } },
          })
        : ([] as Array<{ id: number; items: Array<{ productoId: number; cantidad: number }> }>),
      codigosPresentacion.length
        ? this.prisma.productoCodigoBarras.findMany({
            where: { empresaId: empresa.id, codigo: { in: codigosPresentacion } },
            select: { codigo: true, productoId: true, unidadesPorPaquete: true },
          })
        : ([] as Array<{ codigo: string; productoId: number; unidadesPorPaquete: number | null }>),
    ]);
    const productoPorId = new Map(productos.map((p) => [p.id, p]));
    const comboPorId = new Map(combos.map((c) => [c.id, c]));

    type Linea =
      | { tipo: 'producto'; productoId: number; cantidad: number }
      | { tipo: 'combo'; componentes: Array<{ productoId: number; cantidad: number }>; cantidad: number }
      | { tipo: 'no-existe' };
    const lineas: Linea[] = items.map((i) => {
      if (i.comboId) {
        const combo = comboPorId.get(i.comboId);
        return combo && combo.items.length
          ? { tipo: 'combo', componentes: combo.items, cantidad: i.cantidad }
          : { tipo: 'no-existe' };
      }
      const base = i.productoId ? productoPorId.get(i.productoId) : undefined;
      if (!base) return { tipo: 'no-existe' };
      let productoId = base.id;
      if (i.varianteId && i.varianteId !== base.id) {
        const variante = productoPorId.get(i.varianteId);
        if (!variante || variante.productoPadreId !== base.id) return { tipo: 'no-existe' };
        productoId = variante.id;
      }
      let unidades = 1;
      if (i.presentacionCodigo) {
        const pres = presentaciones.find(
          (p) => p.codigo === i.presentacionCodigo && p.productoId === productoId,
        );
        if (!pres) return { tipo: 'no-existe' };
        unidades = Math.max(1, Number(pres.unidadesPorPaquete ?? 1));
      }
      return { tipo: 'producto', productoId, cantidad: i.cantidad * unidades };
    });

    const demanda = new Map<number, number>();
    const sumar = (id: number, n: number) => demanda.set(id, (demanda.get(id) ?? 0) + n);
    for (const l of lineas) {
      if (l.tipo === 'producto') sumar(l.productoId, l.cantidad);
      if (l.tipo === 'combo') {
        for (const c of l.componentes) sumar(c.productoId, l.cantidad * Number(c.cantidad || 1));
      }
    }
    const mapa = await this.stockTienda.cargar(ctx, [...demanda.keys()]);
    const alcanza = (id: number) =>
      ventaSinStock ||
      mapa.get(id)?.esServicio === true ||
      (demanda.get(id) ?? 0) <= stockTiendaDe(ctx, mapa.get(id)).stock;

    return {
      modo: ctx.modo,
      sedeId: ctx.sede?.id ?? null,
      ventaSinStock,
      items: items.map((i, idx) => {
        const l = lineas[idx];
        const eco = {
          productoId: i.productoId ?? null,
          varianteId: i.varianteId ?? null,
          comboId: i.comboId ?? null,
          cantidad: i.cantidad,
        };
        if (l.tipo === 'no-existe') {
          return { ...eco, stock: 0, disponible: false, motivo: 'NO_EXISTE' as const };
        }
        const st =
          l.tipo === 'combo'
            ? stockDeCombo(ctx, l.componentes, mapa)
            : stockTiendaDe(ctx, mapa.get(l.productoId));
        if (!st.visible || !st.vendible) {
          return { ...eco, stock: st.stock, disponible: false, motivo: 'NO_VENDIBLE' as const };
        }
        const ok =
          l.tipo === 'combo'
            ? l.componentes.every((c) => alcanza(c.productoId))
            : alcanza(l.productoId);
        return {
          ...eco,
          stock: st.stock,
          disponible: ok,
          motivo: ok ? null : ('SIN_STOCK' as const),
        };
      }),
    };
  }

  // ==================== PEDIDOS ====================

  async obtenerPedidoPorCodigo(codigoSeguimiento: string) {
    const pedido = await this.prisma.pedidoTienda.findUnique({
      where: { codigoSeguimiento },
      // Lista blanca (ver seguimiento-publico.ts): nada de documento, celular,
      // correo, dirección del cliente, notas internas ni datos de pago.
      select: {
        codigoSeguimiento: true,
        estado: true,
        estadoEntrega: true,
        estadoEnvio: true,
        tipoEntrega: true,
        creadoEn: true,
        actualizadoEn: true,
        clienteNombre: true,
        subtotal: true,
        igv: true,
        total: true,
        costoEnvio: true,
        descuentoCupon: true,
        cuponCodigo: true,
        cupon: { select: { tipo: true } },
        descuentoPromociones: true,
        montoGiftCard: true,
        puntosCanjeados: true,
        descuentoPuntos: true,
        puntosGanados: true,
        descuentoRecurrente: true,
        compraRecurrenteId: true,
        promocionesAplicadas: true,
        numeroTracking: true,
        agenciaEnvio: true,
        envioCourier: true,
        envioAgenciaNombre: true,
        comprobanteId: true,
        items: {
          select: {
            id: true,
            productoId: true,
            cantidad: true,
            precioUnit: true,
            subtotal: true,
            descuentoPromocion: true,
            esCombo: true,
            esPreventa: true,
            observacion: true,
            producto: { select: { descripcion: true, imagenUrl: true } },
          },
        },
        empresa: {
          select: {
            nombreComercial: true,
            razonSocial: true,
            whatsappTienda: true,
            direccionRecojo: true,
            horarioAtencion: true,
            envioACoordinar: true,
            costoEnvioFijo: true,
            envioGratisDesdeSoles: true,
            tiempoPreparacionMin: true,
          },
        },
        // Dónde recoger (pedido con sede).
        sede: { select: { nombre: true, direccion: true } },
        historialEstados: {
          orderBy: { creadoEn: 'asc' },
          select: {
            estadoAnterior: true,
            estadoNuevo: true,
            creadoEn: true,
            notas: true,
          },
        },
      },
    });

    if (!pedido) {
      throw new NotFoundException('Pedido no encontrado');
    }

    // Envío por agencia ya despachado: guía y si tiene clave (no la clave).
    const despacho =
      pedido.tipoEntrega === 'ENVIO' && pedido.comprobanteId
        ? await this.prisma.envioDespacho.findUnique({
            where: { comprobanteId: pedido.comprobanteId },
            select: {
              estado: true,
              transportista: true,
              agenciaDestino: true,
              nroOrden: true,
              codigoGuia: true,
              claveEnvio: true,
            },
          })
        : null;

    const publico = seguimientoPublico(pedido, despacho);
    // Firmar URLs de S3 para las imágenes de productos
    return {
      ...publico,
      items: await Promise.all(
        publico.items.map(async (item) => ({
          ...item,
          producto: item.producto
            ? {
                ...item.producto,
                imagenUrl: item.producto.imagenUrl
                  ? await this.signS3UrlIfNeeded(item.producto.imagenUrl)
                  : null,
              }
            : null,
        })),
      ),
    };
  }

  private async signS3UrlIfNeeded(url: string | null): Promise<string | null> {
    if (!url) return null;
    try {
      const idx = url.indexOf('amazonaws.com/');
      if (idx === -1) return url; // No es URL de S3, devolver tal cual
      const key = url.substring(idx + 'amazonaws.com/'.length);
      if (!key) return url;
      return (await this.s3.getSignedGetUrl(key, 3600)) || url;
    } catch (error) {
      console.error('Error signing S3 URL:', error);
      return url; // Fallback a URL original
    }
  }

  async obtenerHistorialEstados(empresaId: number, pedidoId: number) {
    const pedido = await this.prisma.pedidoTienda.findFirst({
      where: {
        id: pedidoId,
        empresaId,
      },
    });

    if (!pedido) {
      throw new NotFoundException('Pedido no encontrado');
    }

    return this.prisma.historialEstadoPedido.findMany({
      where: { pedidoId },
      orderBy: { creadoEn: 'asc' },
      include: {
        usuario: {
          select: {
            nombre: true,
          },
        },
      },
    });
  }
}

/**
 * Códigos de cupón del pedido: `cuponCodigos` (hasta dos) o el `cuponCodigo`
 * de siempre; normalizados, sin vacíos ni repetidos.
 */
export function codigosDelPedido(lista: unknown, uno: unknown): string[] {
  const crudos = Array.isArray(lista) && lista.length ? lista : uno != null ? [uno] : [];
  const salida: string[] = [];
  for (const c of crudos) {
    const n = normalizarCodigoCupon(c);
    if (n && !salida.includes(n)) salida.push(n);
  }
  return salida.slice(0, MAX_CUPONES_POR_PEDIDO);
}

/** Lo que el checkout ve de cada cupón: ni ids ni límites. */
function cuponPublico(c: Cotizacion['cupones'][number]) {
  return {
    codigo: c.resultado.valido && c.resultado.codigo ? c.resultado.codigo : (c.codigo ?? ''),
    valido: c.resultado.valido,
    aplicado: c.aplicado,
    ...(c.resultado.valido ? { tipo: c.resultado.tipo } : { motivo: c.resultado.motivo || MENSAJE_CUPON_NO_VALIDO }),
    descuento: c.descuento,
    envioGratis: c.envioGratis,
    ...(c.mensaje ? { mensaje: c.mensaje } : {}),
  };
}
