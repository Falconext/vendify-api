import axios from 'axios';
import type { SunatValidezResult } from './sunat-validez.client';

/**
 * Consulta de validez de un comprobante por apiperu.dev (POST /cpe).
 *
 * Es la misma consulta de SUNAT, pero con el token de apiperu que Krezka ya
 * usa para DNI/RUC (`RENIEC_TOKEN`): no hace falta que cada empresa genere sus
 * credenciales de API en SOL. Solo 23 empresas las tenían (23-11) y había 212
 * comprobantes "pendientes de conciliación" sin forma de verificarlos.
 * Cada consulta gasta una del plan de apiperu.
 *
 * Docs: https://docs.apiperu.dev/referencia/cpe/
 */
export const APIPERU_CPE_URL = 'https://api.apiperu.dev/cpe';

export interface ApiperuCpeInput {
  token: string;
  rucEmisor: string;
  /** Catálogo 01: '01' factura, '03' boleta, '07' NC, '08' ND. */
  codComprobante: string;
  serie: string;
  numero: number | string;
  /** AAAA-MM-DD */
  fechaEmision: string;
  total: number;
}

/** Error con el motivo en palabras del negocio y si vale reintentar. */
export class ApiperuCpeError extends Error {
  constructor(
    message: string,
    readonly reintentable: boolean,
  ) {
    super(message);
  }
}

/**
 * El código de estado del comprobante es el de SUNAT (0 no existe, 1 aceptado,
 * 2 anulado…); si no viene, se lee la descripción.
 */
export function estadoDeApiperu(
  codigo: unknown,
  descripcion: unknown,
): SunatValidezResult['estado'] {
  switch (String(codigo ?? '').trim()) {
    case '0':
      return 'NO_EXISTE';
    case '1':
      return 'ACEPTADO';
    case '2':
      return 'ANULADO';
  }
  const d = String(descripcion ?? '').toUpperCase();
  if (d.includes('NO EXISTE')) return 'NO_EXISTE';
  if (d.includes('ANULADO') || d.includes('BAJA')) return 'ANULADO';
  if (d.startsWith('ACEPTADO')) return 'ACEPTADO';
  return 'DESCONOCIDO';
}

export async function consultarCpeApiperu(
  input: ApiperuCpeInput,
  http: Pick<typeof axios, 'post'> = axios,
): Promise<SunatValidezResult> {
  const body = {
    ruc_emisor: input.rucEmisor,
    codigo_tipo_documento: input.codComprobante,
    serie_documento: input.serie,
    numero_documento: String(input.numero),
    fecha_de_emision: input.fechaEmision,
    total: Number(Number(input.total).toFixed(2)),
  };
  let res: { status: number; data: any };
  try {
    res = await http.post(APIPERU_CPE_URL, body, {
      headers: {
        Authorization: `Bearer ${input.token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      timeout: 20000,
      validateStatus: () => true,
    });
  } catch (e: any) {
    throw new ApiperuCpeError(`No se pudo conectar con apiperu: ${e?.message ?? e}`, true);
  }
  const data = res.data ?? {};
  if (res.status !== 200 || data.success === false || !data.data) {
    const mensaje = String(data.message || `apiperu respondió ${res.status}`);
    const reintentable = data.retryable === true || res.status >= 500 || res.status === 429;
    if (res.status === 401 || res.status === 403) {
      throw new ApiperuCpeError('El token de apiperu no es válido o no tiene consultas disponibles.', false);
    }
    throw new ApiperuCpeError(mensaje, reintentable);
  }
  const d = data.data;
  const estadoCp = d.comprobante_estado_codigo != null ? String(d.comprobante_estado_codigo) : null;
  return {
    estado: estadoDeApiperu(estadoCp, d.comprobante_estado_descripcion),
    estadoCp,
    estadoRuc: d.empresa_estado_descripcion != null ? String(d.empresa_estado_descripcion) : null,
    condDomiRuc: d.empresa_condicion_descripcion != null ? String(d.empresa_condicion_descripcion) : null,
    observaciones: Array.isArray(d.observaciones) ? d.observaciones.map(String) : [],
    raw: data,
  };
}
