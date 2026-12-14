import { factorDeLinea } from './preventa-asignacion';
import { lineaPreventaAbierta } from './preventa-abierta';

/**
 * Lo apartado para preventas, visto desde quien calcula stock para vender.
 *
 * Todo esto es opt-in (`Empresa.preventaEnPedidos`). El interruptor se guarda
 * un minuto en memoria: la validación de stock corre en cada venta de TODAS las
 * empresas y no puede costarles una consulta más por algo que casi ninguna usa.
 * Para decidir si se ACEPTA una preventa nueva se lee siempre de la base
 * (`leerInterruptorPreventa`): ahí no vale un dato viejo.
 */
const TTL_MS = 60_000;
const cache = new Map<number, { activa: boolean; expira: number }>();

interface PrismaEmpresa {
  empresa?: { findUnique?: (args: any) => Promise<any> };
}

/** Lectura directa del interruptor (y refresca la memoria). */
export async function leerInterruptorPreventa(
  prisma: PrismaEmpresa,
  empresaId: number,
): Promise<boolean> {
  if (!(Number(empresaId) > 0) || typeof prisma?.empresa?.findUnique !== 'function') {
    return false;
  }
  const empresa = await prisma.empresa.findUnique({
    where: { id: Number(empresaId) },
    select: { preventaEnPedidos: true },
  });
  const activa = empresa?.preventaEnPedidos === true;
  cache.set(Number(empresaId), { activa, expira: Date.now() + TTL_MS });
  return activa;
}

/**
 * ¿La empresa usa preventas? Con memoria de un minuto. Nunca lanza: si la
 * lectura falla responde `false`, que es el comportamiento de siempre.
 */
export async function empresaConPreventa(
  prisma: PrismaEmpresa,
  empresaId: number,
): Promise<boolean> {
  const guardado = cache.get(Number(empresaId));
  if (guardado && guardado.expira > Date.now()) return guardado.activa;
  try {
    return await leerInterruptorPreventa(prisma, empresaId);
  } catch {
    return false;
  }
}

/** Al cambiar el interruptor (y en las pruebas). Sin id, borra todo. */
export function olvidarInterruptorPreventa(empresaId?: number) {
  if (empresaId == null) cache.clear();
  else cache.delete(Number(empresaId));
}

export interface AsignadoPreventa {
  /** Todo lo apartado para preventas abiertas, en unidades de stock. */
  total: number;
  /** De eso, lo que es del pedido `comprobantePropioId`. */
  propio: number;
}

export const claveProductoSede = (productoId: number, sedeId: number) =>
  `${productoId}:${sedeId}`;

/**
 * Lo apartado por producto y sede, en UNA consulta. Solo trae líneas con algo
 * asignado, que son pocas: hay un índice parcial sobre las líneas de preventa.
 */
export async function cargarAsignadoPreventa(
  prisma: { detalleComprobante: { findMany: (args: any) => Promise<any[]> } },
  params: {
    empresaId: number;
    productoIds: number[];
    sedeIds: number[];
    /** Pedido que se está convirtiendo en venta: lo suyo se le devuelve. */
    comprobantePropioId?: number | null;
  },
): Promise<Map<string, AsignadoPreventa>> {
  const mapa = new Map<string, AsignadoPreventa>();
  const productoIds = [...new Set(params.productoIds.filter((id) => Number(id) > 0))];
  const sedeIds = [...new Set(params.sedeIds.filter((id) => Number(id) > 0))];
  if (!productoIds.length || !sedeIds.length) return mapa;
  const base = lineaPreventaAbierta(params.empresaId);
  const lineas = await prisma.detalleComprobante.findMany({
    where: {
      ...base,
      productoId: { in: productoIds },
      cantidadAsignada: { gt: 0 },
      comprobante: { ...base.comprobante, sedeId: { in: sedeIds } },
    },
    select: {
      productoId: true,
      comprobanteId: true,
      cantidadAsignada: true,
      unidadesPorPaquete: true,
      comprobante: { select: { sedeId: true } },
    },
  });
  for (const l of lineas ?? []) {
    const sedeId = Number(l.comprobante?.sedeId);
    if (!(sedeId > 0) || l.productoId == null) continue;
    const clave = claveProductoSede(Number(l.productoId), sedeId);
    const unidades =
      Math.max(0, Number(l.cantidadAsignada) || 0) * factorDeLinea(l.unidadesPorPaquete);
    const actual = mapa.get(clave) ?? { total: 0, propio: 0 };
    actual.total += unidades;
    if (params.comprobantePropioId != null && l.comprobanteId === Number(params.comprobantePropioId)) {
      actual.propio += unidades;
    }
    mapa.set(clave, actual);
  }
  return mapa;
}

/**
 * Lo apartado para preventas por producto, para los listados que le muestran
 * stock al vendedor (catálogo del punto de venta): el POS tiene que comparar
 * contra lo LIBRE, no contra lo físico, o promete unidades que ya son de otro
 * pedido. Con `sedeId` solo cuenta esa sede; sin él, todas.
 *
 * Empresa sin preventas: devuelve un mapa vacío sin consultar nada más que el
 * interruptor en memoria.
 */
export async function cargarApartadoPorProducto(
  prisma: PrismaEmpresa & {
    detalleComprobante?: { findMany: (args: any) => Promise<any[]> };
  },
  params: { empresaId: number; productoIds: number[]; sedeId?: number | null },
): Promise<Map<number, number>> {
  const mapa = new Map<number, number>();
  const productoIds = [...new Set((params.productoIds ?? []).filter((id) => Number(id) > 0))];
  if (!productoIds.length || !prisma?.detalleComprobante) return mapa;
  if (!(await empresaConPreventa(prisma, params.empresaId))) return mapa;
  const base = lineaPreventaAbierta(params.empresaId);
  const sedeId = Number(params.sedeId) > 0 ? Number(params.sedeId) : null;
  const lineas = await prisma.detalleComprobante.findMany({
    where: {
      ...base,
      productoId: { in: productoIds },
      cantidadAsignada: { gt: 0 },
      comprobante: { ...base.comprobante, ...(sedeId ? { sedeId } : {}) },
    },
    select: { productoId: true, cantidadAsignada: true, unidadesPorPaquete: true },
  });
  for (const l of lineas ?? []) {
    if (l.productoId == null) continue;
    const unidades =
      Math.max(0, Number(l.cantidadAsignada) || 0) * factorDeLinea(l.unidadesPorPaquete);
    mapa.set(Number(l.productoId), (mapa.get(Number(l.productoId)) ?? 0) + unidades);
  }
  return mapa;
}
