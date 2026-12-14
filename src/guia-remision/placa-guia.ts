/**
 * Placa del vehículo como la exige SUNAT en la guía de remisión.
 *
 * GRUPO PROGREMAX, guía T003-00000015 (10-12): SUNAT la rechazó dos veces con
 * el error 2567 "Numero de placa del vehículo - El dato ingresado no cumple con
 * el formato establecido" porque la placa iba como "F1P 946". SUNAT la quiere
 * solo con letras y números, sin espacios ni guiones, de 6 a 8 caracteres
 * (F1P946).
 *
 * La placa se limpia al guardar la guía y otra vez al armar el XML, para que
 * las guías guardadas antes con espacio también salgan bien al reenviarlas.
 * Vive aparte del servicio para poder probarse sin Prisma; el formulario
 * (pos-web) y la app tienen una copia igual.
 */

/** Placa que SUNAT acepta: 6 a 8 letras y números. */
export const PLACA_VALIDA = /^[A-Z0-9]{6,8}$/;

export const MENSAJE_PLACA_INVALIDA =
  'La placa debe tener de 6 a 8 letras y números, sin espacios ni guiones (ej. F1P946)';

/** "F1P 946" → "F1P946", "abc-123" → "ABC123". Vacío si no hay placa. */
export function normalizarPlaca(valor: unknown): string {
  if (valor === null || valor === undefined) return '';
  return String(valor)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export interface GuiaConPlacas {
  tipoGuia?: string | null;
  modoTransporte?: string | null;
  vehiculoM1oL?: boolean | null;
  datosTransportista?: boolean | null;
  vehiculoPlaca?: string | null;
  vehiculosSecundarios?: unknown;
}

/**
 * Si la placa va en el XML. Igual que SunatGuiaService: la GRE-T siempre la
 * lleva; la GRE-R solo en transporte privado (salvo M1/L) o en público con
 * "Datos del transportista". Si no va, una placa vieja mal escrita no estorba.
 */
export function placaVaEnXml(g: GuiaConPlacas): boolean {
  if (g.tipoGuia === 'TRANSPORTISTA') return true;
  if (g.modoTransporte === '02') return !g.vehiculoM1oL;
  return g.modoTransporte === '01' && !!g.datosTransportista;
}

/**
 * El mensaje de placa inválida si alguna placa que va a SUNAT (principal o
 * secundaria) no tiene 6 a 8 letras y números después de limpiarla; null si
 * están bien. Una placa vacía no se revisa aquí: si hace falta, la piden
 * datos-conductor.ts y reglas-sunat-guia.ts.
 */
export function errorPlacaGuia(g: GuiaConPlacas): string | null {
  if (!placaVaEnXml(g)) return null;
  const placas = [
    normalizarPlaca(g.vehiculoPlaca),
    ...(Array.isArray(g.vehiculosSecundarios) ? g.vehiculosSecundarios : []).map((v: any) =>
      normalizarPlaca(v?.placa),
    ),
  ].filter(Boolean);
  return placas.some((p) => !PLACA_VALIDA.test(p)) ? MENSAJE_PLACA_INVALIDA : null;
}
