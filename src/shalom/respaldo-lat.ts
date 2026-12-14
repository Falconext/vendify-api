/**
 * Cuándo una guía que Mathyu no pudo crear puede salir por .lat (30-11: Mathyu
 * respondía 500 a todo, hasta a la lista de agencias, y ninguna guía salía en
 * todo el día mientras .lat funcionaba).
 *
 * El riesgo de pasar a .lat es duplicar la guía: si Mathyu alcanzó a crearla
 * antes de fallar, habría dos. Por eso solo se pasa cuando las dos cosas dicen
 * que Mathyu está caído del todo:
 *  - la creación volvió con un 5xx (una respuesta, no un timeout: un timeout
 *    puede llegar con la guía ya creada en Shalom), y
 *  - una lectura aparte (agencias) también falla en ese momento.
 * Además la empresa necesita su instancia de .lat conectada.
 */
export function mathyuRespondioCaida(error: any): boolean {
  return typeof error?.mathyuStatus === 'number' && error.mathyuStatus >= 500 && Boolean(error?.courierCaido);
}

export function puedeSalirPorLat(error: any, sondeoFallo: boolean, instanciaLat: string | null | undefined): boolean {
  return Boolean(instanciaLat) && mathyuRespondioCaida(error) && sondeoFallo;
}

/**
 * .lat sin plan (06-12: responde 403 "El plan ha expirado" a todo). El negocio
 * ya no trabaja con .lat: esa respuesta es "no disponible", nunca un mensaje
 * para el usuario.
 */
export function esLatSinPlan(error: any): boolean {
  if (error?.latNoDisponible === true) return true;
  return error?.shalomStatus === 403 && /expir|plan[^.]*venc/i.test(String(error?.message ?? ''));
}

/** Error que lanza ShalomLatService cuando .lat no está disponible (sin plan o apagado). */
export function errorLatNoDisponible(): Error {
  const err: any = new Error('El respaldo de Shalom no está disponible');
  err.latNoDisponible = true;
  return err;
}

/**
 * Cuando Shalom no entrega el comprobante o el rótulo de una guía: dónde
 * bajarlo a mano. Mathyu solo entrega documentos de las guías que se crearon
 * con su API (con su oseId); las guías creadas a mano en pro.shalom.pe o por
 * .lat no los tienen por ahí.
 */
export function mensajeDocumentoNoDisponible(tipo: 'ticket' | 'label', orderNumber: string, orderCode: string): string {
  const doc = tipo === 'ticket' ? 'el comprobante' : 'el rótulo';
  const clave = orderCode ? ` y clave ${orderCode}` : '';
  return `Shalom no entregó ${doc} ahora. Descárgalo en pro.shalom.pe con la orden ${orderNumber}${clave}.`;
}
