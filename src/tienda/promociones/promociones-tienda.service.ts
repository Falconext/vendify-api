import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { fechaLima, finDelDiaLima, inicioDelDiaLima, redondear2 } from '../cupones/cupon-tienda';
import {
  etiquetaPromocion,
  promocionVigente,
  type PromocionAplicada,
  type PromocionParaEvaluar,
  type UsosPromociones,
} from './promocion-tienda';
import type { GuardarPromocionTiendaDto } from './dto/promocion-tienda.dto';
import {
  csvReporte,
  metricas,
  rangoReporte,
  serieCompleta,
  type CanalReporte,
  type FilaAgregada,
} from '../reporte-descuentos';

/** Cliente de Prisma o la transacción en curso. */
type Db = Pick<PrismaService, 'promocionTienda' | 'pedidoTienda' | 'producto' | 'categoria' | '$queryRaw'>;

/** La promo se agotó o se apagó entre la cotización y el pedido. */
export class PromocionNoDisponibleException extends BadRequestException {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = 'PromocionNoDisponible';
  }
}

const ESTADO_CANCELADO = 'CANCELADO';

/**
 * Promociones automáticas de la tienda: CRUD del panel, las vigentes para el
 * motor (promocion-tienda.ts) y el control de usos máximos.
 *
 * Un uso es un pedido no cancelado que llevó la promo (`PedidoTienda.
 * promocionIds`). Como en los cupones, el pedido se inserta en una
 * transacción que bloquea la fila de cada promo con tope (`FOR UPDATE`, en
 * orden de id para no cruzarse con otra transacción) y recuenta antes.
 */
@Injectable()
export class PromocionesTiendaService {
  constructor(private readonly prisma: PrismaService) {}

  // ==================== PANEL ====================

  async listar(empresaId: number) {
    const promos = await this.prisma.promocionTienda.findMany({
      where: { empresaId },
      orderBy: [{ activo: 'desc' }, { prioridad: 'desc' }, { creadoEn: 'desc' }],
    });
    if (!promos.length) return [];
    const resumen = await this.usosYDescuento(empresaId);
    return promos.map((p) => this.paraPanel(p, resumen.get(p.id)));
  }

  async obtener(empresaId: number, id: number) {
    const promo = await this.prisma.promocionTienda.findFirst({ where: { id, empresaId } });
    if (!promo) throw new NotFoundException('Promoción no encontrada');
    return this.paraPanel(promo, (await this.usosYDescuento(empresaId)).get(id));
  }

  async crear(empresaId: number, dto: GuardarPromocionTiendaDto) {
    const data = await this.datosValidados(empresaId, dto);
    const creada = await this.prisma.promocionTienda.create({ data: { ...data, empresaId } });
    return this.paraPanel(creada, undefined);
  }

  async actualizar(empresaId: number, id: number, dto: GuardarPromocionTiendaDto) {
    const actual = await this.prisma.promocionTienda.findFirst({ where: { id, empresaId }, select: { id: true } });
    if (!actual) throw new NotFoundException('Promoción no encontrada');
    const data = await this.datosValidados(empresaId, dto);
    const editada = await this.prisma.promocionTienda.update({ where: { id }, data });
    return this.paraPanel(editada, undefined);
  }

  async cambiarEstado(empresaId: number, id: number, activo: boolean) {
    const actual = await this.prisma.promocionTienda.findFirst({ where: { id, empresaId }, select: { id: true } });
    if (!actual) throw new NotFoundException('Promoción no encontrada');
    const editada = await this.prisma.promocionTienda.update({ where: { id }, data: { activo } });
    return this.paraPanel(editada, undefined);
  }

  /** Solo se borra una promo sin pedidos: con historial se desactiva. */
  async eliminar(empresaId: number, id: number) {
    const actual = await this.prisma.promocionTienda.findFirst({ where: { id, empresaId }, select: { id: true } });
    if (!actual) throw new NotFoundException('Promoción no encontrada');
    const pedidos = await this.prisma.pedidoTienda.count({ where: { empresaId, promocionIds: { has: id } } });
    if (pedidos > 0) {
      throw new BadRequestException(
        'Esta promoción ya se aplicó en pedidos: desactívala para que deje de aplicarse y conservar su historial.',
      );
    }
    await this.prisma.promocionTienda.delete({ where: { id } });
    return { eliminado: true };
  }

  /** Usos (pedidos no cancelados) y soles descontados por promo, del desglose guardado. */
  private async usosYDescuento(empresaId: number) {
    const filas = await this.prisma.$queryRaw<Array<{ id: number; usos: number; descuento: unknown }>>`
      SELECT (e->>'promocionId')::int AS id,
             COUNT(DISTINCT p."id")::int AS usos,
             COALESCE(SUM((e->>'descuento')::numeric), 0) AS descuento
      FROM "PedidoTienda" p,
           jsonb_array_elements(COALESCE(p."promocionesAplicadas", '[]'::jsonb)) e
      WHERE p."empresaId" = ${empresaId} AND p."estado" <> 'CANCELADO'
      GROUP BY 1`;
    return new Map(filas.map((f) => [Number(f.id), { usos: Number(f.usos), descuento: redondear2(Number(f.descuento)) }]));
  }

  private paraPanel(
    p: { valor: unknown; montoMinimo: unknown; fechaInicio: Date | null; fechaFin: Date | null } & Record<string, unknown>,
    resumen: { usos: number; descuento: number } | undefined,
  ) {
    return {
      ...p,
      valor: Number(p.valor ?? 0),
      montoMinimo: p.montoMinimo == null ? null : Number(p.montoMinimo),
      // El panel edita fechas calendario de Lima, no instantes.
      fechaInicio: p.fechaInicio ? fechaLima(p.fechaInicio) : null,
      fechaFin: p.fechaFin ? fechaLima(p.fechaFin) : null,
      etiqueta: etiquetaPromocion(p as unknown as PromocionParaEvaluar),
      usos: resumen?.usos ?? 0,
      descuentoOtorgado: resumen?.descuento ?? 0,
    };
  }

  /** Reglas entre campos que class-validator no ve solo. */
  private async datosValidados(empresaId: number, dto: GuardarPromocionTiendaDto) {
    const nombre = String(dto.nombre ?? '').trim();
    if (!nombre) throw new BadRequestException('Ponle un nombre a la promoción');
    const tipo = dto.tipo;
    const esBxgy = tipo === 'COMPRA_X_LLEVA_Y';
    const beneficio = esBxgy ? (dto.beneficio ?? 'GRATIS') : 'GRATIS';
    const valor = Number(dto.valor ?? 0);
    if (tipo === 'AUTOMATICO_PORCENTAJE' || (esBxgy && beneficio === 'PORCENTAJE')) {
      if (!(valor >= 1 && valor <= 100)) throw new BadRequestException('El porcentaje debe estar entre 1 y 100');
    }
    if ((tipo === 'AUTOMATICO_MONTO' || tipo === 'AUTOMATICO_MONTO_PEDIDO') && !(valor > 0)) {
      throw new BadRequestException('El monto del descuento debe ser mayor a 0');
    }
    const porPedido = tipo === 'AUTOMATICO_MONTO_PEDIDO';
    // "S/ 20 desde S/ 150": un monto que se come todo el mínimo regalaría el pedido.
    if (porPedido && dto.montoMinimo != null && Number(dto.montoMinimo) > 0 && valor >= Number(dto.montoMinimo)) {
      throw new BadRequestException('El descuento debe ser menor que la compra mínima');
    }
    if (esBxgy && beneficio === 'PRECIO_FIJO' && !(valor >= 0)) {
      throw new BadRequestException('El precio fijo no puede ser negativo');
    }

    const fechaInicio = dto.fechaInicio ? inicioDelDiaLima(dto.fechaInicio) : null;
    const fechaFin = dto.fechaFin ? finDelDiaLima(dto.fechaFin) : null;
    if (fechaInicio && fechaFin && fechaFin < fechaInicio) {
      throw new BadRequestException('La fecha de fin no puede ser anterior a la de inicio');
    }

    // El monto por pedido es del pedido entero: no tiene alcance por producto.
    const compra = porPedido
      ? { alcance: 'TODO' as const, categoriaIds: [] as number[], productoIds: [] as number[] }
      : await this.conjunto(empresaId, dto.alcance ?? 'TODO', dto.categoriaIds, dto.productoIds, esBxgy ? 'lo que se compra' : 'la promoción');
    const llevaIgualCompra = !esBxgy || dto.llevaIgualCompra !== false;
    const lleva = esBxgy && !llevaIgualCompra
      ? await this.conjunto(empresaId, dto.llevaAlcance ?? 'TODO', dto.llevaCategoriaIds, dto.llevaProductoIds, 'lo que se lleva')
      : { alcance: 'TODO' as const, categoriaIds: [] as number[], productoIds: [] as number[] };

    const montoMinimo = dto.montoMinimo != null && Number(dto.montoMinimo) > 0 ? redondear2(Number(dto.montoMinimo)) : null;
    return {
      nombre,
      descripcion: dto.descripcion?.trim() || null,
      tipo,
      activo: dto.activo !== false,
      prioridad: Number(dto.prioridad ?? 0) || 0,
      fechaInicio,
      fechaFin,
      valor: esBxgy && beneficio === 'GRATIS' ? 0 : redondear2(valor),
      montoMinimo,
      usosMaximos: dto.usosMaximos ?? null,
      combinableConCupon: dto.combinableConCupon === true,
      combinableConPromociones: porPedido ? dto.combinableConPromociones !== false : true,
      alcance: compra.alcance,
      categoriaIds: compra.categoriaIds,
      productoIds: compra.productoIds,
      cantidadCompra: esBxgy ? Number(dto.cantidadCompra ?? 1) : 1,
      cantidadLleva: esBxgy ? Number(dto.cantidadLleva ?? 1) : 1,
      llevaIgualCompra,
      llevaAlcance: lleva.alcance,
      llevaCategoriaIds: lleva.categoriaIds,
      llevaProductoIds: lleva.productoIds,
      beneficio,
      maxAplicaciones: esBxgy ? (dto.maxAplicaciones ?? null) : null,
    };
  }

  /** Alcance con ids que existen y son de la empresa. */
  private async conjunto(
    empresaId: number,
    alcance: 'TODO' | 'CATEGORIAS' | 'PRODUCTOS',
    categorias: number[] | undefined,
    productos: number[] | undefined,
    que: string,
  ) {
    if (alcance === 'CATEGORIAS') {
      const categoriaIds = [...new Set((categorias ?? []).map(Number))];
      if (!categoriaIds.length) throw new BadRequestException(`Elige al menos una categoría para ${que}`);
      const propias = await this.prisma.categoria.count({ where: { id: { in: categoriaIds }, empresaId } });
      if (propias !== categoriaIds.length) throw new BadRequestException('Alguna categoría no es de tu tienda');
      return { alcance, categoriaIds, productoIds: [] as number[] };
    }
    if (alcance === 'PRODUCTOS') {
      const productoIds = [...new Set((productos ?? []).map(Number))];
      if (!productoIds.length) throw new BadRequestException(`Elige al menos un producto para ${que}`);
      const propios = await this.prisma.producto.count({ where: { id: { in: productoIds }, empresaId } });
      if (propios !== productoIds.length) throw new BadRequestException('Algún producto no es de tu tienda');
      return { alcance, categoriaIds: [] as number[], productoIds };
    }
    return { alcance: 'TODO' as const, categoriaIds: [] as number[], productoIds: [] as number[] };
  }

  // ==================== REPORTE ====================

  /**
   * Ventas por promoción en un rango (hora de Lima) y canal, del desglose que
   * guarda cada pedido (`promocionesAplicadas`). Definiciones en
   * reporte-descuentos.ts; además `unidadesPromocion` = unidades que la promo
   * rebajó (las gratis de un 2x1, las de la línea con −15 %…).
   */
  async reporte(empresaId: number, opts: { desde?: string; hasta?: string; canal?: CanalReporte | null } = {}) {
    let rango;
    try {
      rango = rangoReporte(opts.desde, opts.hasta);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    const canal = opts.canal ? Prisma.sql`AND p."tipoEntrega"::text = ${opts.canal}` : Prisma.empty;
    const base = Prisma.sql`
      WITH ped AS (
        SELECT p."id", p."subtotal"::numeric AS subtotal, (p."total" - p."costoEnvio")::numeric AS netas,
               p."tipoEntrega"::text AS canal,
               ((p."creadoEn" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Lima')::date AS dia,
               p."promocionesAplicadas"
        FROM "PedidoTienda" p
        WHERE p."empresaId" = ${empresaId} AND p."estado" <> 'CANCELADO'
          AND p."creadoEn" >= ${rango.inicio} AND p."creadoEn" <= ${rango.fin} ${canal}
      ), uso AS (
        SELECT p."id" AS pedido, (e->>'promocionId')::int AS grupo,
               SUM((e->>'descuento')::numeric) AS descuento,
               SUM(COALESCE((SELECT SUM((l->>'unidades')::int) FROM jsonb_array_elements(COALESCE(e->'lineas', '[]'::jsonb)) l), 0))::int AS "unidadesPromo"
        FROM ped p
        CROSS JOIN LATERAL jsonb_array_elements(COALESCE(p."promocionesAplicadas", '[]'::jsonb)) e
        GROUP BY 1, 2
      ), uds AS (
        SELECT i."pedidoId" AS pedido, SUM(i."cantidad")::int AS unidades
        FROM "ItemPedidoTienda" i WHERE i."pedidoId" IN (SELECT pedido FROM uso)
        GROUP BY 1
      ), porPedido AS (SELECT pedido, SUM(descuento) AS descuento FROM uso GROUP BY 1)`;
    const [porPromo, porDia, porCanal, totales] = await Promise.all([
      this.prisma.$queryRaw<Array<FilaAgregada & { unidadesPromo: number }>>`
        /* reporte-promociones */
        ${base}
        SELECT uso.grupo AS id, COUNT(*)::int AS pedidos, COALESCE(SUM(uds.unidades), 0)::int AS unidades,
               COALESCE(SUM(uso."unidadesPromo"), 0)::int AS "unidadesPromo",
               SUM(ped.subtotal) AS brutas, SUM(uso.descuento) AS descuento, SUM(ped.netas) AS netas
        FROM uso JOIN ped ON ped."id" = uso.pedido LEFT JOIN uds ON uds.pedido = uso.pedido
        GROUP BY 1`,
      this.prisma.$queryRaw<Array<{ dia: string; pedidos: number; descuento: unknown; netas: unknown }>>`
        /* reporte-promociones-dia */
        ${base}
        SELECT to_char(ped.dia, 'YYYY-MM-DD') AS dia, COUNT(*)::int AS pedidos,
               SUM(pp.descuento) AS descuento, SUM(ped.netas) AS netas
        FROM porPedido pp JOIN ped ON ped."id" = pp.pedido
        GROUP BY ped.dia`,
      this.prisma.$queryRaw<Array<{ canal: string; pedidos: number; descuento: unknown; netas: unknown }>>`
        /* reporte-promociones-canal */
        ${base}
        SELECT ped.canal, COUNT(*)::int AS pedidos, SUM(pp.descuento) AS descuento, SUM(ped.netas) AS netas
        FROM porPedido pp JOIN ped ON ped."id" = pp.pedido
        GROUP BY ped.canal`,
      this.prisma.$queryRaw<Array<{ pedidos: number; conPromo: number; brutas: unknown; descuento: unknown; netas: unknown; unidades: number }>>`
        /* reporte-promociones-total */
        ${base}
        SELECT (SELECT COUNT(*)::int FROM ped) AS pedidos,
               COUNT(pp.pedido)::int AS "conPromo",
               COALESCE(SUM(ped.subtotal), 0) AS brutas,
               COALESCE(SUM(pp.descuento), 0) AS descuento,
               COALESCE(SUM(ped.netas), 0) AS netas,
               COALESCE((SELECT SUM(unidades) FROM uds), 0)::int AS unidades
        FROM porPedido pp JOIN ped ON ped."id" = pp.pedido`,
    ]);
    const ids = (porPromo ?? []).map((f) => Number(f.id));
    const promos = ids.length
      ? await this.prisma.promocionTienda.findMany({
          where: { empresaId, id: { in: ids } },
          select: { id: true, nombre: true, tipo: true, activo: true, valor: true, cantidadCompra: true, cantidadLleva: true, beneficio: true, llevaIgualCompra: true },
        })
      : [];
    const porId = new Map(promos.map((p) => [p.id, p]));
    const t = totales?.[0];
    const pedidosDelRango = Number(t?.pedidos ?? 0);
    const filas = (porPromo ?? [])
      .map((f) => {
        const p = porId.get(Number(f.id));
        return {
          id: Number(f.id),
          // Una promo borrada (sin pedidos no se puede: queda por si acaso) conserva su id.
          nombre: p?.nombre ?? `Promoción #${f.id}`,
          tipo: p?.tipo ?? null,
          etiqueta: p ? etiquetaPromocion(p as unknown as PromocionParaEvaluar) : '',
          activo: p?.activo ?? false,
          unidadesPromocion: Number(f.unidadesPromo ?? 0),
          ...metricas(f, pedidosDelRango),
        };
      })
      .sort((a, b) => b.ventasNetas - a.ventasNetas || b.pedidos - a.pedidos || a.id - b.id);
    return {
      desde: rango.desde,
      hasta: rango.hasta,
      canal: opts.canal ?? null,
      resumen: {
        pedidosDelRango,
        ...metricas(
          { pedidos: t?.conPromo, unidades: t?.unidades, brutas: t?.brutas, descuento: t?.descuento, netas: t?.netas },
          pedidosDelRango,
        ),
      },
      promociones: filas,
      serie: serieCompleta(rango, porDia ?? []),
      canales: (porCanal ?? []).map((c) => ({
        canal: c.canal,
        pedidos: Number(c.pedidos),
        descuento: redondear2(Number(c.descuento ?? 0)),
        ventasNetas: redondear2(Number(c.netas ?? 0)),
      })),
    };
  }

  async reporteCsv(empresaId: number, opts: { desde?: string; hasta?: string; canal?: CanalReporte | null } = {}) {
    const r = await this.reporte(empresaId, opts);
    return {
      nombre: `promociones-${r.desde}-a-${r.hasta}.csv`,
      csv: csvReporte(
        'Promoción',
        r,
        r.promociones.map((p) => ({ ...p, extra: { Etiqueta: p.etiqueta, 'Unidades con promo': p.unidadesPromocion } })),
        ['Etiqueta', 'Unidades con promo'],
      ),
    };
  }

  // ==================== MOTOR ====================

  /**
   * Promos que pueden aplicar ahora, con los usos de las que tienen tope.
   * Sin promos activas no hace más consultas: el pedido sigue como siempre.
   */
  async vigentes(
    empresaId: number,
    ahora: Date,
    db: Db = this.prisma,
  ): Promise<{ promociones: PromocionParaEvaluar[]; usos: UsosPromociones }> {
    const filas = await db.promocionTienda.findMany({
      where: {
        empresaId,
        activo: true,
        AND: [
          { OR: [{ fechaInicio: null }, { fechaInicio: { lte: ahora } }] },
          { OR: [{ fechaFin: null }, { fechaFin: { gte: ahora } }] },
        ],
      },
      orderBy: { id: 'asc' },
    });
    const promociones = filas as unknown as PromocionParaEvaluar[];
    const usos: UsosPromociones = {};
    for (const p of promociones) {
      if (p.usosMaximos != null) usos[p.id] = await this.contarUsos(db, empresaId, p.id);
    }
    return { promociones: promociones.filter((p) => promocionVigente(p, ahora, usos)), usos };
  }

  private contarUsos(db: Db, empresaId: number, promocionId: number) {
    return db.pedidoTienda.count({
      where: { empresaId, promocionIds: { has: promocionId }, estado: { not: ESTADO_CANCELADO } },
    });
  }

  /**
   * Dentro de la transacción del pedido: bloquea las promos con tope y
   * recuenta. Devuelve el nombre de la que ya no alcanza (o se apagó), o null.
   */
  async reservarUsos(tx: Db, empresaId: number, aplicadas: Pick<PromocionAplicada, 'promocionId' | 'nombre'>[]): Promise<string | null> {
    const ids = [...new Set(aplicadas.map((a) => a.promocionId))].sort((a, b) => a - b);
    if (!ids.length) return null;
    const conTope = await tx.promocionTienda.findMany({
      where: { id: { in: ids }, empresaId, usosMaximos: { not: null } },
      select: { id: true },
    });
    for (const { id } of [...conTope].sort((a, b) => a.id - b.id)) {
      await tx.$queryRaw`SELECT "id" FROM "PromocionTienda" WHERE "id" = ${id} FOR UPDATE`;
      const fila = await tx.promocionTienda.findFirst({
        where: { id, empresaId },
        select: { activo: true, usosMaximos: true, nombre: true },
      });
      const nombre = aplicadas.find((a) => a.promocionId === id)?.nombre ?? fila?.nombre ?? '';
      if (!fila?.activo) return nombre;
      if (fila.usosMaximos != null && (await this.contarUsos(tx, empresaId, id)) >= fila.usosMaximos) return nombre;
    }
    return null;
  }

  /**
   * Reactivar un pedido cancelado vuelve a gastar un uso de sus promos con
   * tope: si alguna ya no alcanza, devuelve su nombre. Apagarla o vencerla
   * después no impide recuperar el pedido (se hizo cuando valía).
   */
  async motivoParaReactivar(tx: Db, empresaId: number, promocionIds: number[]): Promise<string | null> {
    const ids = [...new Set(promocionIds)].sort((a, b) => a - b);
    for (const id of ids) {
      await tx.$queryRaw`SELECT "id" FROM "PromocionTienda" WHERE "id" = ${id} FOR UPDATE`;
      const fila = await tx.promocionTienda.findFirst({ where: { id, empresaId }, select: { usosMaximos: true, nombre: true } });
      if (fila?.usosMaximos != null && (await this.contarUsos(tx, empresaId, id)) >= fila.usosMaximos) return fila.nombre;
    }
    return null;
  }

  // ==================== TIENDA PÚBLICA ====================

  /**
   * Promos vigentes para pintar insignias ("2x1", "-15%"). Las categorías
   * llegan con sus subcategorías ya sumadas: la tarjeta solo compara ids.
   * No expone usos ni topes.
   */
  async publicas(empresaId: number, ahora = new Date()) {
    const { promociones } = await this.vigentes(empresaId, ahora);
    if (!promociones.length) return [];
    const usaCategorias = promociones.some((p) => p.alcance === 'CATEGORIAS' || p.llevaAlcance === 'CATEGORIAS');
    const arbol = usaCategorias
      ? await this.prisma.categoria.findMany({ where: { empresaId }, select: { id: true, padreId: true } })
      : [];
    const conHijas = (ids: number[] | null | undefined) => expandirSubcategorias(ids ?? [], arbol);
    return promociones
      .sort((a, b) => Number(b.prioridad ?? 0) - Number(a.prioridad ?? 0) || a.id - b.id)
      .map((p) => {
        const esBxgy = p.tipo === 'COMPRA_X_LLEVA_Y';
        const llevaIgual = !esBxgy || p.llevaIgualCompra !== false;
        return {
          id: p.id,
          nombre: p.nombre,
          tipo: p.tipo,
          etiqueta: etiquetaPromocion(p),
          beneficio: esBxgy ? (p.beneficio ?? 'GRATIS') : null,
          valor: Number(p.valor ?? 0),
          cantidadCompra: esBxgy ? Number(p.cantidadCompra ?? 1) : null,
          cantidadLleva: esBxgy ? Number(p.cantidadLleva ?? 1) : null,
          montoMinimo: p.montoMinimo == null ? null : Number(p.montoMinimo),
          combinableConCupon: p.combinableConCupon === true,
          fechaFin: p.fechaFin ? fechaLima(new Date(p.fechaFin)) : null,
          alcance: p.alcance,
          productoIds: p.alcance === 'PRODUCTOS' ? (p.productoIds ?? []) : [],
          categoriaIds: p.alcance === 'CATEGORIAS' ? conHijas(p.categoriaIds) : [],
          lleva: llevaIgual
            ? null
            : {
                alcance: p.llevaAlcance ?? 'TODO',
                productoIds: p.llevaAlcance === 'PRODUCTOS' ? (p.llevaProductoIds ?? []) : [],
                categoriaIds: p.llevaAlcance === 'CATEGORIAS' ? conHijas(p.llevaCategoriaIds) : [],
              },
        };
      });
  }
}

/** Ids de categoría con todas sus descendientes. */
export function expandirSubcategorias(ids: number[], arbol: Array<{ id: number; padreId: number | null }>): number[] {
  const hijas = new Map<number, number[]>();
  for (const c of arbol) {
    if (c.padreId == null) continue;
    hijas.set(c.padreId, [...(hijas.get(c.padreId) ?? []), c.id]);
  }
  const salida = new Set<number>();
  const pila = [...ids];
  while (pila.length) {
    const id = pila.pop() as number;
    if (salida.has(id)) continue;
    salida.add(id);
    pila.push(...(hijas.get(id) ?? []));
  }
  return [...salida].sort((a, b) => a - b);
}

/** Para guardar el desglose en el pedido (JSON) sin tipos de Prisma en el motor. */
export const desgloseParaPedido = (
  aplicadas: PromocionAplicada[],
  productoDeLinea: number[],
): Prisma.InputJsonValue =>
  aplicadas.map((a) => ({
    promocionId: a.promocionId,
    nombre: a.nombre,
    tipo: a.tipo,
    etiqueta: a.etiqueta,
    descuento: a.descuento,
    ...(a.aplicaciones != null ? { aplicaciones: a.aplicaciones } : {}),
    lineas: a.lineas.map((l) => ({
      indice: l.indice,
      productoId: productoDeLinea[l.indice] ?? null,
      unidades: l.unidades,
      descuento: l.descuento,
    })),
  })) as Prisma.InputJsonValue;
