/**
 * Dirección de entrega a domicilio: dirección, distrito, provincia y
 * referencia, ligadas al pedido y al cliente (PUNTO FERRETERO, 28-11).
 *
 * Tres reglas, todas puras para poder probarlas sin base:
 *
 *  - **Un solo campo para la dirección.** El formulario del panel escribe la
 *    dirección de domicilio en `agenciaDestino` (ahí vivía antes de que
 *    hubiera distinción); acá se copia a `direccionDestino` para que quien
 *    lee (rótulo, repartidor, guía) no tenga que adivinar en cuál está.
 *  - **Al cliente solo se le completa lo que no tiene.** Su `direccion` es la
 *    de SUNAT y no siempre es a dónde pidió el envío: nunca se pisa, salvo
 *    que el vendedor lo pida con "actualizar ficha".
 *  - **Un cliente genérico no guarda dirección.** "CLIENTES VARIOS" es de
 *    todos los que compran sin identificarse.
 */

const texto = (v: unknown): string => String(v ?? '').replace(/\s+/g, ' ').trim();

/** Un campo "vacío" incluye el guion que deja una importación sin dato. */
const vacio = (v: unknown): boolean => {
  const t = texto(v);
  return t === '' || t === '-';
};

const comparable = (v: unknown): string =>
  texto(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

/** Lo del envío que describe a dónde se entrega. */
export interface DireccionDeEnvio {
  tipoEnvio?: string | null;
  direccionDestino?: string | null;
  agenciaDestino?: string | null;
  distrito?: string | null;
  distritoUbigeo?: string | null;
  provincia?: string | null;
  departamento?: string | null;
  referencia?: string | null;
}

/** Lo de la ficha del cliente que describe dónde vive. */
export interface DireccionDeCliente {
  nombre?: string | null;
  nroDoc?: string | null;
  direccion?: string | null;
  distrito?: string | null;
  provincia?: string | null;
  departamento?: string | null;
  ubigeo?: string | null;
  referencia?: string | null;
}

/** Campos del DTO que cambian el destino: si no viene ninguno, no hay nada que ligar. */
export const CAMPOS_DIRECCION_ENVIO = [
  'tipoEnvio',
  'direccionDestino',
  'agenciaDestino',
  'distrito',
  'distritoUbigeo',
  'provincia',
  'departamento',
  'referencia',
] as const;

export const traeDireccion = (dto: Record<string, any> | null | undefined): boolean =>
  !!dto && CAMPOS_DIRECCION_ENVIO.some((c) => dto[c] !== undefined);

/**
 * El único que no guarda dirección es CLIENTES VARIOS. "WSP 9…" (alta solo
 * con WhatsApp) sí: es una persona real a la que le falta el nombre, y la
 * dirección a la que pidió es suya.
 */
export const clienteGuardaDireccion = (cliente: DireccionDeCliente | null | undefined): boolean =>
  !!cliente && !/^CLIENTES?\s+VARIOS$/i.test(texto(cliente.nombre));

/**
 * `direccionDestino` que corresponde guardar, o `undefined` si no hay que
 * tocarlo.
 *
 * Solo aplica a DOMICILIO: en AGENCIA `agenciaDestino` es el nombre de la
 * agencia y copiarlo dejaría "Shalom Cusco Centro" como dirección.
 *
 * `actual` es el despacho ya guardado (edición): el tipo puede no venir en el
 * DTO porque no cambió.
 */
export function direccionDestinoDomicilio(
  dto: DireccionDeEnvio,
  actual?: DireccionDeEnvio | null,
): string | undefined {
  const tipo = dto.tipoEnvio ?? actual?.tipoEnvio;
  if (tipo !== 'DOMICILIO') return undefined;
  // Lo mandaron explícito: se respeta tal cual.
  if (!vacio(dto.direccionDestino)) return undefined;
  if (vacio(dto.agenciaDestino)) return undefined;
  return texto(dto.agenciaDestino);
}

/**
 * La dirección de domicilio de un envío, esté en el campo que esté.
 *
 * Manda `agenciaDestino`, que es donde la escribe el formulario del panel: en
 * los despachos anteriores a esta regla `direccionDestino` podía ser la
 * dirección fiscal del cliente (se precargaba de su ficha al crear) y no a
 * dónde se pidió el envío. El enlace que llena el cliente guarda ahí
 * "dirección - distrito": el distrito se quita, que ya va en su campo.
 */
export const direccionDeDomicilio = (envio: DireccionDeEnvio): string => {
  const escrita = vacio(envio.agenciaDestino) ? '' : texto(envio.agenciaDestino);
  const distrito = texto(envio.distrito);
  const cola = ` - ${distrito}`;
  const sinDistrito =
    distrito && comparable(escrita).endsWith(comparable(cola)) ? escrita.slice(0, -cola.length).trim() : escrita;
  return sinDistrito || (vacio(envio.direccionDestino) ? '' : texto(envio.direccionDestino));
};

/** La referencia para llegar; en los despachos viejos vivía en `observaciones`. */
export const referenciaDeEnvio = (envio: {
  tipoEnvio?: string | null;
  referencia?: string | null;
  observaciones?: string | null;
}): string | null => {
  if (!vacio(envio.referencia)) return texto(envio.referencia);
  return vacio(envio.observaciones) ? null : texto(envio.observaciones);
};

/**
 * Qué se le escribe a la ficha del cliente a partir de un envío a domicilio.
 *
 * Devuelve solo las claves a actualizar; `{}` = no se toca nada.
 *
 * Sin `sobrescribir`: solo campos vacíos. El distrito, la provincia y la
 * referencia se completan únicamente si acompañan a la misma dirección (la
 * ficha no tenía dirección, o es la misma del envío): mezclar la dirección
 * fiscal con el distrito de otra entrega dejaría una ficha que no existe.
 *
 * Con `sobrescribir` ("actualizar ficha"): la dirección del envío reemplaza a
 * la de la ficha, menos en un cliente con RUC, cuya dirección es la fiscal que
 * sale en sus facturas.
 */
export function direccionParaFichaCliente(
  cliente: DireccionDeCliente | null | undefined,
  envio: DireccionDeEnvio,
  opciones: { sobrescribir?: boolean } = {},
): Partial<Record<'direccion' | 'distrito' | 'provincia' | 'departamento' | 'ubigeo' | 'referencia', string | null>> {
  if (!cliente || !clienteGuardaDireccion(cliente)) return {};
  if (envio.tipoEnvio !== 'DOMICILIO') return {};
  const direccion = direccionDeDomicilio(envio);
  if (!direccion) return {};

  const delEnvio = {
    direccion,
    distrito: texto(envio.distrito),
    provincia: texto(envio.provincia),
    departamento: texto(envio.departamento),
    ubigeo: /^\d{6}$/.test(texto(envio.distritoUbigeo)) ? texto(envio.distritoUbigeo) : '',
    referencia: texto(envio.referencia),
  };
  const campos = Object.keys(delEnvio) as (keyof typeof delEnvio)[];
  const cambios: Record<string, string | null> = {};

  const tieneRuc = /^\d{11}$/.test(String(cliente.nroDoc ?? '').replace(/\D/g, ''));
  if (opciones.sobrescribir && !tieneRuc) {
    const cambiaDireccion = comparable(cliente.direccion) !== comparable(direccion);
    for (const campo of campos) {
      const nuevo = delEnvio[campo];
      if (nuevo) {
        if (texto(cliente[campo]) !== nuevo) cambios[campo] = nuevo;
      } else if (cambiaDireccion && !vacio(cliente[campo])) {
        // Dirección nueva sin ese dato: el viejo era de la otra dirección.
        cambios[campo] = null;
      }
    }
    return cambios;
  }

  const mismaDireccion = vacio(cliente.direccion) || comparable(cliente.direccion) === comparable(direccion);
  if (!mismaDireccion) return {};
  for (const campo of campos) {
    if (vacio(cliente[campo]) && delEnvio[campo]) cambios[campo] = delEnvio[campo];
  }
  return cambios;
}

/** Lo que devuelve "última dirección" para precargar una entrega a domicilio. */
export interface UltimaDireccion {
  origen: 'ENVIO_ANTERIOR' | 'CLIENTE' | null;
  direccion: string | null;
  distrito: string | null;
  distritoUbigeo: string | null;
  provincia: string | null;
  departamento: string | null;
  referencia: string | null;
  coordenadas: string | null;
  celularDest: string | null;
  nombreDestinatario: string | null;
}

const SIN_DIRECCION: UltimaDireccion = {
  origen: null,
  direccion: null,
  distrito: null,
  distritoUbigeo: null,
  provincia: null,
  departamento: null,
  referencia: null,
  coordenadas: null,
  celularDest: null,
  nombreDestinatario: null,
};

const oNull = (v: unknown): string | null => (vacio(v) ? null : texto(v));

/**
 * De dónde sale la dirección para un envío nuevo: primero el último envío a
 * domicilio del cliente (es a dónde de verdad le llegó), si no su ficha.
 *
 * `envios` llega del más reciente al más viejo; se toma el primero que tenga
 * dirección (uno guardado a medias no sirve de precarga).
 */
export function elegirUltimaDireccion(
  cliente: (DireccionDeCliente & { telefono?: string | null }) | null | undefined,
  envios: Array<
    DireccionDeEnvio & {
      coordenadas?: string | null;
      celularDest?: string | null;
      nombreDestinatario?: string | null;
      observaciones?: string | null;
    }
  >,
): UltimaDireccion {
  if (!cliente || !clienteGuardaDireccion(cliente)) return { ...SIN_DIRECCION };

  const anterior = (envios ?? []).find((e) => e.tipoEnvio === 'DOMICILIO' && direccionDeDomicilio(e));
  if (anterior) {
    return {
      origen: 'ENVIO_ANTERIOR',
      direccion: direccionDeDomicilio(anterior),
      distrito: oNull(anterior.distrito),
      distritoUbigeo: oNull(anterior.distritoUbigeo),
      provincia: oNull(anterior.provincia),
      departamento: oNull(anterior.departamento),
      // Solo la columna nueva: `observaciones` del panel son indicaciones de
      // ese pedido ("después de las 2pm"), no cómo llegar.
      referencia: oNull(anterior.referencia),
      coordenadas: oNull(anterior.coordenadas),
      celularDest: oNull(anterior.celularDest),
      nombreDestinatario: oNull(anterior.nombreDestinatario),
    };
  }

  if (vacio(cliente.direccion)) return { ...SIN_DIRECCION };
  const celular = String(cliente.telefono ?? '').replace(/\D/g, '');
  const esWsp = /^WSP\s/i.test(texto(cliente.nombre));
  return {
    origen: 'CLIENTE',
    direccion: texto(cliente.direccion),
    distrito: oNull(cliente.distrito),
    distritoUbigeo: /^\d{6}$/.test(texto(cliente.ubigeo)) ? texto(cliente.ubigeo) : null,
    provincia: oNull(cliente.provincia),
    departamento: oNull(cliente.departamento),
    referencia: oNull(cliente.referencia),
    coordenadas: null,
    celularDest: /^9\d{8}$/.test(celular) ? celular : null,
    // "WSP 9…" no es un nombre para el motorizado.
    nombreDestinatario: esWsp ? null : oNull(cliente.nombre),
  };
}
