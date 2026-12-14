import { ForbiddenException } from '@nestjs/common';

/**
 * Protección de datos de Shalom (PUNTO FERRETERO 27-11), marcada por usuario en
 * Usuarios ("Datos de Shalom protegidos"). Solo vale para USUARIO_EMPRESA: el
 * administrador no se limita. Con la marca, el asesor no ve la clave de retiro
 * y no cambia el número de orden, el código de orden ni el tipo de paquete.
 * La pantalla lo oculta; aquí se impide aunque llegue igual.
 */
interface UsuarioConDatosCourier {
  rol?: string;
  datosCourierProtegidos?: boolean;
}

export const MENSAJE_DATOS_COURIER_PROTEGIDOS =
  'Tu usuario no puede cambiar los datos de Shalom de este envío. Pídeselo al administrador.';

export function tieneDatosCourierProtegidos(user?: UsuarioConDatosCourier | null): boolean {
  return String(user?.rol ?? '').toUpperCase() === 'USUARIO_EMPRESA' && !!user?.datosCourierProtegidos;
}

/**
 * La clave de retiro con todos los nombres con los que viaja: el campo del
 * despacho y los que devuelven Shalom, Olva y el intermediario al crear la guía.
 */
const CAMPOS_CLAVE_RETIRO = new Set([
  'claveEnvio',
  'claveReemplazada',
  'clave_envio',
  'code_val',
  'securityCode',
  'securityPin',
  'shipmentCode',
  'pin',
]);

const esObjetoPlano = (v: unknown): v is Record<string, any> => {
  if (!v || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/**
 * Copia de una respuesta sin la clave de retiro (queda en null), a cualquier
 * profundidad: el despacho suelto, anidado en `envioDespacho` /
 * `despachoAgrupado`, o una lista. Fechas, Decimal y Buffer pasan tal cual.
 */
export function sinClaveRetiro<T>(valor: T): T {
  if (Array.isArray(valor)) return valor.map((v) => sinClaveRetiro(v)) as any;
  if (!esObjetoPlano(valor)) return valor;
  const copia: Record<string, any> = {};
  for (const [campo, v] of Object.entries(valor)) {
    if (CAMPOS_CLAVE_RETIRO.has(campo)) copia[campo] = null;
    // La guía pendiente guarda lo que se pidió al generarla, clave incluida.
    else if (campo === 'guiaPendienteDatos' && esObjetoPlano(v)) copia[campo] = sinClaveRetiro({ ...v, clave: undefined });
    else copia[campo] = sinClaveRetiro(v);
  }
  return copia as T;
}

/** `sinClaveRetiro` solo para el usuario con la marca; el resto recibe lo mismo de siempre. */
export function sinClaveRetiroPara<T>(user: UsuarioConDatosCourier | null | undefined, valor: T): T {
  return tieneDatosCourierProtegidos(user) ? sinClaveRetiro(valor) : valor;
}

/** La clave la pone el sistema o el administrador; el N° de orden y los códigos, el courier. */
const CAMPOS_QUE_NO_ESCRIBE = ['claveEnvio', 'nroOrden', 'claveOrden', 'codigoGuia'] as const;
/** El tipo de paquete se elige una vez, al coordinar el envío. */
const CAMPOS_TIPO_PAQUETE = ['shalomTipoProducto', 'shalomTamano', 'tipoMercaderia'] as const;

const vacio = (v: unknown) => v === null || v === undefined || v === 0 || String(v).trim() === '';

/**
 * Deja en el pedido solo lo que el usuario con la marca puede escribir. Los
 * campos se QUITAN (no se mandan en null): así el guardado no toca el valor
 * que ya tiene el despacho. `existente` = el despacho guardado, o null si se
 * está creando.
 */
export function protegerCamposCourier<T extends Record<string, any>>(
  user: UsuarioConDatosCourier | null | undefined,
  dto: T,
  existente?: Partial<Record<(typeof CAMPOS_TIPO_PAQUETE)[number], unknown>> | null,
): T {
  if (!tieneDatosCourierProtegidos(user) || !dto) return dto;
  for (const campo of CAMPOS_QUE_NO_ESCRIBE) delete (dto as any)[campo];
  for (const campo of CAMPOS_TIPO_PAQUETE) {
    if (!vacio(existente?.[campo])) delete (dto as any)[campo];
  }
  return dto;
}

/**
 * Un envío que ya tiene guía no se regenera, no se anula ni se elimina con la
 * marca: sería cambiarle el número de orden, el código y la clave.
 */
export function exigirPuedeCambiarGuia(
  user: UsuarioConDatosCourier | null | undefined,
  envio?: { nroOrden?: string | null; claveOrden?: string | null; codigoGuia?: string | null } | null,
) {
  if (!tieneDatosCourierProtegidos(user)) return;
  if (vacio(envio?.nroOrden) && vacio(envio?.claveOrden) && vacio(envio?.codigoGuia)) return;
  throw new ForbiddenException(MENSAJE_DATOS_COURIER_PROTEGIDOS);
}
