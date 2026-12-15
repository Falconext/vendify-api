/**
 * ¿Es hora de mandarle un WhatsApp al cliente?
 *
 * 27-11: con el rastreo de Shalom revisando cada 30 min, el aviso "ya llegó a
 * la agencia" le salió a un cliente a las 3:11 a. m. De noche molesta, se
 * pierde entre los chats y sube el riesgo de que reporten el número del
 * negocio. Los avisos AUTOMÁTICOS (rastreo de Shalom/Olva) que caen fuera de
 * este horario se guardan y salen desde las 8 a. m. Lo que el negocio cambia a
 * mano sale al toque: lo decidió él. Puro, para probarlo sin base.
 */

/** Hora de Lima (0-23) desde la que se avisa. */
export const HORA_INICIO_AVISOS = 8;
/** Hora de Lima (0-23) desde la que ya no se avisa. */
export const HORA_FIN_AVISOS = 21;

export function horaLima(ahora: Date): number {
  const hora = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Lima',
    hour: 'numeric',
    hourCycle: 'h23',
  }).format(ahora);
  return Number(hora) % 24;
}

export function esHorarioDeAvisos(ahora: Date = new Date()): boolean {
  const hora = horaLima(ahora);
  return hora >= HORA_INICIO_AVISOS && hora < HORA_FIN_AVISOS;
}
