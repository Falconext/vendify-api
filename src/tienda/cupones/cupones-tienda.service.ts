import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  evaluarCupon,
  fechaLima,
  finDelDiaLima,
  inicioDelDiaLima,
  MENSAJE_CUPON_NO_VALIDO,
  normalizarCelularCupon,
  normalizarCodigoCupon,
  normalizarDocumentoCupon,
  redondear2,
  type CuponParaEvaluar,
  type LineaParaCupon,
  type ResultadoCupon,
  type UsosDelCupon,
} from './cupon-tienda';
import type { GuardarCuponTiendaDto } from './dto/cupon-tienda.dto';

/** Cliente de Prisma o la transacción en curso. */
type Db = Pick<PrismaService, 'cuponTienda' | 'pedidoTienda' | 'producto' | 'categoria' | '$queryRaw'>;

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

  async listar(empresaId: number) {
    const cupones = await this.prisma.cuponTienda.findMany({
      where: { empresaId },
      orderBy: [{ activo: 'desc' }, { creadoEn: 'desc' }],
    });
    if (!cupones.length) return [];
    const usos = await this.prisma.pedidoTienda.groupBy({
      by: ['cuponId'],
      where: {
        empresaId,
        cuponId: { in: cupones.map((c) => c.id) },
        estado: { not: ESTADO_CANCELADO },
      },
      _count: { _all: true },
      _sum: { descuentoCupon: true },
    });
    const porCupon = new Map(usos.map((u) => [u.cuponId, u]));
    return cupones.map((c) => this.paraPanel(c, porCupon.get(c.id)));
  }

  async obtener(empresaId: number, id: number) {
    const cupon = await this.prisma.cuponTienda.findFirst({ where: { id, empresaId } });
    if (!cupon) throw new NotFoundException('Cupón no encontrado');
    return this.paraPanel(cupon, undefined);
  }

  async crear(empresaId: number, dto: GuardarCuponTiendaDto) {
    const data = await this.datosValidados(empresaId, dto);
    await this.asegurarCodigoLibre(empresaId, data.codigo);
    const creado = await this.prisma.cuponTienda.create({ data: { ...data, empresaId } });
    return this.paraPanel(creado, undefined);
  }

  async actualizar(empresaId: number, id: number, dto: GuardarCuponTiendaDto) {
    const actual = await this.prisma.cuponTienda.findFirst({ where: { id, empresaId } });
    if (!actual) throw new NotFoundException('Cupón no encontrado');
    const data = await this.datosValidados(empresaId, dto);
    if (data.codigo !== actual.codigo) await this.asegurarCodigoLibre(empresaId, data.codigo, id);
    const editado = await this.prisma.cuponTienda.update({ where: { id }, data });
    return this.paraPanel(editado, undefined);
  }

  async cambiarEstado(empresaId: number, id: number, activo: boolean) {
    const actual = await this.prisma.cuponTienda.findFirst({ where: { id, empresaId }, select: { id: true } });
    if (!actual) throw new NotFoundException('Cupón no encontrado');
    const editado = await this.prisma.cuponTienda.update({ where: { id }, data: { activo } });
    return this.paraPanel(editado, undefined);
  }

  /** Solo se borra un cupón sin pedidos: con historial se desactiva. */
  async eliminar(empresaId: number, id: number) {
    const actual = await this.prisma.cuponTienda.findFirst({ where: { id, empresaId }, select: { id: true } });
    if (!actual) throw new NotFoundException('Cupón no encontrado');
    const pedidos = await this.prisma.pedidoTienda.count({ where: { empresaId, cuponId: id } });
    if (pedidos > 0) {
      throw new BadRequestException(
        'Este cupón ya se usó en pedidos: desactívalo para que no se pueda canjear y conservar su historial.',
      );
    }
    await this.prisma.cuponTienda.delete({ where: { id } });
    return { eliminado: true };
  }

  private paraPanel(
    c: {
      fechaInicio: Date | null;
      fechaFin: Date | null;
      valor: unknown;
      montoMinimo: unknown;
      descuentoMaximo: unknown;
    } & Record<string, unknown>,
    usos: { _count: { _all: number }; _sum: { descuentoCupon: unknown } } | undefined,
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
      usos: usos?._count._all ?? 0,
      descuentoOtorgado: redondear2(Number(usos?._sum.descuentoCupon ?? 0)),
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
  private async datosValidados(empresaId: number, dto: GuardarCuponTiendaDto) {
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
    const normalizado = normalizarCodigoCupon(codigo);
    const cupon = normalizado
      ? await db.cuponTienda.findFirst({ where: { empresaId, codigo: normalizado } })
      : null;
    if (!cupon) return evaluarCupon(null, { lineas: [], ahora: new Date(), usos: sinUsos() });

    const usos = await this.contarUsos(db, empresaId, cupon, opts);
    const lineasCupon = cupon.alcance === 'TODO' ? lineas : await this.conCategorias(db, empresaId, lineas);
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
      select: { activo: true },
    });
    if (!fila?.activo) return MENSAJE_CUPON_NO_VALIDO;
    const usos = await this.contarUsos(tx, empresaId, { id: cupon.cuponId, ...cupon.limites }, cliente);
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
      select: { id: true, usosMaximos: true, usosPorCliente: true },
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
    cupon: { id: number; usosMaximos?: number | null; usosPorCliente?: number | null; soloPrimeraCompra?: boolean | null },
    cliente: ClienteDelCupon,
  ): Promise<UsosDelCupon> {
    const usosTotales =
      cupon.usosMaximos != null
        ? await db.pedidoTienda.count({
            where: { empresaId, cuponId: cupon.id, estado: { not: ESTADO_CANCELADO } },
          })
        : 0;
    const celular = normalizarCelularCupon(cliente.celular);
    const documento = normalizarDocumentoCupon(cliente.documento);
    const clienteIdentificado = !!(celular || documento);
    const usosDelCliente =
      clienteIdentificado && cupon.usosPorCliente != null
        ? await this.pedidosDelCliente(db, empresaId, celular, documento, cupon.id)
        : 0;
    const pedidosPreviosCliente =
      clienteIdentificado && cupon.soloPrimeraCompra
        ? await this.pedidosDelCliente(db, empresaId, celular, documento, null)
        : 0;
    return { usosTotales, usosDelCliente, pedidosPreviosCliente, clienteIdentificado };
  }

  /**
   * Pedidos no cancelados del mismo comprador. El celular se compara por sus
   * últimos 9 dígitos (los pedidos viejos lo guardan como se escribió: con
   * +51, espacios o guiones) y el documento sin separadores.
   */
  private async pedidosDelCliente(
    db: Db,
    empresaId: number,
    celular: string | null,
    documento: string | null,
    cuponId: number | null,
  ): Promise<number> {
    const porCelular = celular
      ? Prisma.sql`RIGHT(regexp_replace("clienteTelefono", '[^0-9]', '', 'g'), 9) = ${celular}`
      : Prisma.sql`FALSE`;
    const porDocumento = documento
      ? Prisma.sql`upper(regexp_replace(COALESCE("clienteDocumento", ''), '[^0-9A-Za-z]', '', 'g')) = ${documento}`
      : Prisma.sql`FALSE`;
    const delCupon = cuponId != null ? Prisma.sql`AND "cuponId" = ${cuponId}` : Prisma.empty;
    const filas = await db.$queryRaw<Array<{ n: number }>>`
      SELECT COUNT(*)::int AS n FROM "PedidoTienda"
      WHERE "empresaId" = ${empresaId}
        AND "estado" <> 'CANCELADO'
        AND (${porCelular} OR ${porDocumento})
        ${delCupon}`;
    return Number(filas?.[0]?.n ?? 0);
  }

  /**
   * Categorías de cada línea para los cupones por categoría o producto: la
   * principal, las extra y sus madres; si la línea es una variante, las del
   * producto padre (las variantes no suelen tener categoría propia).
   */
  private async conCategorias(
    db: Db,
    empresaId: number,
    lineas: Array<{ productoId: number; subtotal: number }>,
  ): Promise<LineaParaCupon[]> {
    const ids = [...new Set(lineas.map((l) => l.productoId))];
    const productos = await db.producto.findMany({
      where: { id: { in: ids }, empresaId },
      select: {
        id: true,
        productoPadreId: true,
        categoriaId: true,
        categoriasExtra: { select: { categoriaId: true } },
        productoPadre: { select: { categoriaId: true, categoriasExtra: { select: { categoriaId: true } } } },
      },
    });
    const directas = new Map<number, { padre: number | null; categorias: number[] }>();
    const todas = new Set<number>();
    for (const p of productos) {
      const cats = [
        p.categoriaId,
        ...p.categoriasExtra.map((c) => c.categoriaId),
        p.productoPadre?.categoriaId,
        ...(p.productoPadre?.categoriasExtra ?? []).map((c) => c.categoriaId),
      ].filter((c): c is number => typeof c === 'number');
      cats.forEach((c) => todas.add(c));
      directas.set(p.id, { padre: p.productoPadreId, categorias: cats });
    }
    // Subcategoría → también cuenta como su categoría madre.
    const madres = todas.size
      ? await db.categoria.findMany({
          where: { id: { in: [...todas] }, padreId: { not: null } },
          select: { id: true, padreId: true },
        })
      : [];
    const madreDe = new Map(madres.map((m) => [m.id, m.padreId as number]));
    return lineas.map((l) => {
      const info = directas.get(l.productoId);
      const cats = info?.categorias ?? [];
      return {
        ...l,
        productoPadreId: info?.padre ?? null,
        categoriaIds: [...new Set([...cats, ...cats.map((c) => madreDe.get(c)).filter((c): c is number => c != null)])],
      };
    });
  }
}

const sinUsos = (): UsosDelCupon => ({
  usosTotales: 0,
  usosDelCliente: 0,
  pedidosPreviosCliente: 0,
  clienteIdentificado: false,
});
