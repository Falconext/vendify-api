import { paqueteSugerido, type PaqueteSugerido } from './paquete-sugerido';

/**
 * Peso y medidas en los envíos (`Empresa.envioPesoMedidas`, opt-in).
 *
 * Con el interruptor apagado la empresa trabaja como antes de "Datos para
 * envío" (PUNTO FERRETERO 28-11): no se sugiere ningún paquete, el despacho
 * no se completa con datos de los productos y la guía de Shalom no lleva
 * medidas. Lo que el usuario escribe en el despacho (peso, tamaño) se respeta
 * igual. Encendido, todo sigue como hoy.
 */

interface PrismaEmpresa {
  empresa?: { findUnique?: (args: any) => Promise<any> };
}

/**
 * ¿La empresa usa peso y medidas en sus envíos? Una lectura por clave
 * primaria. Nunca lanza: si falla responde `false`, que es lo de siempre.
 */
export async function empresaConPesoMedidas(
  prisma: PrismaEmpresa,
  empresaId: number,
): Promise<boolean> {
  if (!(Number(empresaId) > 0) || typeof prisma?.empresa?.findUnique !== 'function') {
    return false;
  }
  try {
    const empresa = await prisma.empresa.findUnique({
      where: { id: Number(empresaId) },
      select: { envioPesoMedidas: true },
    });
    return empresa?.envioPesoMedidas === true;
  } catch {
    return false;
  }
}

/**
 * Respuesta de los endpoints de paquete sugerido con el interruptor apagado:
 * la misma forma, sin nada sugerido y sin leer productos.
 */
export function paqueteSinSugerencia(): PaqueteSugerido & { shalomTipoProducto: number | null } {
  return { ...paqueteSugerido([]), shalomTipoProducto: null };
}

/**
 * Medidas (cm) que van en la guía de Shalom: las tres o ninguna, y solo si la
 * empresa tiene el interruptor encendido. Apagado no va ninguna, como antes
 * de que el despacho las guardara.
 */
export function medidasParaGuiaShalom(
  activo: boolean | null | undefined,
  envio: { altoCm?: unknown; anchoCm?: unknown; largoCm?: unknown } | null | undefined,
): { alto: string; ancho: string; largo: string } | Record<string, never> {
  if (activo !== true) return {};
  const alto = Number(envio?.altoCm);
  const ancho = Number(envio?.anchoCm);
  const largo = Number(envio?.largoCm);
  if (!(alto > 0 && ancho > 0 && largo > 0)) return {};
  return { alto: String(alto), ancho: String(ancho), largo: String(largo) };
}
