import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { funcionesDeEmpresa } from '../funciones-tienda';
import { diaLima, diasDelRango, limpiarEventos, normalizarOrigen, ORIGENES, rangoLima, rangoMesLima, tasa } from './analitica-tienda';

const TOP_PRODUCTOS = 15;
const num = (v: unknown) => Number(v ?? 0) || 0;

/**
 * Analítica de conversión de la tienda (tienda/analitica): embudo por
 * visitante único, por día, por canal y por dispositivo, y los productos que
 * más se ven, se agregan y se venden. Función del plan `tieneAnaliticaTienda`.
 */
@Injectable()
export class AnaliticaTiendaService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Eventos que manda el navegador. Se guardan en TODAS las tiendas, tenga o
   * no el plan la analítica (12-12): así quien sube a Empresarial ve su
   * historial desde el primer día y el panel de Negocio/Corporativo puede
   * mostrar las visitas del mes (ver `muestra`). El panel completo sigue
   * siendo de la función. El mismo paso de la misma sesión cuenta una sola
   * vez (clave única).
   */
  async registrar(slug: string, crudos: unknown) {
    const empresa = await this.prisma.empresa.findFirst({ where: { slugTienda: slug }, select: { id: true } });
    if (!empresa) throw new NotFoundException('Tienda no encontrada');
    let eventos = limpiarEventos(crudos);
    // Solo productos de esta tienda.
    const ids = [...new Set(eventos.map((e) => e.productoId).filter((x): x is number => x != null))];
    if (ids.length) {
      const propios = new Set(
        (await this.prisma.producto.findMany({ where: { id: { in: ids }, empresaId: empresa.id }, select: { id: true } })).map((p) => p.id),
      );
      eventos = eventos.filter((e) => e.productoId == null || propios.has(e.productoId));
    }
    if (!eventos.length) return { guardados: 0 };
    const r = await this.prisma.eventoTienda.createMany({
      data: eventos.map((e) => ({ empresaId: empresa.id, ...e })),
      skipDuplicates: true,
    });
    return { guardados: r.count };
  }

  /**
   * Lo que ve un plan sin la analítica: visitantes y pedidos del mes en curso
   * (Lima), para invitarlo a ver el embudo completo en Empresarial.
   */
  async muestra(empresaId: number, ahora = new Date()) {
    const { desde, hasta } = rangoMesLima(ahora);
    const [visitas, pedidos, funciones] = await Promise.all([
      this.prisma.$queryRaw<Array<{ n: bigint }>>`
        SELECT COUNT(DISTINCT "visitanteId") AS n FROM "EventoTienda"
        WHERE "empresaId" = ${empresaId} AND tipo = 'VISITA' AND "creadoEn" >= ${desde} AND "creadoEn" < ${hasta}`,
      this.prisma.$queryRaw<Array<{ n: bigint; ventas: unknown }>>`
        SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS ventas FROM "PedidoTienda"
        WHERE "empresaId" = ${empresaId} AND estado <> 'CANCELADO' AND "creadoEn" >= ${desde} AND "creadoEn" < ${hasta}`,
      funcionesDeEmpresa(this.prisma, empresaId),
    ]);
    return {
      mes: diaLima(desde).slice(0, 7),
      visitantes: num(visitas[0]?.n),
      pedidos: num(pedidos[0]?.n),
      ventas: Math.round(num(pedidos[0]?.ventas) * 100) / 100,
      tieneAnalitica: funciones.analitica,
    };
  }

  async resumen(empresaId: number, q: { desde?: string; hasta?: string } = {}, ahora = new Date()) {
    const { desde, hasta, dias } = rangoLima(q.desde, q.hasta, ahora);
    const enRango = Prisma.sql`"empresaId" = ${empresaId} AND "creadoEn" >= ${desde} AND "creadoEn" < ${hasta}`;
    const pedidosVivos = Prisma.sql`"empresaId" = ${empresaId} AND "creadoEn" >= ${desde} AND "creadoEn" < ${hasta} AND estado <> 'CANCELADO'`;

    const [porTipo, compras, visitasDia, pedidosDia, canalVisitas, canalPedidos, dispositivos, vistasProd, agregadosProd, ventasProd] =
      await Promise.all([
        this.prisma.$queryRaw<Array<{ tipo: string; n: bigint }>>`
          SELECT tipo::text AS tipo, COUNT(DISTINCT "visitanteId") AS n FROM "EventoTienda" WHERE ${enRango} GROUP BY tipo`,
        this.prisma.$queryRaw<Array<{ pedidos: bigint; ventas: unknown; compradores: bigint }>>`
          SELECT COUNT(*) AS pedidos, COALESCE(SUM(total), 0) AS ventas, COUNT(DISTINCT "visitanteId") AS compradores
          FROM "PedidoTienda" WHERE ${pedidosVivos}`,
        this.prisma.$queryRaw<Array<{ dia: string; n: bigint }>>`
          SELECT to_char("creadoEn" - interval '5 hours', 'YYYY-MM-DD') AS dia, COUNT(DISTINCT "visitanteId") AS n
          FROM "EventoTienda" WHERE ${enRango} AND tipo = 'VISITA' GROUP BY 1`,
        this.prisma.$queryRaw<Array<{ dia: string; pedidos: bigint; ventas: unknown }>>`
          SELECT to_char("creadoEn" - interval '5 hours', 'YYYY-MM-DD') AS dia, COUNT(*) AS pedidos, COALESCE(SUM(total), 0) AS ventas
          FROM "PedidoTienda" WHERE ${pedidosVivos} GROUP BY 1`,
        this.prisma.$queryRaw<Array<{ origen: string; n: bigint }>>`
          SELECT origen, COUNT(DISTINCT "visitanteId") AS n FROM "EventoTienda" WHERE ${enRango} AND tipo = 'VISITA' GROUP BY origen`,
        this.prisma.$queryRaw<Array<{ origen: string | null; pedidos: bigint; ventas: unknown }>>`
          SELECT "origenVisita" AS origen, COUNT(*) AS pedidos, COALESCE(SUM(total), 0) AS ventas
          FROM "PedidoTienda" WHERE ${pedidosVivos} GROUP BY "origenVisita"`,
        this.prisma.$queryRaw<Array<{ dispositivo: string; n: bigint }>>`
          SELECT dispositivo, COUNT(DISTINCT "visitanteId") AS n FROM "EventoTienda" WHERE ${enRango} AND tipo = 'VISITA' GROUP BY dispositivo`,
        this.prisma.$queryRaw<Array<{ productoId: number; n: bigint }>>`
          SELECT "productoId", COUNT(DISTINCT "visitanteId") AS n FROM "EventoTienda"
          WHERE ${enRango} AND tipo = 'VER_PRODUCTO' AND "productoId" IS NOT NULL GROUP BY "productoId"`,
        this.prisma.$queryRaw<Array<{ productoId: number; n: bigint }>>`
          SELECT "productoId", COUNT(DISTINCT "visitanteId") AS n FROM "EventoTienda"
          WHERE ${enRango} AND tipo = 'AGREGAR_CARRITO' AND "productoId" IS NOT NULL GROUP BY "productoId"`,
        this.prisma.$queryRaw<Array<{ productoId: number; unidades: unknown; ventas: unknown }>>`
          SELECT i."productoId", SUM(i.cantidad) AS unidades, SUM(i.subtotal - i."descuentoPromocion") AS ventas
          FROM "ItemPedidoTienda" i JOIN "PedidoTienda" p ON p.id = i."pedidoId"
          WHERE p."empresaId" = ${empresaId} AND p."creadoEn" >= ${desde} AND p."creadoEn" < ${hasta} AND p.estado <> 'CANCELADO'
          GROUP BY i."productoId"`,
      ]);

    const paso = (t: string) => num(porTipo.find((x) => x.tipo === t)?.n);
    const visitantes = paso('VISITA');
    const c = compras[0] ?? { pedidos: 0n, ventas: 0, compradores: 0n };
    const pedidos = num(c.pedidos);
    const ventas = Math.round(num(c.ventas) * 100) / 100;
    // Compradores medidos: pedidos con visitante (desde que se activó la analítica).
    const compradores = num(c.compradores);

    const embudo = [
      { paso: 'VISITA', etiqueta: 'Visitaron la tienda', personas: visitantes },
      { paso: 'VER_PRODUCTO', etiqueta: 'Vieron un producto', personas: paso('VER_PRODUCTO') },
      { paso: 'AGREGAR_CARRITO', etiqueta: 'Agregaron al carrito', personas: paso('AGREGAR_CARRITO') },
      { paso: 'INICIAR_CHECKOUT', etiqueta: 'Llegaron al checkout', personas: paso('INICIAR_CHECKOUT') },
      { paso: 'COMPRA', etiqueta: 'Compraron', personas: compradores },
    ].map((e) => ({ ...e, tasa: tasa(e.personas, visitantes) }));

    const visitasPorDia = new Map(visitasDia.map((d) => [d.dia, num(d.n)]));
    const pedidosPorDia = new Map(pedidosDia.map((d) => [d.dia, d]));
    const porDia = diasDelRango(desde, hasta).map((dia) => ({
      dia,
      visitantes: visitasPorDia.get(dia) ?? 0,
      pedidos: num(pedidosPorDia.get(dia)?.pedidos),
      ventas: Math.round(num(pedidosPorDia.get(dia)?.ventas) * 100) / 100,
    }));

    const canales = [...ORIGENES, 'sin_dato' as const]
      .map((origen) => {
        const v = num(canalVisitas.find((x) => normalizarOrigen(x.origen) === origen)?.n);
        const ped = canalPedidos.filter((x) => (x.origen == null ? 'sin_dato' : normalizarOrigen(x.origen)) === origen);
        const pedidosCanal = ped.reduce((s, x) => s + num(x.pedidos), 0);
        return {
          origen,
          visitantes: v,
          pedidos: pedidosCanal,
          ventas: Math.round(ped.reduce((s, x) => s + num(x.ventas), 0) * 100) / 100,
          conversion: tasa(pedidosCanal, v),
        };
      })
      .filter((x) => x.visitantes > 0 || x.pedidos > 0)
      .sort((a, b) => b.ventas - a.ventas || b.visitantes - a.visitantes);

    const idsProductos = [...new Set([...vistasProd, ...agregadosProd, ...ventasProd].map((x) => x.productoId))];
    const nombres = new Map(
      (idsProductos.length
        ? await this.prisma.producto.findMany({ where: { id: { in: idsProductos }, empresaId }, select: { id: true, descripcion: true, imagenUrl: true } })
        : []
      ).map((p) => [p.id, p]),
    );
    const productos = idsProductos
      .map((id) => {
        const vistas = num(vistasProd.find((x) => x.productoId === id)?.n);
        const vendido = ventasProd.find((x) => x.productoId === id);
        return {
          productoId: id,
          descripcion: nombres.get(id)?.descripcion ?? `Producto ${id}`,
          imagenUrl: nombres.get(id)?.imagenUrl ?? null,
          vistas,
          agregados: num(agregadosProd.find((x) => x.productoId === id)?.n),
          unidades: num(vendido?.unidades),
          ventas: Math.round(num(vendido?.ventas) * 100) / 100,
        };
      })
      .filter((p) => nombres.has(p.productoId))
      .sort((a, b) => b.ventas - a.ventas || b.vistas - a.vistas)
      .slice(0, TOP_PRODUCTOS);

    // El periodo anterior del mismo largo, para comparar (↑/↓ en los KPIs).
    const anterior = await this.kpisDe(empresaId, new Date(desde.getTime() - (hasta.getTime() - desde.getTime())), desde);

    return {
      rango: { desde: porDia[0]?.dia, hasta: porDia[porDia.length - 1]?.dia, dias },
      anterior,
      kpis: {
        visitantes,
        pedidos,
        ventas,
        ticketPromedio: pedidos ? Math.round((ventas / pedidos) * 100) / 100 : 0,
        conversion: tasa(compradores, visitantes),
        abandonoCarrito: tasa(Math.max(0, paso('AGREGAR_CARRITO') - compradores), paso('AGREGAR_CARRITO')),
      },
      embudo,
      porDia,
      canales,
      dispositivos: dispositivos.map((d) => ({ dispositivo: d.dispositivo, visitantes: num(d.n) })),
      productos,
    };
  }

  /** KPIs de un rango (para el periodo anterior). */
  private async kpisDe(empresaId: number, desde: Date, hasta: Date) {
    const [eventos, compras] = await Promise.all([
      this.prisma.$queryRaw<Array<{ visitantes: bigint; agregaron: bigint }>>`
        SELECT COUNT(DISTINCT "visitanteId") FILTER (WHERE tipo = 'VISITA') AS visitantes,
               COUNT(DISTINCT "visitanteId") FILTER (WHERE tipo = 'AGREGAR_CARRITO') AS agregaron
        FROM "EventoTienda" WHERE "empresaId" = ${empresaId} AND "creadoEn" >= ${desde} AND "creadoEn" < ${hasta}`,
      this.prisma.$queryRaw<Array<{ pedidos: bigint; ventas: unknown; compradores: bigint }>>`
        SELECT COUNT(*) AS pedidos, COALESCE(SUM(total), 0) AS ventas, COUNT(DISTINCT "visitanteId") AS compradores
        FROM "PedidoTienda" WHERE "empresaId" = ${empresaId} AND "creadoEn" >= ${desde} AND "creadoEn" < ${hasta} AND estado <> 'CANCELADO'`,
    ]);
    const visitantes = num(eventos[0]?.visitantes);
    const pedidos = num(compras[0]?.pedidos);
    const ventas = Math.round(num(compras[0]?.ventas) * 100) / 100;
    return {
      visitantes,
      pedidos,
      ventas,
      ticketPromedio: pedidos ? Math.round((ventas / pedidos) * 100) / 100 : 0,
      conversion: tasa(num(compras[0]?.compradores), visitantes),
    };
  }
}
