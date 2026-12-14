/**
 * Shalom Pro a veces bloquea el ingreso automático a la cuenta del negocio con
 * su "verificación de seguridad" (01-12: ninguna guía salió en toda la mañana
 * y Mathyu respondía 4xx "Shalom Pro no aceptó el ingreso: Verificación de
 * seguridad fallida"). No es un dato mal puesto ni la contraseña: es Shalom, y
 * pasa solo. Como no se llegó a entrar, la guía no existe: se puede dejar
 * pendiente y reintentar sin riesgo de duplicarla.
 */
export function esBloqueoDeIngresoShalom(mensaje: string | null | undefined): boolean {
  return /verificaci[oó]n de seguridad/i.test(String(mensaje ?? ''));
}

const AVISO_CONEXION =
  'No pudimos generar la guía desde aquí en este momento (es un problema de nuestra conexión con Shalom, no de tus datos). Tu venta y tu despacho están guardados: créala en la web de Shalom y pega aquí el N° de orden.';

/**
 * El rechazo no es de Shalom sino del intermediario: el plan contratado, sus
 * cuentas o su saldo (02-12: "Tu plan permite 1 cuenta de Shalom Pro y en los
 * últimos 30 días ya conectaste 9 distintas…" le salió tal cual al negocio al
 * emitir una boleta). Eso lo arregla la plataforma, no el negocio: no se le
 * muestra.
 */
export function esLimiteDelIntermediario(mensaje: string | null | undefined): boolean {
  return /tu plan permite|plan plataforma|insufficient balance|no se pudo crear sesi[oó]n/i.test(String(mensaje ?? ''));
}

/**
 * El texto de Mathyu trae instrucciones para programadores ("vuelve a conectar
 * la cuenta con PUT /v1/shalom/pro/account"): al negocio se le dice dónde se
 * arregla en el panel.
 */
export function mensajeRechazoMathyu(mensaje: string | null | undefined): string {
  const texto = String(mensaje ?? '').trim();
  if (esLimiteDelIntermediario(texto)) return AVISO_CONEXION;
  const sinRuta = texto
    .replace(/\s*Si cambiaste la contraseña[^.]*\b(PUT|POST|GET|DELETE)\b[^.]*\/v1\/\S*/i, '')
    .replace(/\.{2,}/g, '.')
    .trim();
  if (/no acept[oó] el ingreso/i.test(texto)) {
    const base = sinRuta.replace(/\.$/, '');
    return `${base}. Si cambiaste tu contraseña de Shalom Pro, actualízala en Perfil → Shalom Pro.`;
  }
  return sinRuta || 'Shalom rechazó el envío sin indicar el motivo.';
}

const AVISO_BLOQUEO =
  'Shalom Pro no está aceptando el ingreso a tu cuenta en este momento (es un control de seguridad de Shalom, no tu contraseña). Tu cuenta sigue conectada: intenta de nuevo en unos minutos.';

/** El error ya es nuestro aviso de bloqueo pasajero (no hay nada que corregir en la cuenta). */
export function esAvisoDeBloqueo(mensaje: string | null | undefined): boolean {
  return String(mensaje ?? '') === AVISO_BLOQUEO;
}

/**
 * 401 del intermediario al abrir sesión en la cuenta Pro: con la API key de la
 * plataforma válida, lo que falló es el ingreso a Shalom, no la key. Decirle
 * al negocio "la API key no es válida" lo manda a buscar un problema que no
 * tiene.
 */
export function mensajeIngresoRechazado(detalle: string | null | undefined): string {
  const texto = String(detalle ?? '').trim();
  if (/api.?key/i.test(texto)) {
    return 'La API key de Shalom no es válida o no está configurada. Contacta al administrador.';
  }
  if (!texto || esBloqueoDeIngresoShalom(texto) || /unauthorized/i.test(texto)) {
    return AVISO_BLOQUEO;
  }
  return `Shalom Pro no aceptó el ingreso: ${texto.replace(/\.$/, '')}. Si cambiaste tu contraseña en Shalom, actualízala aquí.`;
}
