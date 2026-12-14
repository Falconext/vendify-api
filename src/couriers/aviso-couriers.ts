import { Courier } from '../common/couriers/disponibilidad-courier';
import { EstadoSondeo } from '../common/couriers/sondeo-courier';

/** Días hacia atrás en que un despacho por el courier cuenta como "lo usa". */
export const DIAS_USO_COURIER = 60;

export interface CourierCaido {
  courier: Courier;
  desde: string | null;
}

/**
 * Qué couriers avisar a este negocio: solo los que están caídos Y que el
 * negocio usa. A una tienda que nunca despacha por Olva no se le asusta con
 * que Olva está caído.
 */
export function couriersParaAvisar(
  estados: Record<Courier, EstadoSondeo>,
  usa: Record<Courier, boolean>,
): CourierCaido[] {
  return (Object.keys(estados) as Courier[])
    .filter((c) => estados[c].caido && usa[c])
    .map((c) => ({ courier: c, desde: estados[c].desde?.toISOString() ?? null }));
}
