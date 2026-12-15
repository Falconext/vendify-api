import axios from 'axios';

/**
 * Consulta de Carnet de Extranjería por json.pe (POST /api/ce).
 *
 * apiperu (DNI/RUC) no tiene carnet de extranjería: el modal de cliente decía
 * "se registra manualmente". Pedido 24-11 (PUNTO FERRETERO, CE 006922826).
 * Token en `JSONPE_TOKEN`; 1 crédito por consulta.
 *
 * Docs: https://docs.json.pe/api-consulta/endpoint/ce
 */
export const JSONPE_CE_URL = 'https://api.json.pe/api/ce';

export interface CarnetExtranjeria {
  numero: string;
  nombres: string;
  apellido_paterno: string;
  apellido_materno: string;
  /** Apellidos y nombres, como el nombre_completo del DNI. */
  nombre_completo: string;
}

export class JsonpeError extends Error {
  constructor(
    message: string,
    readonly noEncontrado = false,
  ) {
    super(message);
  }
}

export async function consultarCarnetExtranjeria(
  numero: string,
  token: string,
  http: Pick<typeof axios, 'post'> = axios,
): Promise<CarnetExtranjeria> {
  let res: { status: number; data: any };
  try {
    res = await http.post(
      JSONPE_CE_URL,
      { ce: numero },
      {
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        timeout: 15000,
        validateStatus: () => true,
      },
    );
  } catch (e: any) {
    throw new JsonpeError(`No se pudo consultar el carnet: ${e?.message ?? e}`);
  }
  const d = res.data?.data;
  if (res.status === 200 && res.data?.success && d) {
    const limpio = (v: unknown) => String(v ?? '').trim();
    const nombres = limpio(d.nombres);
    const paterno = limpio(d.apellido_paterno);
    const materno = limpio(d.apellido_materno);
    return {
      numero: limpio(d.numero) || numero,
      nombres,
      apellido_paterno: paterno,
      apellido_materno: materno,
      nombre_completo: [paterno, materno, nombres].filter(Boolean).join(' '),
    };
  }
  if (res.status === 404) {
    throw new JsonpeError('No se encontró ese carnet de extranjería: escribe el nombre a mano.', true);
  }
  if (res.status === 401 || res.status === 403) {
    throw new JsonpeError('La consulta de carnet no está disponible ahora (token de json.pe).');
  }
  throw new JsonpeError(res.data?.message || `json.pe respondió ${res.status}`);
}
