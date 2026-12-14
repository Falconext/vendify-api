import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomInt } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  campoCsv,
  evaluarCupon,
  generarCodigoLote,
  validarLote,
  fechaLima,
  finDelDiaLima,
  inicioDelDiaLima,
  MENSAJE_CUPON_NO_VALIDO,
  normalizarCelularCupon,
  normalizarCodigoCupon,
  normalizarDocumentoCupon,
  redondear2,
  type CuponParaEvaluar,
  type ResultadoCupon,
  type UsosDelCupon,
} from './cupon-tienda';
import type { CrearLoteCuponDto, GuardarCuponTiendaDto, ReglasCuponTiendaDto } from './dto/cupon-tienda.dto';
import { lineasConCategorias } from '../lineas-con-categorias';
import {
  csvReporte,
  metricas,
  rangoReporte,
  serieCompleta,
  type CanalReporte,
  type FilaAgregada,
} from '../reporte-descuentos';
import { funcionesDeEmpresa, mensajeSinFuncion } from '../funciones-tienda';

/** Cliente de Prisma o la transacción en curso. */
type Db = Pick<PrismaService, 'cuponTienda' | 'pedidoTienda' | 'producto' | 'categoria' | '$queryRaw'>;

/** Códigos por inserción al generar un lote: memoria acotada aunque sean 10 000. */
const LOTE_TANDA = 1000;
/** Tandas seguidas sin poder insertar nada nuevo antes de rendirse. */
const LOTE_MAX_REINTENTOS = 8;
/** Filas por consulta al exportar el CSV de un lote. */
const LOTE_PAGINA_CSV = 2000;

/** Ids de cupón de un pedido: `cuponIds` y, en los de antes, `cuponId`. */
const CUPONES_DEL_PEDIDO = Prisma.sql`(CASE WHEN cardinality(p."cuponIds") > 0 THEN p."cuponIds" WHEN p."cuponId" IS NOT NULL THEN ARRAY[p."cuponId"] ELSE ARRAY[]::int[] END)`;
/** Desglose por cupón de un pedido (los de antes: un solo cupón con todo el descuento). */
const DESGLOSE_CUPONES = Prisma.sql`jsonb_array_elements(COALESCE(p."cuponesAplicados", CASE WHEN p."cuponId" IS NOT NULL THEN jsonb_build_array(jsonb_build_object('cuponId', p."cuponId", 'descuento', p."descuentoCupon")) ELSE '[]'::jsonb END))`;

export type EstadoCodigoLote = 'TODOS' | 'USADOS' | 'DISPONIBLES';

/** Error de cupón al confirmar el pedido: el checkout lo reconoce por `error`. */
export class CuponNoValidoException extends BadRequestException {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = 'CuponNoValido';
  }
}

export interface ClienteDelCupon {
  celular?: unknown;
  documento?: unknown;
}

export interface OpcionesEvaluacion extends ClienteDelCupon {
  tipoEntrega?: 'RECOJO' | 'ENVIO';
  envioACoordinar?: boolean | null;
  ahora?: Date;
}

export interface CuponAplicado extends ResultadoCupon {
  valido: true;
  cuponId: number;
  codigo: string;
  /** Lo que se necesita para recontar los usos dentro de la transacción. */
  limites: Pick<CuponParaEvaluar, 'usosMaximos' | 'usosPorCliente' | 'soloPrimeraCompra'>;
}

const ESTADO_CANCELADO = 'CANCELADO';

/** Usos de un cupón: pedidos no cancelados con él en `cuponId` o en `cuponIds`. */
const conCupon = (id: number) => ({ OR: [{ cuponId: id }, { cuponIds: { has: id } }] });

/**
 * Cupones de la tienda virtual: CRUD del panel y el canje (validar en el
 * checkout y aplicar al crear el pedido). Las reglas viven en cupon-tienda.ts.
 *
 * Los usos son los pedidos con el cupón que no están cancelados. Para que dos
 * compras simultáneas no se lleven el último uso, el pedido se crea dentro de
 * una transacción que bloquea la fila del cupón (`SELECT … FOR UPDATE`) y
 * recuenta los usos antes de insertar.
 */
@Injectable()
export class CuponesTiendaService {
  constructor(private readonly prisma: PrismaService) {}

  // ==================== PANEL ====================

  /** Cupones sueltos y lotes (cada lote es una fila; sus códigos se ven aparte). */
  async listar(empresaId: number) {
    const cupones = await this.prisma.cuponTienda.findMany({
      where: { empresaId, cuponPadreId: null },
      orderBy: [{ activo: 'desc' }, { creadoEn: 'desc' }],
    });
    if (!cupones.length) return [];
    const [resumen, lotes] = await Promise.all([this.usosPorCupon(empresaId), this.resumenLotes(empresaId)]);
    return cupones.map((c) => this.paraPanel(c, resumen.get(c.id), lotes.get(c.id)));
  }

  async obtener(empresaId: number, id: number) {
    const cupon = await this.prisma.cuponTienda.findFirst({ where: { id, empresaId } });
    if (!cupon) throw new NotFoundException('Cupón no encontrado');
    const [resumen, lotes] = await Promise.all([this.usosPorCupon(empresaId), this.resumenLotes(empresaId)]);
    return this.paraPanel(cupon, resumen.get(cupon.id), lotes.get(cupon.id));
  }

  /**
   * Usos (pedidos no cancelados) y soles descontados por cupón. Los códigos de
   * un lote se suman en su padre.
   */
  private async usosPorCupon(empresaId: number): Promise<Map<number, { usos: number; descuento: number }>> {
    const filas = await this.prisma.$queryRaw<Array<{ id: number; usos: number; descuento: unknown }>>`
      /* usos-por-cupon */
      SELECT COALESCE(c."cuponPadreId", c."id") AS id,
             COUNT(DISTINCT p."id")::int AS usos,
             COALESCE(SUM((e->>'descuento')::numeric), 0) AS descuento
      FROM "PedidoTienda" p
      CROSS JOIN LATERAL ${DESGLOSE_CUPONES} e
      JOIN "CuponTienda" c ON c."id" = (e->>'cuponId')::int
      WHERE p."empresaId" = ${empresaId} AND p."estado" <> 'CANCELADO'
      GROUP BY 1`;
    return new Map(
      (filas ?? []).map((f) => [Number(f.id), { usos: Number(f.usos), descuento: redondear2(Number(f.descuento)) }]),
    );
  }

  /** Por lote: códigos generados, activos y usados (al menos una vez). */
  private async resumenLotes(empresaId: number): Promise<Map<number, ResumenLote>> {
    const filas = await this.prisma.$queryRaw<Array<{ id: number; codigos: number; activos: number; usados: number }>>`
      /* resumen-lotes */
      SELECT c."cuponPadreId" AS id,
             COUNT(*)::int AS codigos,
             COUNT(*) FILTER (WHERE c."activo")::int AS activos,
             COUNT(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM "PedidoTienda" p
               WHERE p."empresaId" = ${empresaId} AND p."estado" <> 'CANCELADO'
                 AND (p."cuponId" = c."id" OR c."id" = ANY(p."cuponIds"))
             ))::int AS usados
      FROM "CuponTienda" c
      WHERE c."empresaId" = ${empresaId} AND c."cuponPadreId" IS NOT NULL
      GROUP BY 1`;
    return new Map(
      (filas ?? []).map((f) => [
        Number(f.id),
        { codigos: Number(f.codigos), activos: Number(f.activos), usados: Number(f.usados) },
      ]),
    );
  }

  async crear(empresaId: number, dto: GuardarCuponTiendaDto) {
    const data = await this.datosValidados(empresaId, dto);
    await this.asegurarCodigoLibre(empresaId, data.codigo);
    const creado = await this.prisma.cuponTienda.create({ data: { ...data, empresaId } });
    return this.paraPanel(creado, undefined, undefined);
  }

  async actualizar(empresaId: number, id: number, dto: GuardarCuponTiendaDto) {
    const actual = await this.prisma.cuponTienda.findFirst({ where: { id, empresaId } });
    if (!actual) throw new NotFoundException('Cupón no encontrado');
    if (actual.cuponPadreId != null) {
      throw new BadRequestException('Este código es de un lote: edita las reglas desde el lote.');
    }
    if (actual.esLote) {
      // Editar las reglas de un lote es de cupones avanzados (activarlo o
      // borrarlo sigue permitido aunque se haya apagado la función).
      if (!(await funcionesDeEmpresa(this.prisma, empresaId)).cuponesAvanzados) {
        throw new ForbiddenException(mensajeSinFuncion('cuponesAvanzados'));
      }
      return this.actualizarLote(empresaId, actual, dto);
    }
    const data = await this.datosValidados(empresaId, dto);
    if (data.codigo !== actual.codigo) await this.asegurarCodigoLibre(empresaId, data.codigo, id);
    const editado = await this.prisma.cuponTienda.update({ where: { id }, data });
    return this.paraPanel(editado, undefined, undefined);
  }

  /**
   * Las reglas del lote se copian a todos sus códigos en una sola sentencia
   * (rápido aunque sean 10 000). El código, los usos por código y el estado
   * de cada uno no se tocan.
   */
  private async actualizarLote(
    empresaId: number,
    actual: { id: number; codigo: string },
    dto: ReglasCuponTiendaDto,
  ) {
    const data = await this.datosValidados(empresaId, { ...dto, codigo: actual.codigo });
    const { codigo: _codigo, usosMaximos: _usos, activo, ...reglas } = data;
    const [editado] = await this.prisma.$transaction([
      this.prisma.cuponTienda.update({ where: { id: actual.id }, data: { ...reglas, activo } }),
      this.prisma.cuponTienda.updateMany({ where: { empresaId, cuponPadreId: actual.id }, data: reglas }),
    ]);
    return this.paraPanel(editado, undefined, undefined);
  }

  async cambiarEstado(empresaId: number, id: number, activo: boolean) {
    const actual = await this.prisma.cuponTienda.findFirst({ where: { id, empresaId }, select: { id: true } });
    if (!actual) throw new NotFoundException('Cupón no encontrado');
    const editado = await this.prisma.cuponTienda.update({ where: { id }, data: { activo } });
    return this.paraPanel(editado, undefined, undefined);
  }

  /** Solo se borra un cupón (o lote) sin pedidos: con historial se desactiva. */
  async eliminar(empresaId: number, id: number) {
    const actual = await this.prisma.cuponTienda.findFirst({
      where: { id, empresaId },
      select: { id: true, esLote: true },
    });
    if (!actual) throw new NotFoundException('Cupón no encontrado');
    const pedidos = actual.esLote
      ? await this.pedidosDelLote(empresaId, id)
      : await this.prisma.pedidoTienda.count({ where: { empresaId, ...conCupon(id) } });
    if (pedidos > 0) {
      throw new BadRequestException(
        'Este cupón ya se usó en pedidos: desactívalo para que no se pueda canjear y conservar su historial.',
      );
    }
    // Los códigos de un lote se borran con él (FK en cascada).
    await this.prisma.cuponTienda.delete({ where: { id } });
    return { eliminado: true };
  }

  private async pedidosDelLote(empresaId: number, loteId: number): Promise<number> {
    const filas = await this.prisma.$queryRaw<Array<{ n: number }>>`
      /* pedidos-del-lote */
      SELECT COUNT(*)::int AS n FROM "PedidoTienda" p
      WHERE p."empresaId" = ${empresaId}
        AND EXISTS (
          SELECT 1 FROM "CuponTienda" c
          WHERE c."cuponPadreId" = ${loteId} AND c."empresaId" = ${empresaId}
            AND (p."cuponId" = c."id" OR c."id" = ANY(p."cuponIds"))
        )`;
    return Number(filas?.[0]?.n ?? 0);
  }

  // ==================== LOTES ====================

  /**
   * Genera N códigos únicos que comparten las reglas del lote. Se insertan en
   * tandas de LOTE_TANDA con `skipDuplicates`: un código que choca con otro
   * cupón de la empresa (índice único empresaId+codigo) simplemente no entra
   * y se genera otro. Todo en una transacción: o queda el lote completo o nada.
   */
  async crearLote(empresaId: number, dto: CrearLoteCuponDto, aleatorio: (n: number) => number = randomInt) {
    const cantidad = Number(dto.cantidad);
    const longitud = Number(dto.longitud ?? 8);
    const prefijo = normalizarCodigoCupon(dto.prefijo ?? '');
    const usosPorCodigo = Number(dto.usosPorCodigo ?? 1);
    const error = validarLote({ cantidad, longitud, prefijo });
    if (error) throw new BadRequestException(error);
    if (!Number.isInteger(usosPorCodigo) || usosPorCodigo < 1 || usosPorCodigo > 1000) {
      throw new BadRequestException('Los usos por código deben estar entre 1 y 1000');
    }
    const nombre = String(dto.nombre ?? '').trim();
    if (!nombre) throw new BadRequestException('Ponle un nombre al lote');

    const codigoLote = `LOTE-${prefijo || 'COD'}-${generarCodigoLote(null, 6, aleatorio)}`.slice(0, 30);
    const reglas = await this.datosValidados(empresaId, { ...dto, codigo: codigoLote, usosMaximos: null });
    const { codigo: _c, activo, usosMaximos: _u, ...comunes } = reglas;

    return this.prisma.$transaction(
      async (tx) => {
        const lote = await tx.cuponTienda.create({
          data: {
            ...comunes,
            activo,
            codigo: codigoLote,
            descripcion: nombre,
            empresaId,
            esLote: true,
            usosMaximos: null,
            loteConfig: { prefijo: prefijo || null, longitud, cantidad, usosPorCodigo },
          },
        });
        let faltan = cantidad;
        let reintentos = 0;
        while (faltan > 0) {
          const tanda = new Set<string>();
          const meta = Math.min(faltan, LOTE_TANDA);
          // Repetidos dentro de la tanda se descartan aquí; contra la base, en el INSERT.
          for (let i = 0; tanda.size < meta && i < meta * 4; i++) tanda.add(generarCodigoLote(prefijo, longitud, aleatorio));
          const { count } = await tx.cuponTienda.createMany({
            data: [...tanda].map((codigo) => ({
              ...comunes,
              activo: true,
              codigo,
              descripcion: nombre,
              empresaId,
              cuponPadreId: lote.id,
              usosMaximos: usosPorCodigo,
            })),
            skipDuplicates: true,
          });
          faltan -= count;
          reintentos = count < tanda.size ? reintentos + 1 : 0;
          if (faltan > 0 && reintentos >= LOTE_MAX_REINTENTOS) {
            throw new ConflictException('No se pudieron generar códigos únicos: aumenta la longitud o cambia el prefijo.');
          }
        }
        return this.paraPanel(lote, undefined, { codigos: cantidad, activos: cantidad, usados: 0 });
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
  }

  private async loteDeLaEmpresa(empresaId: number, id: number) {
    const lote = await this.prisma.cuponTienda.findFirst({
      where: { id, empresaId, esLote: true },
      select: { id: true, codigo: true, descripcion: true },
    });
    if (!lote) throw new NotFoundException('Lote no encontrado');
    return lote;
  }

  /** Códigos del lote, paginados, con sus usos. Filtra por usados/disponibles y por texto. */
  async codigosDeLote(
    empresaId: number,
    loteId: number,
    opts: { estado?: EstadoCodigoLote; buscar?: string; pagina?: number; porPagina?: number } = {},
  ) {
    await this.loteDeLaEmpresa(empresaId, loteId);
    const porPagina = Math.min(Math.max(Number(opts.porPagina) || 50, 1), 200);
    const pagina = Math.max(Number(opts.pagina) || 1, 1);
    const buscar = normalizarCodigoCupon(opts.buscar ?? '');
    const filtro = this.filtroCodigos(opts.estado, buscar);
    const [filas, conteo] = await Promise.all([
      this.prisma.$queryRaw<FilaCodigoLote[]>`
        /* codigos-lote */
        ${this.consultaCodigos(empresaId, loteId)}
        SELECT * FROM codigos ${filtro}
        ORDER BY "id" LIMIT ${porPagina} OFFSET ${(pagina - 1) * porPagina}`,
      this.prisma.$queryRaw<Array<{ total: number }>>`
        /* codigos-lote-total */
        ${this.consultaCodigos(empresaId, loteId)}
        SELECT COUNT(*)::int AS total FROM codigos ${filtro}`,
    ]);
    const total = Number(conteo?.[0]?.total ?? 0);
    return {
      pagina,
      porPagina,
      total,
      paginas: Math.max(1, Math.ceil(total / porPagina)),
      codigos: (filas ?? []).map(paraCodigo),
    };
  }

  /**
   * CSV del lote sin cargarlo entero: páginas de LOTE_PAGINA_CSV por id
   * (keyset), cada una se escribe apenas llega. `escribir` es el stream de la
   * respuesta.
   */
  async exportarLoteCsv(
    empresaId: number,
    loteId: number,
    escribir: (trozo: string) => void | Promise<void>,
    estado: EstadoCodigoLote = 'TODOS',
  ): Promise<{ nombre: string; filas: number }> {
    const lote = await this.loteDeLaEmpresa(empresaId, loteId);
    await escribir(`\uFEFF${['Código', 'Estado', 'Usos', 'Usos permitidos', 'Último uso (Lima)'].map(campoCsv).join(',')}\r\n`);
    const filtro = this.filtroCodigos(estado, '');
    let desdeId = 0;
    let filas = 0;
    for (;;) {
      const pagina = await this.prisma.$queryRaw<FilaCodigoLote[]>`
        /* codigos-lote-csv */
        ${this.consultaCodigos(empresaId, loteId)}
        SELECT * FROM codigos ${filtro} ${filtro === Prisma.empty ? Prisma.sql`WHERE` : Prisma.sql`AND`} "id" > ${desdeId}
        ORDER BY "id" LIMIT ${LOTE_PAGINA_CSV}`;
      if (!pagina?.length) break;
      const texto = pagina
        .map(paraCodigo)
        .map((c) =>
          [
            campoCsv(c.codigo),
            campoCsv(c.estado),
            String(c.usos),
            c.usosMaximos == null ? '' : String(c.usosMaximos),
            c.ultimoUso ? campoCsv(c.ultimoUso) : '',
          ].join(','),
        )
        .join('\r\n');
      await escribir(`${texto}\r\n`);
      filas += pagina.length;
      desdeId = Number(pagina[pagina.length - 1].id);
      if (pagina.length < LOTE_PAGINA_CSV) break;
    }
    return { nombre: lote.descripcion || lote.codigo, filas };
  }

  /** CTE `codigos`: cada código del lote con sus usos (pedidos no cancelados) y el último. */
  private consultaCodigos(empresaId: number, loteId: number) {
    return Prisma.sql`
      WITH usos AS (
        SELECT x."cuponId", COUNT(DISTINCT p."id")::int AS usos, MAX(p."creadoEn") AS ultimo
        FROM "PedidoTienda" p
        CROSS JOIN LATERAL unnest(${CUPONES_DEL_PEDIDO}) AS x("cuponId")
        WHERE p."empresaId" = ${empresaId} AND p."estado" <> 'CANCELADO'
          AND (p."cuponId" IS NOT NULL OR cardinality(p."cuponIds") > 0)
        GROUP BY 1
      ), codigos AS (
        SELECT c."id", c."codigo", c."activo", c."usosMaximos",
               COALESCE(u.usos, 0)::int AS usos, u.ultimo
        FROM "CuponTienda" c
        LEFT JOIN usos u ON u."cuponId" = c."id"
        WHERE c."empresaId" = ${empresaId} AND c."cuponPadreId" = ${loteId}
      )`;
  }

  private filtroCodigos(estado: EstadoCodigoLote | undefined, buscar: string) {
    const partes: Prisma.Sql[] = [];
    if (estado === 'USADOS') partes.push(Prisma.sql`usos > 0`);
    if (estado === 'DISPONIBLES') {
      partes.push(Prisma.sql`activo AND ("usosMaximos" IS NULL OR usos < "usosMaximos")`);
    }
    if (buscar) partes.push(Prisma.sql`"codigo" LIKE ${`%${buscar.replace(/[%_\\]/g, (m) => `\\${m}`)}%`}`);
    return partes.length ? Prisma.sql`WHERE ${Prisma.join(partes, ' AND ')}` : Prisma.empty;
  }

  /** Activa o desactiva un código suelto del lote (el lote entero se apaga desde su fila). */
  async cambiarEstadoCodigo(empresaId: number, loteId: number, codigoId: number, activo: boolean) {
    const codigo = await this.prisma.cuponTienda.findFirst({
      where: { id: codigoId, empresaId, cuponPadreId: loteId },
      select: { id: true },
    });
    if (!codigo) throw new NotFoundException('Código no encontrado');
    await this.prisma.cuponTienda.update({ where: { id: codigoId }, data: { activo } });
    return { id: codigoId, activo };
  }

  // ==================== REPORTE ====================

  /**
   * Ventas por cupón en un rango (hora de Lima) y canal. Tres agregados en
   * SQL: por cupón (los códigos de un lote suman en el lote), por día y por
   * canal. Definiciones en reporte-descuentos.ts.
   */
  async reporte(empresaId: number, opts: { desde?: string; hasta?: string; canal?: CanalReporte | null } = {}) {
    let rango;
    try {
      rango = rangoReporte(opts.desde, opts.hasta);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    const canal = opts.canal ? Prisma.sql`AND p."tipoEntrega"::text = ${opts.canal}` : Prisma.empty;
    const pedidosRango = Prisma.sql`
      WITH ped AS (
        SELECT p."id", p."subtotal"::numeric AS subtotal, (p."total" - p."costoEnvio")::numeric AS netas,
               p."tipoEntrega"::text AS canal,
               ((p."creadoEn" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Lima')::date AS dia,
               p."cuponesAplicados", p."cuponId", p."descuentoCupon"
        FROM "PedidoTienda" p
        WHERE p."empresaId" = ${empresaId} AND p."estado" <> 'CANCELADO'
          AND p."creadoEn" >= ${rango.inicio} AND p."creadoEn" <= ${rango.fin} ${canal}
      ), uso AS (
        SELECT p."id" AS pedido, COALESCE(c."cuponPadreId", c."id") AS grupo,
               SUM((e->>'descuento')::numeric) AS descuento
        FROM ped p
        CROSS JOIN LATERAL ${DESGLOSE_CUPONES} e
        JOIN "CuponTienda" c ON c."id" = (e->>'cuponId')::int
        GROUP BY 1, 2
      ), uds AS (
        SELECT i."pedidoId" AS pedido, SUM(i."cantidad")::int AS unidades
        FROM "ItemPedidoTienda" i WHERE i."pedidoId" IN (SELECT pedido FROM uso)
        GROUP BY 1
      )`;
    const [porCupon, porDia, porCanal, totales] = await Promise.all([
      this.prisma.$queryRaw<FilaAgregada[]>`
        /* reporte-cupones */
        ${pedidosRango}
        SELECT uso.grupo AS id, COUNT(*)::int AS pedidos, COALESCE(SUM(uds.unidades), 0)::int AS unidades,
               SUM(ped.subtotal) AS brutas, SUM(uso.descuento) AS descuento, SUM(ped.netas) AS netas
        FROM uso JOIN ped ON ped."id" = uso.pedido LEFT JOIN uds ON uds.pedido = uso.pedido
        GROUP BY 1`,
      this.prisma.$queryRaw<Array<{ dia: string; pedidos: number; descuento: unknown; netas: unknown }>>`
        /* reporte-cupones-dia */
        ${pedidosRango}, porPedido AS (SELECT pedido, SUM(descuento) AS descuento FROM uso GROUP BY 1)
        SELECT to_char(ped.dia, 'YYYY-MM-DD') AS dia, COUNT(*)::int AS pedidos,
               SUM(pp.descuento) AS descuento, SUM(ped.netas) AS netas
        FROM porPedido pp JOIN ped ON ped."id" = pp.pedido
        GROUP BY ped.dia`,
      this.prisma.$queryRaw<Array<{ canal: string; pedidos: number; descuento: unknown; netas: unknown }>>`
        /* reporte-cupones-canal */
        ${pedidosRango}, porPedido AS (SELECT pedido, SUM(descuento) AS descuento FROM uso GROUP BY 1)
        SELECT ped.canal, COUNT(*)::int AS pedidos, SUM(pp.descuento) AS descuento, SUM(ped.netas) AS netas
        FROM porPedido pp JOIN ped ON ped."id" = pp.pedido
        GROUP BY ped.canal`,
      this.prisma.$queryRaw<Array<{ pedidos: number; conCupon: number; brutas: unknown; descuento: unknown; netas: unknown; unidades: number }>>`
        /* reporte-cupones-total */
        ${pedidosRango}, porPedido AS (SELECT pedido, SUM(descuento) AS descuento FROM uso GROUP BY 1)
        SELECT (SELECT COUNT(*)::int FROM ped) AS pedidos,
               COUNT(pp.pedido)::int AS "conCupon",
               COALESCE(SUM(ped.subtotal), 0) AS brutas,
               COALESCE(SUM(pp.descuento), 0) AS descuento,
               COALESCE(SUM(ped.netas), 0) AS netas,
               COALESCE((SELECT SUM(unidades) FROM uds), 0)::int AS unidades
        FROM porPedido pp JOIN ped ON ped."id" = pp.pedido`,
    ]);
    const ids = (porCupon ?? []).map((f) => Number(f.id));
    const cupones = ids.length
      ? await this.prisma.cuponTienda.findMany({
          where: { empresaId, id: { in: ids } },
          select: { id: true, codigo: true, descripcion: true, tipo: true, esLote: true, activo: true },
        })
      : [];
    const lotes = cupones.some((c) => c.esLote) ? await this.resumenLotes(empresaId) : new Map<number, ResumenLote>();
    const porId = new Map(cupones.map((c) => [c.id, c]));
    const t = totales?.[0];
    const pedidosDelRango = Number(t?.pedidos ?? 0);
    const filas = (porCupon ?? [])
      .map((f) => {
        const c = porId.get(Number(f.id));
        const lote = c?.esLote ? lotes.get(c.id) : undefined;
        return {
          id: Number(f.id),
          codigo: c?.codigo ?? `#${f.id}`,
          nombre: c?.esLote ? c.descripcion || c.codigo : (c?.codigo ?? `#${f.id}`),
          descripcion: c?.descripcion ?? null,
          tipo: c?.tipo ?? null,
          esLote: !!c?.esLote,
          activo: c?.activo ?? false,
          ...(lote ? { codigosGenerados: lote.codigos, codigosUsados: lote.usados } : {}),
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
          { pedidos: t?.conCupon, unidades: t?.unidades, brutas: t?.brutas, descuento: t?.descuento, netas: t?.netas },
          pedidosDelRango,
        ),
      },
      cupones: filas,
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
      nombre: `cupones-${r.desde}-a-${r.hasta}.csv`,
      csv: csvReporte(
        'Cupón',
        r,
        r.cupones.map((c) => ({
          ...c,
          extra: {
            Tipo: c.esLote ? `LOTE ${c.tipo ?? ''}`.trim() : (c.tipo ?? ''),
            'Códigos usados': c.esLote ? `${c.codigosUsados ?? 0}/${c.codigosGenerados ?? 0}` : '',
          },
        })),
        ['Tipo', 'Códigos usados'],
      ),
    };
  }

  private paraPanel(
    c: {
      fechaInicio: Date | null;
      fechaFin: Date | null;
      valor: unknown;
      montoMinimo: unknown;
      descuentoMaximo: unknown;
    } & Record<string, unknown>,
    usos: { usos: number; descuento: number } | undefined,
    lote: ResumenLote | undefined,
  ) {
    const numOrNull = (v: unknown) => (v == null ? null : Number(v));
    return {
      ...c,
      valor: Number(c.valor ?? 0),
      montoMinimo: numOrNull(c.montoMinimo),
      descuentoMaximo: numOrNull(c.descuentoMaximo),
      // El panel edita fechas calendario de Lima, no instantes.
      fechaInicio: c.fechaInicio ? fechaLima(c.fechaInicio) : null,
      fechaFin: c.fechaFin ? fechaLima(c.fechaFin) : null,
      usos: usos?.usos ?? 0,
      descuentoOtorgado: usos?.descuento ?? 0,
      ...(c.esLote ? { lote: lote ?? { codigos: 0, activos: 0, usados: 0 } } : {}),
    };
  }

  private async asegurarCodigoLibre(empresaId: number, codigo: string, exceptoId?: number) {
    const otro = await this.prisma.cuponTienda.findFirst({
      where: { empresaId, codigo, ...(exceptoId ? { NOT: { id: exceptoId } } : {}) },
      select: { id: true },
    });
    if (otro) throw new ConflictException(`Ya tienes un cupón con el código ${codigo}`);
  }

  /** Reglas entre campos que class-validator no puede ver solo. */
  private async datosValidados(empresaId: number, dto: ReglasCuponTiendaDto & { codigo: string }) {
    const codigo = normalizarCodigoCupon(dto.codigo);
    if (!codigo) throw new BadRequestException('El código es obligatorio');
    const tipo = dto.tipo;
    const valor = Number(dto.valor ?? 0);
    if (tipo === 'PORCENTAJE' && !(valor >= 1 && valor <= 100)) {
      throw new BadRequestException('El porcentaje debe estar entre 1 y 100');
    }
    if (tipo === 'MONTO_FIJO' && !(valor > 0)) {
      throw new BadRequestException('El monto del descuento debe ser mayor a 0');
    }
    const fechaInicio = dto.fechaInicio ? inicioDelDiaLima(dto.fechaInicio) : null;
    const fechaFin = dto.fechaFin ? finDelDiaLima(dto.fechaFin) : null;
    if (fechaInicio && fechaFin && fechaFin < fechaInicio) {
      throw new BadRequestException('La fecha de fin no puede ser anterior a la de inicio');
    }
    const alcance = dto.alcance ?? 'TODO';
    let categoriaIds: number[] = [];
    let productoIds: number[] = [];
    if (alcance === 'CATEGORIAS') {
      categoriaIds = [...new Set((dto.categoriaIds ?? []).map(Number))];
      if (!categoriaIds.length) throw new BadRequestException('Elige al menos una categoría');
      const propias = await this.prisma.categoria.count({ where: { id: { in: categoriaIds }, empresaId } });
      if (propias !== categoriaIds.length) throw new BadRequestException('Alguna categoría no es de tu tienda');
    }
    if (alcance === 'PRODUCTOS') {
      productoIds = [...new Set((dto.productoIds ?? []).map(Number))];
      if (!productoIds.length) throw new BadRequestException('Elige al menos un producto');
      const propios = await this.prisma.producto.count({ where: { id: { in: productoIds }, empresaId } });
      if (propios !== productoIds.length) throw new BadRequestException('Algún producto no es de tu tienda');
    }
    const montoMinimo = dto.montoMinimo != null && Number(dto.montoMinimo) > 0 ? redondear2(Number(dto.montoMinimo)) : null;
    const descuentoMaximo =
      tipo === 'PORCENTAJE' && dto.descuentoMaximo != null && Number(dto.descuentoMaximo) > 0
        ? redondear2(Number(dto.descuentoMaximo))
        : null;
    return {
      codigo,
      descripcion: dto.descripcion?.trim() || null,
      tipo,
      valor: tipo === 'ENVIO_GRATIS' ? 0 : redondear2(valor),
      montoMinimo,
      descuentoMaximo,
      fechaInicio,
      fechaFin,
      usosMaximos: dto.usosMaximos ?? null,
      usosPorCliente: dto.usosPorCliente ?? null,
      soloPrimeraCompra: dto.soloPrimeraCompra === true,
      activo: dto.activo !== false,
      alcance,
      categoriaIds,
      productoIds,
      // Combinación. Un cupón de envío gratis, por defecto, sí va con uno de
      // descuento (es el caso de uso); dos de descuento juntos, solo si se pide.
      combinaConPromociones: dto.combinaConPromociones !== false,
      combinaConCupones: dto.combinaConCupones ?? tipo === 'ENVIO_GRATIS',
      combinaConEnvioGratis: tipo === 'ENVIO_GRATIS' ? false : dto.combinaConEnvioGratis !== false,
    };
  }

  // ==================== CANJE ====================

  /**
   * Evalúa un código contra un carrito ya resuelto por el servidor (precios y
   * variantes reales). Nunca lanza por el cupón: devuelve `valido: false` con
   * el motivo para el comprador.
   */
  async evaluar(
    empresaId: number,
    codigo: unknown,
    lineas: Array<{ productoId: number; subtotal: number }>,
    opts: OpcionesEvaluacion = {},
    db: Db = this.prisma,
  ): Promise<ResultadoCupon & { cuponId?: number; limites?: CuponAplicado['limites'] }> {
    const cupon = await this.buscarParaCanje(db, empresaId, codigo);
    if (!cupon) return evaluarCupon(null, { lineas: [], ahora: new Date(), usos: sinUsos() });

    const usos = await this.contarUsos(db, empresaId, cupon, opts);
    const lineasCupon = cupon.alcance === 'TODO' ? lineas : await lineasConCategorias(db, empresaId, lineas);
    const resultado = evaluarCupon(cupon as unknown as CuponParaEvaluar, {
      lineas: lineasCupon,
      ahora: opts.ahora ?? new Date(),
      usos,
      tipoEntrega: opts.tipoEntrega,
      envioACoordinar: opts.envioACoordinar,
    });
    return {
      ...resultado,
      cuponId: cupon.id,
      limites: {
        usosMaximos: cupon.usosMaximos,
        usosPorCliente: cupon.usosPorCliente,
        soloPrimeraCompra: cupon.soloPrimeraCompra,
      },
    };
  }

  /**
   * El cupón y sus usos para evaluarlo junto con las promociones
   * (promociones/cotizacion-tienda.ts). null si el código no existe.
   */
  async cargarParaCanje(
    empresaId: number,
    codigo: unknown,
    cliente: ClienteDelCupon,
    db: Db = this.prisma,
    opts: { conLotes?: boolean } = {},
  ): Promise<{ cupon: CuponParaEvaluar; usos: UsosDelCupon; limites: CuponAplicado['limites'] } | null> {
    const cupon = await this.buscarParaCanje(db, empresaId, codigo);
    if (!cupon) return null;
    // Sin cupones avanzados en el plan, un código de lote es como uno que no
    // existe ("Cupón no válido"): no se revela que existe ni que está apagado.
    if (opts.conLotes === false && (cupon.cuponPadreId != null || cupon.esLote)) return null;
    const usos = await this.contarUsos(db, empresaId, cupon, cliente);
    return {
      cupon: cupon as unknown as CuponParaEvaluar,
      usos,
      limites: {
        usosMaximos: cupon.usosMaximos,
        usosPorCliente: cupon.usosPorCliente,
        soloPrimeraCompra: cupon.soloPrimeraCompra,
      },
    };
  }

  /**
   * El cupón por su código. Un código de lote se canjea con las reglas que
   * ya tiene copiadas, pero vale solo si el lote (su padre) sigue activo. La
   * fila padre de un lote nunca se canjea (evaluarCupon la rechaza).
   */
  private async buscarParaCanje(db: Db, empresaId: number, codigo: unknown) {
    const normalizado = normalizarCodigoCupon(codigo);
    if (!normalizado) return null;
    const cupon = await db.cuponTienda.findFirst({ where: { empresaId, codigo: normalizado } });
    if (!cupon || cupon.cuponPadreId == null) return cupon;
    const lote = await db.cuponTienda.findFirst({
      where: { id: cupon.cuponPadreId, empresaId },
      select: { activo: true },
    });
    return { ...cupon, activo: cupon.activo && lote?.activo === true };
  }

  /** Igual que `evaluar`, pero lanza CuponNoValidoException si no se puede canjear. */
  async aplicable(
    empresaId: number,
    codigo: unknown,
    lineas: Array<{ productoId: number; subtotal: number }>,
    opts: OpcionesEvaluacion = {},
  ): Promise<CuponAplicado> {
    const r = await this.evaluar(empresaId, codigo, lineas, opts);
    if (!r.valido || r.cuponId == null || !r.codigo || !r.limites) {
      throw new CuponNoValidoException(r.motivo || MENSAJE_CUPON_NO_VALIDO);
    }
    return r as CuponAplicado;
  }

  /**
   * Dentro de la transacción del pedido: bloquea la fila del cupón y recuenta
   * los usos. Dos checkouts que piden el último uso a la vez quedan en fila:
   * el segundo ya ve el pedido del primero. Devuelve el motivo si ya no alcanza.
   */
  async reservarUso(
    tx: Db,
    empresaId: number,
    cupon: Pick<CuponAplicado, 'cuponId' | 'limites'>,
    cliente: ClienteDelCupon,
  ): Promise<string | null> {
    await tx.$queryRaw`SELECT "id" FROM "CuponTienda" WHERE "id" = ${cupon.cuponId} FOR UPDATE`;
    const fila = await tx.cuponTienda.findFirst({
      where: { id: cupon.cuponId, empresaId },
      select: { activo: true, cuponPadreId: true },
    });
    if (!fila?.activo) return MENSAJE_CUPON_NO_VALIDO;
    if (fila.cuponPadreId != null) {
      const lote = await tx.cuponTienda.findFirst({
        where: { id: fila.cuponPadreId, empresaId },
        select: { activo: true },
      });
      if (!lote?.activo) return MENSAJE_CUPON_NO_VALIDO;
    }
    const usos = await this.contarUsos(
      tx,
      empresaId,
      { id: cupon.cuponId, cuponPadreId: fila.cuponPadreId, ...cupon.limites },
      cliente,
    );
    const { usosMaximos, usosPorCliente, soloPrimeraCompra } = cupon.limites;
    if (usosMaximos != null && usos.usosTotales >= usosMaximos) return 'Este cupón ya se agotó';
    if (usos.clienteIdentificado) {
      if (usosPorCliente != null && usos.usosDelCliente >= usosPorCliente) return 'Ya usaste este cupón';
      if (soloPrimeraCompra && usos.pedidosPreviosCliente > 0) return 'Este cupón es solo para tu primera compra';
    }
    return null;
  }

  /**
   * Reactivar un pedido cancelado con cupón vuelve a gastar un uso. Solo se
   * miran los límites de usos (totales y por cliente): apagar o vencer el
   * cupón después no impide recuperar un pedido que se hizo cuando valía, y
   * "primera compra" ya se cumplió al crearlo. Bloquea la fila como al crear.
   */
  async motivoParaReactivar(
    tx: Db,
    empresaId: number,
    pedido: { cuponId: number } & ClienteDelCupon,
  ): Promise<string | null> {
    await tx.$queryRaw`SELECT "id" FROM "CuponTienda" WHERE "id" = ${pedido.cuponId} FOR UPDATE`;
    const cupon = await tx.cuponTienda.findFirst({
      where: { id: pedido.cuponId, empresaId },
      select: { id: true, usosMaximos: true, usosPorCliente: true, cuponPadreId: true },
    });
    if (!cupon) return null;
    const usos = await this.contarUsos(tx, empresaId, cupon, pedido);
    if (cupon.usosMaximos != null && usos.usosTotales >= cupon.usosMaximos) return 'Este cupón ya se agotó';
    if (usos.clienteIdentificado && cupon.usosPorCliente != null && usos.usosDelCliente >= cupon.usosPorCliente) {
      return 'Ya usaste este cupón';
    }
    return null;
  }

  private async contarUsos(
    db: Db,
    empresaId: number,
    cupon: {
      id: number;
      usosMaximos?: number | null;
      usosPorCliente?: number | null;
      soloPrimeraCompra?: boolean | null;
      cuponPadreId?: number | null;
    },
    cliente: ClienteDelCupon,
  ): Promise<UsosDelCupon> {
    const usosTotales =
      cupon.usosMaximos != null
        ? await db.pedidoTienda.count({
            where: { empresaId, ...conCupon(cupon.id), estado: { not: ESTADO_CANCELADO } },
          })
        : 0;
    const celular = normalizarCelularCupon(cliente.celular);
    const documento = normalizarDocumentoCupon(cliente.documento);
    const clienteIdentificado = !!(celular || documento);
    const usosDelCliente =
      clienteIdentificado && cupon.usosPorCliente != null
        ? await this.pedidosDelCliente(db, empresaId, celular, documento, cupon.id, cupon.cuponPadreId ?? null)
        : 0;
    const pedidosPreviosCliente =
      clienteIdentificado && cupon.soloPrimeraCompra
        ? await this.pedidosDelCliente(db, empresaId, celular, documento, null, null)
        : 0;
    return { usosTotales, usosDelCliente, pedidosPreviosCliente, clienteIdentificado };
  }

  /**
   * Pedidos no cancelados del mismo comprador. El celular se compara por sus
   * últimos 9 dígitos (los pedidos viejos lo guardan como se escribió: con
   * +51, espacios o guiones) y el documento sin separadores. En un código de
   * lote, "usos por cliente" es por lote: cuenta cualquier código del lote
   * (un cliente no junta 5 códigos de bienvenida para usarlos todos).
   */
  private async pedidosDelCliente(
    db: Db,
    empresaId: number,
    celular: string | null,
    documento: string | null,
    cuponId: number | null,
    loteId: number | null,
  ): Promise<number> {
    const porCelular = celular
      ? Prisma.sql`RIGHT(regexp_replace("clienteTelefono", '[^0-9]', '', 'g'), 9) = ${celular}`
      : Prisma.sql`FALSE`;
    const porDocumento = documento
      ? Prisma.sql`upper(regexp_replace(COALESCE("clienteDocumento", ''), '[^0-9A-Za-z]', '', 'g')) = ${documento}`
      : Prisma.sql`FALSE`;
    const delCupon =
      loteId != null
        ? Prisma.sql`AND EXISTS (SELECT 1 FROM "CuponTienda" c WHERE c."cuponPadreId" = ${loteId} AND (c."id" = "PedidoTienda"."cuponId" OR c."id" = ANY("PedidoTienda"."cuponIds")))`
        : cuponId != null
          ? Prisma.sql`AND ("cuponId" = ${cuponId} OR ${cuponId} = ANY("cuponIds"))`
          : Prisma.empty;
    const filas = await db.$queryRaw<Array<{ n: number }>>`
      SELECT COUNT(*)::int AS n FROM "PedidoTienda"
      WHERE "empresaId" = ${empresaId}
        AND "estado" <> 'CANCELADO'
        AND (${porCelular} OR ${porDocumento})
        ${delCupon}`;
    return Number(filas?.[0]?.n ?? 0);
  }
}

export interface ResumenLote {
  codigos: number;
  activos: number;
  usados: number;
}

interface FilaCodigoLote {
  id: number;
  codigo: string;
  activo: boolean;
  usosMaximos: number | null;
  usos: number;
  ultimo: Date | null;
}

/** Código del lote para el panel: estado legible y último uso en hora de Lima. */
function paraCodigo(f: FilaCodigoLote) {
  const usos = Number(f.usos ?? 0);
  const agotado = f.usosMaximos != null && usos >= f.usosMaximos;
  const ultimo = f.ultimo ? new Date(f.ultimo) : null;
  return {
    id: Number(f.id),
    codigo: f.codigo,
    activo: !!f.activo,
    usos,
    usosMaximos: f.usosMaximos == null ? null : Number(f.usosMaximos),
    estado: !f.activo ? 'DESACTIVADO' : agotado ? 'USADO' : usos > 0 ? 'EN_USO' : 'DISPONIBLE',
    ultimoUso: ultimo
      ? new Intl.DateTimeFormat('es-PE', {
          timeZone: 'America/Lima',
          dateStyle: 'short',
          timeStyle: 'short',
        }).format(ultimo)
      : null,
  };
}

const sinUsos = (): UsosDelCupon => ({
  usosTotales: 0,
  usosDelCliente: 0,
  pedidosPreviosCliente: 0,
  clienteIdentificado: false,
});
