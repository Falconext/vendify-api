import type { Courier } from './disponibilidad-courier';

/**
 * Guía pendiente: el courier no respondió al generarla. Se reintenta sola cada
 * 10 minutos hasta 12 veces (~2 h); después se avisa para hacerla a mano.
 */
export const INTERVALO_REINTENTO_MIN = 10;
export const MAX_INTENTOS_GUIA = 12;

export function proximoIntento(ahora = new Date()): Date {
  return new Date(ahora.getTime() + INTERVALO_REINTENTO_MIN * 60_000);
}

/** Datos para marcar el despacho como pendiente (primer fallo). */
export function marcarPendiente(courier: Courier, datos: unknown, error: string, ahora = new Date()) {
  return {
    guiaPendiente: true,
    guiaPendienteCourier: courier,
    guiaPendienteDatos: (datos ?? {}) as any,
    guiaIntentos: 0,
    guiaProximoIntento: proximoIntento(ahora),
    guiaUltimoError: error.slice(0, 500),
  };
}

export const limpiarPendiente = {
  guiaPendiente: false,
  guiaProximoIntento: null,
  guiaUltimoError: null,
};

export type ResultadoReintento = 'generada' | 'caido' | 'rechazada';

/** Qué hacer tras un reintento automático. */
export function trasReintento(resultado: ResultadoReintento, intentosPrevios: number, error = '', ahora = new Date()) {
  const intentos = intentosPrevios + 1;
  if (resultado === 'generada') return { data: { ...limpiarPendiente, guiaIntentos: intentos }, aviso: 'generada' as const };
  if (resultado === 'rechazada') return { data: { ...limpiarPendiente, guiaIntentos: intentos, guiaUltimoError: error.slice(0, 500) }, aviso: 'rechazada' as const };
  if (intentos >= MAX_INTENTOS_GUIA) {
    return { data: { ...limpiarPendiente, guiaIntentos: intentos, guiaUltimoError: error.slice(0, 500) }, aviso: 'agotada' as const };
  }
  return { data: { guiaIntentos: intentos, guiaProximoIntento: proximoIntento(ahora), guiaUltimoError: error.slice(0, 500) }, aviso: null };
}
