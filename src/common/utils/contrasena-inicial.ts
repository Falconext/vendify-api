import { randomInt } from 'crypto';

// Sin 0/O, 1/l/I: se dicta por teléfono o WhatsApp.
const ALFABETO = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Contraseña inicial de un usuario nuevo cuando quien lo crea no escribe una.
 * Se devuelve una sola vez (`claveInicial`) para entregársela al dueño.
 */
export const contrasenaInicial = (largo = 10): string =>
  Array.from({ length: largo }, () => ALFABETO[randomInt(ALFABETO.length)]).join('');
