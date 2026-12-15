import type { PrismaClient } from '@prisma/client';

/**
 * La comisión se graba al emitir, así que marcar un producto "No paga
 * comisión" no tocaba lo ya vendido: el delivery seguía sumando en lo
 * pendiente de liquidar (ELEINN, 11-12). Al guardarlo marcado se quitan sus
 * comisiones PENDIENTES; lo ya pagado no se toca.
 */
export const quitarComisionesPendientesDelProducto = async (
  prisma: Pick<PrismaClient, 'comisionVendedor'>,
  productoId: number,
  empresaId: number,
): Promise<number> =>
  (
    await prisma.comisionVendedor.deleteMany({
      where: { productoId, empresaId, estado: 'PENDIENTE' },
    })
  ).count;
