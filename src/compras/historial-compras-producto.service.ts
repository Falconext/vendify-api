import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Una compra de un producto, como la ve el dueño desde el punto de venta. */
export interface CompraDelProducto {
  compraId: number;
  proveedor: string;
  proveedorDoc: string | null;
  documento: string;
  fecha: Date;
  cantidad: number;
  moneda: string;
  /** Lo que se pagó por unidad, sin IGV (así se guarda la compra). */
  precioSinIgv: number;
  /** Lo que se pagó por unidad, con IGV: total de la línea / cantidad. */
  precioConIgv: number;
  /** El mismo precio con IGV en soles (compras en dólares, con su TC). */
  precioConIgvSoles: number;
}

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** La línea de la compra pasada a lo que muestra el historial. Pura. */
export function compraDelProducto(d: {
  cantidad: unknown;
  precioUnitario: unknown;
  total: unknown;
  compra: {
    id: number;
    tipoDoc: string;
    serie: string;
    numero: string;
    fechaEmision: Date;
    moneda: string;
    tipoCambio: unknown;
    proveedor: { nombre: string; nroDoc: string | null } | null;
  };
}): CompraDelProducto {
  const cantidad = Number(d.cantidad) || 0;
  const sinIgv = Number(d.precioUnitario) || 0;
  const conIgv = cantidad > 0 ? Number(d.total) / cantidad : sinIgv;
  const usd = String(d.compra.moneda || 'PEN').toUpperCase() === 'USD';
  const tc = usd ? Number(d.compra.tipoCambio) || 1 : 1;
  return {
    compraId: d.compra.id,
    proveedor: d.compra.proveedor?.nombre ?? 'Sin proveedor',
    proveedorDoc: d.compra.proveedor?.nroDoc || null,
    documento: `${d.compra.serie}-${d.compra.numero}`,
    fecha: d.compra.fechaEmision,
    cantidad,
    moneda: usd ? 'USD' : 'PEN',
    precioSinIgv: r4(sinIgv),
    precioConIgv: r4(conIgv),
    precioConIgvSoles: r4(conIgv * tc),
  };
}

/**
 * El costo del producto y su margen contra el precio de venta.
 *
 * El costo que lleva el sistema (promedio del kardex; si no hay, el fijo; si
 * tampoco, la última compra) está SIN IGV y en soles, y el precio de venta
 * lleva IGV si el producto es gravado. Para que el margen compare lo mismo,
 * al costo se le suma el IGV del producto cuando es gravado.
 */
export function costoYMargen(
  producto: {
    precioUnitario: unknown;
    costoPromedio: unknown;
    costoFijo: unknown;
    tipoAfectacionIGV: string | null;
    igvPorcentaje: unknown;
  },
  ultima?: CompraDelProducto,
) {
  const precioVenta = Number(producto.precioUnitario) || 0;
  const ultimaSinIgvSoles = ultima
    ? ultima.precioSinIgv * (ultima.precioConIgv > 0 ? ultima.precioConIgvSoles / ultima.precioConIgv : 1)
    : 0;
  const sinIgv = Number(producto.costoPromedio) || Number(producto.costoFijo) || ultimaSinIgvSoles || 0;
  const gravado = String(producto.tipoAfectacionIGV ?? '10') === '10';
  const pct = Number(producto.igvPorcentaje) || 18;
  const conIgv = gravado ? sinIgv * (1 + pct / 100) : sinIgv;
  return {
    precioVenta,
    costoSinIgv: r4(sinIgv),
    costoConIgv: r4(conIgv),
    margenPorcentaje:
      precioVenta > 0 && conIgv > 0 ? Math.round(((precioVenta - conIgv) / precioVenta) * 1000) / 10 : null,
  };
}

/**
 * Las últimas compras de un producto, para consultarlas desde el punto de
 * venta sin ir a Inventario.
 *
 * Pedido de una ferretería (30-11): "cuando llega algún proveedor y quiero
 * ver el precio de compra, irse hasta inventario tarda un poquito más". Su
 * sistema anterior lo tenía en la misma tarjeta del producto.
 *
 * El costo es dato sensible: quien tiene "ocultar precio de costo" no lo ve,
 * con la misma regla que el inventario valorizado.
 */
@Injectable()
export class HistorialComprasProductoService {
  constructor(private readonly prisma: PrismaService) {}

  async historial(
    user: { empresaId: number; rol?: string; ocultarPrecioCosto?: boolean },
    productoId: number,
    limite = 20,
  ) {
    if (user.rol === 'USUARIO_EMPRESA' && user.ocultarPrecioCosto) {
      throw new ForbiddenException('No tienes permiso para ver costos.');
    }
    const producto = await this.prisma.producto.findFirst({
      where: { id: productoId, empresaId: user.empresaId },
      select: {
        id: true,
        descripcion: true,
        precioUnitario: true,
        costoPromedio: true,
        costoFijo: true,
        tipoAfectacionIGV: true,
        igvPorcentaje: true,
      },
    });
    if (!producto) throw new NotFoundException('Producto no encontrado');

    const detalles = await this.prisma.detalleCompra.findMany({
      where: {
        productoId,
        // Solo compras que valen: ni anuladas ni esperando aprobación.
        compra: { empresaId: user.empresaId, estado: 'REGISTRADO', esGasto: false },
      },
      orderBy: [{ compra: { fechaEmision: 'desc' } }, { id: 'desc' }],
      take: Math.min(Math.max(1, limite), 50),
      select: {
        cantidad: true,
        precioUnitario: true,
        total: true,
        compra: {
          select: {
            id: true,
            tipoDoc: true,
            serie: true,
            numero: true,
            fechaEmision: true,
            moneda: true,
            tipoCambio: true,
            proveedor: { select: { nombre: true, nroDoc: true } },
          },
        },
      },
    });

    const compras = detalles.map(compraDelProducto);
    return {
      producto: { id: producto.id, descripcion: producto.descripcion },
      ...costoYMargen(producto, compras[0]),
      compras,
    };
  }
}
