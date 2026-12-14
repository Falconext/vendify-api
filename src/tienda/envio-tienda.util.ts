type EnvioEmpresa = {
  costoEnvioFijo?: unknown;
  envioGratisDesdeSoles?: unknown;
  envioACoordinar?: boolean | null;
};

/**
 * Lo que se le cobra por envío a un pedido de la tienda. Si el negocio coordina
 * el envío aparte no se cobra aquí, aunque tenga un costo fijo guardado.
 */
export const costoEnvioDelPedido = (
  empresa: EnvioEmpresa,
  tipoEntrega: string,
  subtotal: number,
): number => {
  if (tipoEntrega !== 'ENVIO' || empresa.envioACoordinar) return 0;
  const umbral = Number(empresa.envioGratisDesdeSoles || 0);
  return umbral > 0 && subtotal >= umbral
    ? 0
    : Number(empresa.costoEnvioFijo || 0);
};

/**
 * Datos de envío que ve la tienda pública. Sin costo ni umbral, las plantillas
 * dejan de anunciar por su cuenta el costo o el "te falta para envío gratis".
 */
export const envioPublico = <T extends EnvioEmpresa>(empresa: T): T =>
  empresa.envioACoordinar
    ? ({ ...empresa, costoEnvioFijo: 0, envioGratisDesdeSoles: 0 } as T)
    : empresa;

/**
 * Lo único que la pantalla de envío puede cambiar en la empresa. Es la misma
 * lista que devuelve `obtenerConfiguracionEnvio`.
 */
export const CAMPOS_CONFIG_ENVIO = [
  'costoEnvioFijo',
  'envioGratisDesdeSoles',
  'envioACoordinar',
  'minimoCompra',
  'aceptaRecojo',
  'aceptaEnvio',
  'tiendaVentaSinStock',
  'tiendaOcultarAgotados',
  'direccionRecojo',
  'tiempoPreparacionMin',
  'couriersTienda',
] as const;

/** Del cuerpo de la petición quedan solo los campos de envío; el resto se descarta. */
export function soloCamposDeEnvio(dto: unknown): Record<string, any> {
  const origen = dto && typeof dto === 'object' ? (dto as Record<string, any>) : {};
  const datos: Record<string, any> = {};
  for (const campo of CAMPOS_CONFIG_ENVIO) {
    if (origen[campo] !== undefined) datos[campo] = origen[campo];
  }
  return datos;
}
