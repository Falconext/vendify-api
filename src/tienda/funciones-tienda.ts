import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../prisma/prisma.service';
import {
  planTieneFeature,
  type PlanConFeatures,
} from '../common/utils/plan-features';
import type { PlanFeatureKey } from '../plan/plan-feature-catalog';

/**
 * Funciones vendibles de la tienda virtual: interruptores del plan
 * (Sistema → Planes → Características). Todas nacen apagadas: sin fila en
 * `PlanFeature` la función no está.
 *
 * Se releen en cada petición (sin caché): encender o apagar una función en el
 * panel de planes surte efecto en la siguiente petición, sin redeploy ni
 * volver a iniciar sesión.
 *
 * Lo que ya se guardó en un pedido (promos y cupones aplicados) NO depende de
 * estas funciones: la nota, el POS y el detalle lo leen del pedido tal cual.
 */
export const CLAVE_FUNCION_TIENDA = {
  promociones: 'tienePromocionesTienda',
  cuponesAvanzados: 'tieneCuponesAvanzados',
  retencion: 'tieneRetencionTienda',
  portadaConfigurable: 'tienePortadaConfigurable',
  giftCards: 'tieneGiftCardsTienda',
  puntos: 'tienePuntosTienda',
  devoluciones: 'tieneDevolucionesTienda',
  preventa: 'tienePreventaTienda',
  analitica: 'tieneAnaliticaTienda',
  recurrentes: 'tieneComprasRecurrentesTienda',
} as const satisfies Record<string, PlanFeatureKey>;

export type FuncionTienda = keyof typeof CLAVE_FUNCION_TIENDA;
export type FuncionesTienda = Record<FuncionTienda, boolean>;

const NOMBRE_FUNCION: Record<FuncionTienda, string> = {
  promociones: 'promociones automáticas',
  cuponesAvanzados: 'cupones avanzados (lotes, dos cupones por pedido y reportes)',
  retencion: 'retención de clientes (cuenta del comprador, carritos abandonados y popup de bienvenida)',
  portadaConfigurable: 'portada configurable',
  giftCards: 'gift cards',
  puntos: 'puntos de fidelidad',
  devoluciones: 'devoluciones y cambios',
  preventa: 'preventa y avisos de stock',
  analitica: 'analítica de conversión',
  recurrentes: 'compras recurrentes',
};

/** Mensaje del 403 del panel cuando el plan no trae la función. */
export const mensajeSinFuncion = (f: FuncionTienda): string =>
  `Tu plan no incluye ${NOMBRE_FUNCION[f]}. Disponible en planes superiores.`;

/** Respuesta pública cuando la tienda no tiene la función (cuenta, carrito guardado, popup). */
export const MENSAJE_FUNCION_NO_DISPONIBLE = 'Esta función no está disponible en esta tienda';

export const SIN_FUNCIONES: Readonly<FuncionesTienda> = Object.freeze({
  promociones: false,
  cuponesAvanzados: false,
  retencion: false,
  portadaConfigurable: false,
  giftCards: false,
  puntos: false,
  devoluciones: false,
  preventa: false,
  analitica: false,
  recurrentes: false,
});

/** Las funciones del plan (sin plan, todas apagadas). */
export function funcionesDePlan(plan: PlanConFeatures): FuncionesTienda {
  return {
    promociones: planTieneFeature(plan, CLAVE_FUNCION_TIENDA.promociones),
    cuponesAvanzados: planTieneFeature(plan, CLAVE_FUNCION_TIENDA.cuponesAvanzados),
    retencion: planTieneFeature(plan, CLAVE_FUNCION_TIENDA.retencion),
    portadaConfigurable: planTieneFeature(plan, CLAVE_FUNCION_TIENDA.portadaConfigurable),
    giftCards: planTieneFeature(plan, CLAVE_FUNCION_TIENDA.giftCards),
    // Los puntos viven en la cuenta del comprador: sin retención no hay dónde.
    puntos:
      planTieneFeature(plan, CLAVE_FUNCION_TIENDA.puntos) &&
      planTieneFeature(plan, CLAVE_FUNCION_TIENDA.retencion),
    devoluciones: planTieneFeature(plan, CLAVE_FUNCION_TIENDA.devoluciones),
    preventa: planTieneFeature(plan, CLAVE_FUNCION_TIENDA.preventa),
    analitica: planTieneFeature(plan, CLAVE_FUNCION_TIENDA.analitica),
    // Las compras recurrentes son de la cuenta del comprador: sin retención no hay quién.
    recurrentes:
      planTieneFeature(plan, CLAVE_FUNCION_TIENDA.recurrentes) &&
      planTieneFeature(plan, CLAVE_FUNCION_TIENDA.retencion),
  };
}

/** Select de Prisma para leer las funciones junto con el plan. */
export const SELECT_FEATURES_PLAN = {
  features: { select: { featureKey: true, enabled: true } },
} as const;

/** Funciones del plan de la empresa (una consulta). */
export async function funcionesDeEmpresa(
  prisma: Pick<PrismaService, 'empresa'>,
  empresaId: number,
): Promise<FuncionesTienda> {
  if (!Number.isInteger(empresaId) || empresaId <= 0) return { ...SIN_FUNCIONES };
  const empresa = await prisma.empresa.findUnique({
    where: { id: empresaId },
    select: { plan: { select: SELECT_FEATURES_PLAN } },
  });
  return funcionesDePlan(empresa?.plan);
}

/**
 * Quita del diseño lo que pinta una función que el plan no trae: el orden de
 * secciones de la portada y el popup de bienvenida. Sin `secciones`, la
 * plantilla vuelve a su orden por defecto respetando las claves viejas de
 * ocultar; sin `popupBienvenida`, el popup no se monta.
 */
export function disenoSegunFunciones<T>(diseno: T, f: FuncionesTienda): T {
  if (!diseno || typeof diseno !== 'object' || Array.isArray(diseno)) return diseno;
  const limpio = { ...(diseno as Record<string, unknown>) };
  if (!f.portadaConfigurable) delete limpio.secciones;
  if (!f.retencion) delete limpio.popupBienvenida;
  return limpio as T;
}

/** Campos del diseño que solo se guardan con su función. */
const CAMPOS_DISENO_CON_FUNCION: Array<[string, FuncionTienda]> = [
  ['secciones', 'portadaConfigurable'],
  ['popupBienvenida', 'retencion'],
];

/**
 * Lo que el editor puede guardar en el diseño según el plan. Un guardado que
 * SOLO traía campos de una función que no está se rechaza (403 claro); si
 * venía mezclado con el resto del diseño, esos campos se descartan y lo demás
 * se guarda (lo que ya estaba guardado no se toca).
 */
export function camposDisenoPermitidos(
  campos: Record<string, unknown>,
  f: FuncionesTienda,
): Record<string, unknown> {
  const salida = { ...campos };
  let quitada: FuncionTienda | null = null;
  for (const [campo, funcion] of CAMPOS_DISENO_CON_FUNCION) {
    if (!f[funcion] && Object.prototype.hasOwnProperty.call(salida, campo)) {
      delete salida[campo];
      quitada ??= funcion;
    }
  }
  if (quitada && Object.keys(salida).length === 0) {
    throw new ForbiddenException(mensajeSinFuncion(quitada));
  }
  return salida;
}

/** 404 público cuando la tienda no tiene la función. */
export function exigirFuncionPublica(f: FuncionesTienda, funcion: FuncionTienda): void {
  if (!f[funcion]) throw new NotFoundException(MENSAJE_FUNCION_NO_DISPONIBLE);
}

// ── Guard del panel ─────────────────────────────────────────────────────────

const META_FUNCION = 'funcionTiendaRequerida';

/**
 * El endpoint del panel exige la función del plan. Va junto a
 * `@UseGuards(..., FuncionTiendaGuard)`; sin el decorador el guard deja pasar.
 */
export const RequiereFuncionTienda = (funcion: FuncionTienda) => SetMetadata(META_FUNCION, funcion);

@Injectable()
export class FuncionTiendaGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const funcion = this.reflector.getAllAndOverride<FuncionTienda | undefined>(META_FUNCION, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!funcion) return true;
    const { user } = context.switchToHttp().getRequest<{ user?: { empresaId?: unknown } }>();
    const funciones = await funcionesDeEmpresa(this.prisma, Number(user?.empresaId));
    if (!funciones[funcion]) throw new ForbiddenException(mensajeSinFuncion(funcion));
    return true;
  }
}
