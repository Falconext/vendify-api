import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  sedeIdParaListado,
  usuarioIdParaListado,
  UsuarioConAlcance,
} from '../common/utils/alcance-lectura';
import {
  CODIGOS_GRATUITOS,
  SELECT_VENTA,
  VentaDelProducto,
  ventaDelProducto,
  whereVentasDelProducto,
} from './historial-ventas-producto';

export interface ConsultaHistorialVentas {
  clienteId?: string | number;
  sedeId?: string | number;
  fechaInicio?: string;
  fechaFin?: string;
  page?: string | number;
  limit?: string | number;
}

const entero = (v: unknown): number | undefined => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

/**
 * Las ventas de un producto, para consultarlas desde el punto de venta (ver
 * historial-ventas-producto.ts para qué cuenta como venta).
 *
 * Alcance igual que el listado de comprobantes: quien no ve las ventas de
 * todos queda en su sede y en lo suyo; el dueño elige sede o
 * todas. Nunca se devuelve costo: es el precio que pagó el cliente.
 */
@Injectable()
export class HistorialVentasProductoService {
  constructor(private readonly prisma: PrismaService) {}

  /** El producto y, si es padre, sus variantes. Null si no es de la empresa. */
  async idsDelProducto(empresaId: number, productoId: number) {
    const producto = await this.prisma.producto.findFirst({
      where: { id: productoId, empresaId },
      select: {
        id: true,
        descripcion: true,
        variantes: { select: { id: true } },
      },
    });
    if (!producto) return null;
    return {
      producto,
      ids: [producto.id, ...(producto.variantes ?? []).map((v) => v.id)],
    };
  }

  async historial(
    user: UsuarioConAlcance & { empresaId: number },
    productoId: number,
    q: ConsultaHistorialVentas = {},
  ) {
    const encontrado = await this.idsDelProducto(user.empresaId, productoId);
    if (!encontrado) throw new NotFoundException('Producto no encontrado');
    const { producto, ids } = encontrado;

    const sedeId = sedeIdParaListado(user, q.sedeId);
    const sedeEsPrincipal = sedeId
      ? Boolean(
          await this.prisma.sede.findFirst({
            where: { id: sedeId, empresaId: user.empresaId, esPrincipal: true },
            select: { id: true },
          }),
        )
      : false;
    const clienteId = entero(q.clienteId);
    const base = {
      empresaId: user.empresaId,
      productoIds: ids,
      sedeId,
      sedeEsPrincipal,
      usuarioId: usuarioIdParaListado(user, undefined),
    };
    const where = whereVentasDelProducto({
      ...base,
      clienteId,
      fechaInicio: q.fechaInicio,
      fechaFin: q.fechaFin,
    });

    const limit = Math.min(entero(q.limit) ?? 10, 50);
    const page = entero(q.page) ?? 1;
    const orden = [
      { comprobante: { fechaEmision: 'desc' as const } },
      { id: 'desc' as const },
    ];

    const [filas, total] = await Promise.all([
      this.prisma.detalleComprobante.findMany({
        where,
        orderBy: orden,
        skip: (page - 1) * limit,
        take: limit,
        select: SELECT_VENTA,
      }),
      this.prisma.detalleComprobante.count({ where }),
    ]);
    const ventas = filas.map((d) => ventaDelProducto(d, producto.id));

    // "La última vez se lo dejaste a S/ X": la venta más reciente a ese
    // cliente, sin importar el rango de fechas elegido (sí la sede y el
    // alcance del usuario). Un obsequio (S/ 0) no es "a cuánto se lo dejé".
    let ultimaVenta: VentaDelProducto | null = null;
    if (clienteId) {
      const ultima = await this.prisma.detalleComprobante.findFirst({
        where: {
          ...whereVentasDelProducto({ ...base, clienteId }),
          tipAfeIgv: { notIn: CODIGOS_GRATUITOS },
        },
        orderBy: orden,
        select: SELECT_VENTA,
      });
      ultimaVenta = ultima ? ventaDelProducto(ultima, producto.id) : null;
    }

    return {
      producto: {
        id: producto.id,
        descripcion: producto.descripcion,
        conVariantes: ids.length > 1,
      },
      sedeId: sedeId ?? null,
      total,
      page,
      limit,
      ventas,
      ultimaVenta,
    };
  }
}
