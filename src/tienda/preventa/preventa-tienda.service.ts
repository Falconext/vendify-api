import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { WhatsAppService } from '../../whatsapp/whatsapp.service';
import { urlTienda } from '../retencion/tienda-de-slug';
import { funcionesDeEmpresa } from '../funciones-tienda';
import type { ActualizarPreventaDto, ListarPreventaDto } from './dto/preventa-tienda.dto';

const POR_PAGINA = 50;
/** Avisos por corrida del cron (WhatsApp tiene límites por número). */
const MAX_AVISOS_POR_CORRIDA = 200;

export const ultimos9 = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(-9);
const celularValido = (c: string) => c.length === 9 && c.startsWith('9');

/** Texto del aviso de stock. */
export function textoAvisoStock(p: { nombre?: string | null; producto: string; tienda: string; url: string | null }): string {
  const nombre = String(p.nombre ?? '').trim().split(/\s+/)[0];
  return [
    `¡Hola${nombre ? ` ${nombre}` : ''}! Ya llegó ${p.producto} a ${p.tienda}.`,
    p.url ? `Cómpralo aquí: ${p.url}` : '',
    'Te escribimos porque pediste que te avisáramos.',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Preventa y "avísame cuando llegue" (tienda/preventa). Función del plan
 * `tienePreventaTienda`.
 *
 * - Preventa: el producto se vende sin stock (el pedido marca esas líneas) y
 *   la tienda muestra cuándo llega.
 * - Avísame: el comprador deja su WhatsApp en un producto agotado; cada 15
 *   minutos se revisa qué productos volvieron a tener stock y se avisa una vez.
 */
@Injectable()
export class PreventaTiendaService {
  private readonly logger = new Logger(PreventaTiendaService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly whatsapp?: WhatsAppService,
  ) {}

  // ─── Tienda pública ──────────────────────────────────────────────────────

  /** Productos en preventa de la tienda (va en la ficha pública de la tienda). */
  async preventaPublica(empresaId: number) {
    if (!(await funcionesDeEmpresa(this.prisma, empresaId)).preventa) return [];
    const filas = await this.prisma.producto.findMany({
      where: { empresaId, preventaActiva: true, publicarEnTienda: true, estado: 'ACTIVO' },
      select: { id: true, preventaFechaLlegada: true, preventaNota: true, preventaCupo: true },
      take: 500,
    });
    const vendidos = await this.vendidosEnPreventa(filas.filter((p) => p.preventaCupo != null).map((p) => p.id));
    return filas.flatMap((p) => {
      const quedan = p.preventaCupo == null ? null : Math.max(0, p.preventaCupo - (vendidos.get(p.id) ?? 0));
      // Cupo lleno: deja de estar en preventa para la tienda (se ve agotado, con "avísame").
      if (quedan === 0) return [];
      return [{ productoId: p.id, fechaLlegada: p.preventaFechaLlegada, nota: p.preventaNota, quedan }];
    });
  }

  /** Unidades ya pedidas en preventa (pedidos no cancelados), por producto raíz (él y sus variantes). */
  async vendidosEnPreventa(raices: number[]): Promise<Map<number, number>> {
    if (!raices.length) return new Map();
    const filas = await this.prisma.$queryRaw<Array<{ raiz: number; unidades: unknown }>>`
      SELECT COALESCE(pr."productoPadreId", pr.id) AS raiz, SUM(i.cantidad) AS unidades
      FROM "ItemPedidoTienda" i
      JOIN "PedidoTienda" p ON p.id = i."pedidoId"
      JOIN "Producto" pr ON pr.id = i."productoId"
      WHERE i."esPreventa" = true AND p.estado <> 'CANCELADO'
        AND COALESCE(pr."productoPadreId", pr.id) IN (${Prisma.join(raices)})
      GROUP BY 1`;
    return new Map(filas.map((f) => [Number(f.raiz), Number(f.unidades ?? 0)]));
  }

  /**
   * El pedido no puede pasar el cupo de preventa (de él y sus variantes juntas).
   * `cantidades`: unidades pedidas por producto (línea).
   */
  async validarCupo(empresaId: number, cantidades: Map<number, number>, enPreventa: Set<number>) {
    const ids = [...cantidades.keys()].filter((id) => enPreventa.has(id));
    if (!ids.length) return;
    const productos = await this.prisma.producto.findMany({
      where: { id: { in: ids }, empresaId },
      select: { id: true, productoPadreId: true, descripcion: true, preventaCupo: true, productoPadre: { select: { descripcion: true, preventaCupo: true } } },
    });
    const pedido = new Map<number, { cupo: number; nombre: string; unidades: number }>();
    for (const p of productos) {
      const raiz = p.productoPadreId ?? p.id;
      const cupo = p.productoPadreId ? p.productoPadre?.preventaCupo : p.preventaCupo;
      if (cupo == null) continue;
      const actual = pedido.get(raiz) ?? { cupo, nombre: p.productoPadre?.descripcion ?? p.descripcion, unidades: 0 };
      actual.unidades += cantidades.get(p.id) ?? 0;
      pedido.set(raiz, actual);
    }
    if (!pedido.size) return;
    const vendidos = await this.vendidosEnPreventa([...pedido.keys()]);
    for (const [raiz, x] of pedido) {
      const quedan = Math.max(0, x.cupo - (vendidos.get(raiz) ?? 0));
      if (x.unidades > quedan) {
        throw new BadRequestException(
          quedan > 0
            ? `De ${x.nombre} quedan ${quedan} en preventa. Ajusta la cantidad.`
            : `Se agotó la preventa de ${x.nombre}.`,
        );
      }
    }
  }

  /**
   * Cuáles de estos productos (o sus padres) están en preventa: el pedido no
   * les exige stock. Sin la función del plan, ninguno.
   */
  async enPreventa(empresaId: number, productoIds: number[]): Promise<Set<number>> {
    if (!productoIds.length || !(await funcionesDeEmpresa(this.prisma, empresaId)).preventa) return new Set();
    const filas = await this.prisma.producto.findMany({
      where: {
        id: { in: productoIds },
        empresaId,
        OR: [{ preventaActiva: true }, { productoPadre: { preventaActiva: true } }],
      },
      select: { id: true },
    });
    return new Set(filas.map((f) => f.id));
  }

  /** "Avísame cuando llegue": guarda (o renueva) el pedido de aviso. */
  async avisame(empresaId: number, productoId: number, celularCrudo: unknown, nombre?: string | null) {
    if (!(await funcionesDeEmpresa(this.prisma, empresaId)).preventa) {
      throw new NotFoundException('Esta función no está disponible en esta tienda');
    }
    const celular = ultimos9(celularCrudo);
    if (!celularValido(celular)) throw new BadRequestException('Escribe tu celular (9 dígitos, empieza con 9).');
    const producto = await this.prisma.producto.findFirst({
      where: { id: productoId, empresaId, publicarEnTienda: true },
      select: { id: true },
    });
    if (!producto) throw new NotFoundException('Producto no encontrado');
    await this.prisma.avisoStockTienda.upsert({
      where: { productoId_celular: { productoId, celular } },
      create: { empresaId, productoId, celular, nombre: nombre?.trim().slice(0, 80) || null },
      // Pedirlo de nuevo (p. ej. se agotó otra vez) lo vuelve a poner en espera.
      update: { avisadoEn: null, ...(nombre?.trim() ? { nombre: nombre.trim().slice(0, 80) } : {}) },
    });
    return { ok: true };
  }

  // ─── Panel ───────────────────────────────────────────────────────────────

  async listar(empresaId: number, q: ListarPreventaDto = {}) {
    const busqueda = String(q.q ?? '').trim();
    const where: Prisma.ProductoWhereInput = {
      empresaId,
      productoPadreId: null,
      estado: 'ACTIVO',
      ...(busqueda
        ? { OR: [{ descripcion: { contains: busqueda, mode: 'insensitive' } }, { codigo: { contains: busqueda, mode: 'insensitive' } }] }
        : { OR: [{ preventaActiva: true }, { avisosStock: { some: { avisadoEn: null } } }] }),
    };
    const pagina = Math.max(1, Number(q.pagina) || 1);
    const [productos, total, avisosPendientes, enPreventa] = await Promise.all([
      this.prisma.producto.findMany({
        where,
        select: {
          id: true,
          codigo: true,
          descripcion: true,
          imagenUrl: true,
          stock: true,
          preventaActiva: true,
          preventaFechaLlegada: true,
          preventaNota: true,
          preventaCupo: true,
          _count: { select: { avisosStock: { where: { avisadoEn: null } } } },
        },
        orderBy: [{ preventaActiva: 'desc' }, { id: 'desc' }],
        skip: (pagina - 1) * POR_PAGINA,
        take: POR_PAGINA,
      }),
      this.prisma.producto.count({ where }),
      this.prisma.avisoStockTienda.count({ where: { empresaId, avisadoEn: null } }),
      this.prisma.producto.count({ where: { empresaId, preventaActiva: true } }),
    ]);
    const vendidos = await this.vendidosEnPreventa(productos.filter((p) => p.preventaActiva).map((p) => p.id));
    return {
      items: productos.map(({ _count, ...p }) => ({
        ...p,
        stock: Number(p.stock ?? 0),
        avisosPendientes: _count.avisosStock,
        vendidosPreventa: vendidos.get(p.id) ?? 0,
      })),
      total,
      pagina,
      porPagina: POR_PAGINA,
      resumen: { avisosPendientes, enPreventa },
    };
  }

  async actualizarPreventa(empresaId: number, productoId: number, dto: ActualizarPreventaDto) {
    const r = await this.prisma.producto.updateMany({
      where: { id: productoId, empresaId },
      data: {
        preventaActiva: dto.activa,
        ...(dto.fechaLlegada !== undefined ? { preventaFechaLlegada: dto.fechaLlegada ? new Date(`${dto.fechaLlegada}T12:00:00-05:00`) : null } : {}),
        ...(dto.nota !== undefined ? { preventaNota: dto.nota?.trim().slice(0, 120) || null } : {}),
        ...(dto.cupo !== undefined ? { preventaCupo: dto.cupo } : {}),
      },
    });
    if (!r.count) throw new NotFoundException('Producto no encontrado');
    return this.prisma.producto.findUniqueOrThrow({
      where: { id: productoId },
      select: { id: true, preventaActiva: true, preventaFechaLlegada: true, preventaNota: true, preventaCupo: true },
    });
  }

  async avisosDeProducto(empresaId: number, productoId: number) {
    return this.prisma.avisoStockTienda.findMany({
      where: { empresaId, productoId },
      orderBy: [{ avisadoEn: { sort: 'asc', nulls: 'first' } }, { id: 'desc' }],
      select: { id: true, celular: true, nombre: true, creadoEn: true, avisadoEn: true },
      take: 200,
    });
  }

  /** "Avisar ahora" desde el panel: solo si ya tiene stock. */
  async avisarAhora(empresaId: number, productoId: number) {
    if (!(await this.tieneStock(productoId))) {
      throw new BadRequestException('Este producto todavía no tiene stock: el aviso sale solo cuando llegue.');
    }
    const enviados = await this.avisarProducto(empresaId, productoId, MAX_AVISOS_POR_CORRIDA);
    return { enviados };
  }

  // ─── Avisos automáticos ──────────────────────────────────────────────────

  @Cron('*/15 * * * *', { name: 'avisos-stock-tienda', timeZone: 'America/Lima' })
  async procesarAvisos() {
    try {
      const grupos = await this.prisma.avisoStockTienda.groupBy({
        by: ['empresaId', 'productoId'],
        where: { avisadoEn: null },
        _count: { _all: true },
      });
      let restantes = MAX_AVISOS_POR_CORRIDA;
      for (const g of grupos) {
        if (restantes <= 0) break;
        if (!(await funcionesDeEmpresa(this.prisma, g.empresaId)).preventa) continue;
        if (!(await this.tieneStock(g.productoId))) continue;
        restantes -= await this.avisarProducto(g.empresaId, g.productoId, restantes);
      }
    } catch (e) {
      this.logger.warn(`Avisos de stock: ${(e as Error)?.message ?? e}`);
    }
  }

  /** ¿Tiene stock en alguna sede (él o alguna de sus variantes)? */
  async tieneStock(productoId: number): Promise<boolean> {
    const ids = [
      productoId,
      ...(await this.prisma.producto.findMany({ where: { productoPadreId: productoId }, select: { id: true } })).map((v) => v.id),
    ];
    const porSede = await this.prisma.productoStock.aggregate({ where: { productoId: { in: ids } }, _sum: { stock: true } });
    if (porSede._sum.stock != null) return Number(porSede._sum.stock) > 0;
    const global = await this.prisma.producto.aggregate({ where: { id: { in: ids } }, _sum: { stock: true } });
    return Number(global._sum.stock ?? 0) > 0;
  }

  private async avisarProducto(empresaId: number, productoId: number, max: number): Promise<number> {
    const [pendientes, producto, empresa] = await Promise.all([
      this.prisma.avisoStockTienda.findMany({ where: { productoId, avisadoEn: null }, take: max, orderBy: { id: 'asc' } }),
      this.prisma.producto.findUnique({ where: { id: productoId }, select: { descripcion: true } }),
      this.prisma.empresa.findUnique({
        where: { id: empresaId },
        select: { nombreComercial: true, razonSocial: true, slugTienda: true },
      }),
    ]);
    if (!pendientes.length || !producto || !empresa) return 0;
    const url = empresa.slugTienda ? urlTienda(empresa.slugTienda, `/producto/${productoId}`) : null;
    let enviados = 0;
    for (const a of pendientes) {
      // Se marca antes de enviar: si el envío falla no se reintenta en bucle.
      const r = await this.prisma.avisoStockTienda.updateMany({ where: { id: a.id, avisadoEn: null }, data: { avisadoEn: new Date() } });
      if (!r.count) continue;
      enviados++;
      if (!this.whatsapp) continue;
      const texto = textoAvisoStock({ nombre: a.nombre, producto: producto.descripcion, tienda: empresa.nombreComercial || empresa.razonSocial, url });
      await this.whatsapp.enviarTexto(a.celular, texto).catch((e) =>
        this.logger.warn(`Aviso de stock ${a.id} no enviado: ${(e as Error)?.message ?? e}`),
      );
    }
    return enviados;
  }
}
