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
