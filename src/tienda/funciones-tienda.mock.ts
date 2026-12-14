import { CLAVE_FUNCION_TIENDA, type FuncionTienda } from './funciones-tienda';

/**
 * Plan de pruebas con las funciones vendibles de la tienda pedidas (por
 * defecto, todas). Forma cruda de Prisma: `features: [{ featureKey, enabled }]`.
 */
export function planConFunciones(
  funciones: FuncionTienda[] = Object.keys(CLAVE_FUNCION_TIENDA) as FuncionTienda[],
  extra: Record<string, unknown> = { tieneTienda: true },
) {
  return {
    ...extra,
    features: funciones.map((f) => ({ featureKey: CLAVE_FUNCION_TIENDA[f], enabled: true })),
  };
}
