import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { WhatsAppService } from '../../whatsapp/whatsapp.service';
import { NotificacionesService } from '../../notificaciones/notificaciones.service';
import { TiendaService } from '../tienda.service';
import { exigirFuncionPublica, funcionesDeEmpresa } from '../funciones-tienda';
import { exigirDistrito, leerZonasEnvio } from '../envio-tienda.util';
import { precioLineaTienda } from '../precio-tienda';
import type { CrearPedidoDto } from '../dto/crear-pedido.dto';
import { urlTienda, type TiendaRetencion } from '../retencion/tienda-de-slug';
import type { ClienteAutenticado } from '../retencion/cuenta-cliente.service';
import {
  CANTIDAD_MAXIMA,
  DIAS_MAXIMOS_PRIMERA_ENTREGA,
  FRECUENCIAS,
  MAX_INTENTOS_CICLO,
  MAX_SUSCRIPCIONES_POR_CLIENTE,
  NOMBRE_FRECUENCIA,
  dateAFecha,
  descuentoRecurrenteDe,
  esErrorDeStock,
  esFechaValida,
  esFrecuencia,
  esMedioRecurrente,
  fechaADate,
  fechaAlReanudar,
  fechaLarga,
  hoyLima,
  ingresoMensual,
  mediosDeTienda,
  normalizarDescuento,
  proximaDespuesDe,
  sumarDias,
  textoPedidoGenerado,
  textoSinStock,
  type Frecuencia,
  type MedioRecurrente,
} from './recurrentes-tienda';
import type {
  ActualizarSuscripcionDto,
  GuardarPlanRecurrenteDto,
  ListarProductosRecurrentesDto,
  ListarSuscripcionesDto,
  SuscribirseDto,
} from './dto/recurrentes-tienda.dto';

const POR_PAGINA = 50;
/** Suscripciones por corrida del cron (WhatsApp tiene límites por número). */
const MAX_POR_CORRIDA = 300;
/** Un ciclo "procesando" más viejo que esto quedó colgado (el proceso se cayó). */
const CICLO_COLGADO_MS = 30 * 60_000;

type CompraFila = Prisma.CompraRecurrenteTiendaGetPayload<object>;

export type ResultadoCiclo =
  | { estado: 'GENERADO'; pedidoId: number; codigoSeguimiento: string; total: number }
  | { estado: 'SIN_STOCK' | 'FALLIDO' | 'OMITIDO'; motivo: string }
  | { estado: 'YA_GENERADO' | 'OCUPADO' | 'ESPERA' | 'NO_TOCA' | 'SIN_FUNCION' };

/** 07:00 de Lima de esa fecha (12:00 UTC): cuándo se reintenta un ciclo sin stock. */
const sieteDeLaManana = (fecha: string) => new Date(`${fecha}T12:00:00.000Z`);

const esUnico = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/**
 * Compras recurrentes (tienda/recurrentes). Función del plan
 * `tieneComprasRecurrentesTienda`, que requiere Retención (la cuenta del
 * comprador).
 *
 * Cada hora entre 7 a. m. y 8 p. m. (Lima) se generan los pedidos del día. El
 * ciclo (suscripción + fecha) tiene clave única y se "reclama" antes de crear
 * el pedido: dos corridas simultáneas o repetidas nunca generan dos pedidos
 * del mismo ciclo. Sin stock: no se crea el pedido, se avisa al comprador y al
 * negocio y se reintenta al día siguiente (hasta 3 días; luego ese ciclo se
 * salta y la suscripción sigue).
 */
@Injectable()
export class RecurrentesTiendaService {
  private readonly logger = new Logger(RecurrentesTiendaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tienda: TiendaService,
    @Optional() private readonly whatsapp?: WhatsAppService,
    @Optional() private readonly notificaciones?: NotificacionesService,
  ) {}

  private async exigirFuncion(empresaId: number) {
    exigirFuncionPublica(await funcionesDeEmpresa(this.prisma, empresaId), 'recurrentes');
  }

  /** Medios de pago que el pedido recurrente puede usar en esta tienda. */
  private async mediosPermitidos(empresaId: number): Promise<MedioRecurrente[]> {
    const e = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: {
        aceptaEfectivo: true,
        yapeNumero: true,
        yapeQrUrl: true,
        plinNumero: true,
        plinQrUrl: true,
        _count: { select: { cuentasBancarias: { where: { activo: true } } } },
      },
    });
    return e ? mediosDeTienda({ ...e, cuentasBancarias: e._count.cuentasBancarias }) : [];
  }

  // ─── Tienda pública ──────────────────────────────────────────────────────

  /** Lo que la ficha necesita para ofrecer "Suscríbete y ahorra" (sin sesión). */
  async oferta(tienda: TiendaRetencion, productoId: number) {
    await this.exigirFuncion(tienda.id);
    const plan = await this.prisma.planRecurrenteProducto.findFirst({
      where: { productoId, empresaId: tienda.id, activo: true, producto: { publicarEnTienda: true, estado: 'ACTIVO' } },
      include: {
        producto: {
          select: {
            id: true,
            descripcion: true,
            precioUnitario: true,
            precioOferta: true,
            fechaInicioOferta: true,
            fechaFinOferta: true,
            variantes: { where: { estado: 'ACTIVO' }, select: { id: true, descripcion: true, precioUnitario: true } },
          },
        },
      },
    });
    if (!plan || !plan.frecuencias.length) return { disponible: false as const };
    const [medios, empresa] = await Promise.all([
      this.mediosPermitidos(tienda.id),
      this.prisma.empresa.findUnique({
        where: { id: tienda.id },
        select: { aceptaRecojo: true, aceptaEnvio: true, envioACoordinar: true, zonasEnvio: true, minimoCompra: true },
      }),
    ]);
    const p = plan.producto;
    return {
      disponible: medios.length > 0,
      productoId: p.id,
      descripcion: p.descripcion,
      precio: precioLineaTienda(p, { esVariante: false }),
      descuentoPct: Number(plan.descuentoPct),
      frecuencias: FRECUENCIAS.filter((f) => plan.frecuencias.includes(f)),
      variantes: p.variantes.map((v) => ({ id: v.id, descripcion: v.descripcion, precio: Number(v.precioUnitario ?? 0) })),
      medios,
      entrega: {
        recojo: !!empresa?.aceptaRecojo,
        envio: !!empresa?.aceptaEnvio,
        tieneZonas: !empresa?.envioACoordinar && leerZonasEnvio(empresa?.zonasEnvio).length > 0,
      },
      minimoCompra: Number(empresa?.minimoCompra ?? 0),
    };
  }

  async misSuscripciones(tienda: TiendaRetencion, cliente: ClienteAutenticado) {
    await this.exigirFuncion(tienda.id);
    const [filas, medios] = await Promise.all([
      this.prisma.compraRecurrenteTienda.findMany({
        where: { empresaId: tienda.id, clienteTiendaId: cliente.id },
        orderBy: [{ estado: 'asc' }, { proximaFecha: 'asc' }, { id: 'desc' }],
        take: 100,
        include: {
          producto: {
            select: {
              descripcion: true,
              imagenUrl: true,
              precioUnitario: true,
              precioOferta: true,
              fechaInicioOferta: true,
              fechaFinOferta: true,
              planRecurrente: { select: { frecuencias: true, descuentoPct: true, activo: true } },
            },
          },
          pedidos: { orderBy: { id: 'desc' }, take: 1, select: { codigoSeguimiento: true, creadoEn: true, total: true } },
        },
      }),
      this.mediosPermitidos(tienda.id),
    ]);
    const variantes = await this.variantesDe(filas);
    return filas.map((c) => {
      const variante = c.varianteId ? variantes.get(c.varianteId) : null;
      const precio = variante ? Number(variante.precioUnitario ?? 0) : precioLineaTienda(c.producto, { esVariante: false });
      const pct = Number(c.producto.planRecurrente?.descuentoPct ?? 0);
      const bruto = precio * c.cantidad;
      return {
        id: c.id,
        productoId: c.productoId,
        varianteId: c.varianteId,
        producto: variante?.descripcion || c.producto.descripcion,
        imagenUrl: c.producto.imagenUrl,
        cantidad: c.cantidad,
        frecuencia: c.frecuencia,
        estado: c.estado,
        proximaFecha: dateAFecha(c.proximaFecha),
        tipoEntrega: c.tipoEntrega,
        direccion: c.direccion,
        medioPago: c.medioPago,
        descuentoPct: pct,
        totalEstimado: Math.round((bruto - descuentoRecurrenteDe(bruto, pct)) * 100) / 100,
        pedidosGenerados: c.pedidosGenerados,
        ultimoAviso: c.ultimoAviso,
        ultimoPedido: c.pedidos[0]
          ? { codigoSeguimiento: c.pedidos[0].codigoSeguimiento, creadoEn: c.pedidos[0].creadoEn, total: Number(c.pedidos[0].total) }
          : null,
        frecuenciasPermitidas: c.producto.planRecurrente?.frecuencias?.length
          ? FRECUENCIAS.filter((f) => c.producto.planRecurrente!.frecuencias.includes(f) || f === c.frecuencia)
          : [c.frecuencia],
        mediosPermitidos: medios.includes(c.medioPago as MedioRecurrente) ? medios : [...medios, c.medioPago],
      };
    });
  }

  private async variantesDe(filas: Array<{ varianteId: number | null }>) {
    const ids = [...new Set(filas.map((f) => f.varianteId).filter((v): v is number => !!v))];
    if (!ids.length) return new Map<number, { descripcion: string; precioUnitario: Prisma.Decimal | null }>();
    const vs = await this.prisma.producto.findMany({ where: { id: { in: ids } }, select: { id: true, descripcion: true, precioUnitario: true } });
    return new Map(vs.map((v) => [v.id, v]));
  }

  async suscribirse(tienda: TiendaRetencion, cliente: ClienteAutenticado, dto: SuscribirseDto, ahora = new Date()) {
    await this.exigirFuncion(tienda.id);
    const plan = await this.prisma.planRecurrenteProducto.findFirst({
      where: { productoId: dto.productoId, empresaId: tienda.id, activo: true, producto: { publicarEnTienda: true, estado: 'ACTIVO' } },
      include: {
        producto: {
          select: {
            id: true,
            descripcion: true,
            precioUnitario: true,
            precioOferta: true,
            fechaInicioOferta: true,
            fechaFinOferta: true,
            variantes: { where: { estado: 'ACTIVO' }, select: { id: true, precioUnitario: true } },
          },
        },
      },
    });
    if (!plan) throw new BadRequestException('Este producto no se ofrece en compra recurrente.');
    if (!esFrecuencia(dto.frecuencia) || !plan.frecuencias.includes(dto.frecuencia)) {
      throw new BadRequestException('Esa frecuencia no está disponible para este producto.');
    }
    const hoy = hoyLima(ahora);
    const primera = dto.primeraFecha || hoy;
    if (!esFechaValida(primera) || primera < hoy || primera > sumarDias(hoy, DIAS_MAXIMOS_PRIMERA_ENTREGA)) {
      throw new BadRequestException(`La primera entrega debe ser entre hoy y los próximos ${DIAS_MAXIMOS_PRIMERA_ENTREGA} días.`);
    }
    const cantidad = Math.trunc(Number(dto.cantidad));
    if (!(cantidad >= 1 && cantidad <= CANTIDAD_MAXIMA)) throw new BadRequestException('La cantidad no es válida.');

    // Variante: si el producto las tiene, hay que elegir una.
    const variantes = plan.producto.variantes;
    let varianteId: number | null = null;
    if (variantes.length) {
      const v = variantes.find((x) => x.id === Number(dto.varianteId));
      if (!v) throw new BadRequestException('Elige la presentación (talla, color…) que quieres recibir.');
      varianteId = v.id;
    } else if (dto.varianteId && dto.varianteId !== plan.producto.id) {
      throw new BadRequestException('La presentación elegida ya no está disponible.');
    }

    const medios = await this.mediosPermitidos(tienda.id);
    if (!esMedioRecurrente(dto.medioPago) || !medios.includes(dto.medioPago)) {
      throw new BadRequestException('Elige un medio de pago que acepte la tienda.');
    }

    const [empresa, cuenta, abiertas] = await Promise.all([
      this.prisma.empresa.findUniqueOrThrow({
        where: { id: tienda.id },
        select: { aceptaRecojo: true, aceptaEnvio: true, envioACoordinar: true, zonasEnvio: true, envioSoloZonas: true, minimoCompra: true },
      }),
      this.prisma.clienteTienda.findUniqueOrThrow({ where: { id: cliente.id }, include: { direcciones: true } }),
      this.prisma.compraRecurrenteTienda.findMany({
        where: { empresaId: tienda.id, clienteTiendaId: cliente.id, estado: { in: ['ACTIVA', 'PAUSADA'] } },
        select: { productoId: true, varianteId: true },
      }),
    ]);
    if (!cuenta.celular) {
      throw new BadRequestException('Agrega tu celular en Mi cuenta → Mis datos: ahí te avisamos de cada pedido.');
    }
    if (abiertas.length >= MAX_SUSCRIPCIONES_POR_CLIENTE) {
      throw new BadRequestException(`Puedes tener hasta ${MAX_SUSCRIPCIONES_POR_CLIENTE} compras recurrentes en esta tienda.`);
    }
    if (abiertas.some((a) => a.productoId === plan.productoId && (a.varianteId ?? null) === varianteId)) {
      throw new ConflictException('Ya tienes una compra recurrente de este producto. Cámbiala en Mi cuenta → Mis compras recurrentes.');
    }

    // Entrega: lo que acepta la tienda, con una dirección guardada si es envío.
    let direccion: string | null = null;
    let referencia: string | null = null;
    let ubigeoEnvio: string | null = null;
    if (dto.tipoEntrega === 'RECOJO') {
      if (!empresa.aceptaRecojo) throw new BadRequestException('Esta tienda no acepta pedidos para recojo.');
    } else {
      if (!empresa.aceptaEnvio) throw new BadRequestException('Esta tienda no acepta pedidos con envío.');
      const d = cuenta.direcciones.find((x) => x.id === Number(dto.direccionId));
      if (!d) throw new BadRequestException('Elige una de tus direcciones guardadas para el envío.');
      direccion = d.direccion;
      referencia = d.referencia;
      ubigeoEnvio = dto.ubigeoEnvio || null;
      exigirDistrito(empresa, ubigeoEnvio);
    }

    const precio = varianteId
      ? Number(variantes.find((v) => v.id === varianteId)!.precioUnitario ?? 0)
      : precioLineaTienda(plan.producto, { esVariante: false }, ahora);
    const minimo = Number(empresa.minimoCompra ?? 0);
    if (minimo > 0 && precio * cantidad < minimo) {
      throw new BadRequestException(`El monto mínimo de pedido es S/ ${minimo.toFixed(2)}: sube la cantidad.`);
    }


    const compra = await this.prisma.compraRecurrenteTienda.create({
      data: {
        empresaId: tienda.id,
        clienteTiendaId: cliente.id,
        productoId: plan.productoId,
        varianteId,
        cantidad,
        frecuencia: dto.frecuencia,
        proximaFecha: fechaADate(primera),
        diaMes: Number(primera.slice(8, 10)),
        tipoEntrega: dto.tipoEntrega,
        direccion,
        referencia,
        ubigeoEnvio,
        medioPago: dto.medioPago,
        sedeId: dto.sedeId ?? null,
      },
    });

    // Primera entrega hoy: el pedido sale ya. Si no se puede (sin stock, fuera
    // de zona…), la suscripción no queda creada y el comprador ve por qué.
    let primerPedido: { codigoSeguimiento: string; total: number } | null = null;
    if (primera === hoy) {
      try {
        const r = await this.generarCiclo(compra, ahora, { primera: true });
        if (r.estado === 'GENERADO') primerPedido = { codigoSeguimiento: r.codigoSeguimiento, total: r.total };
      } catch (e) {
        await this.prisma.compraRecurrenteTienda.delete({ where: { id: compra.id } }).catch(() => undefined);
        const msg = (e as Error)?.message || 'No se pudo crear el pedido.';
        throw new BadRequestException(
          esErrorDeStock(msg) ? `${msg}. Elige una fecha más adelante para la primera entrega.` : msg,
        );
      }
    }
    const fila = await this.prisma.compraRecurrenteTienda.findUniqueOrThrow({ where: { id: compra.id } });
    return { id: fila.id, estado: fila.estado, proximaFecha: dateAFecha(fila.proximaFecha), primerPedido };
  }

  private async propia(tienda: TiendaRetencion, cliente: ClienteAutenticado, id: number) {
    const c = await this.prisma.compraRecurrenteTienda.findFirst({
      where: { id, empresaId: tienda.id, clienteTiendaId: cliente.id },
      include: { producto: { select: { planRecurrente: { select: { frecuencias: true } } } } },
    });
    if (!c) throw new NotFoundException('Compra recurrente no encontrada');
    return c;
  }

  async actualizarMia(tienda: TiendaRetencion, cliente: ClienteAutenticado, id: number, dto: ActualizarSuscripcionDto) {
    await this.exigirFuncion(tienda.id);
    const c = await this.propia(tienda, cliente, id);
    if (c.estado === 'CANCELADA') throw new BadRequestException('Esta compra recurrente ya está cancelada.');
    const data: Prisma.CompraRecurrenteTiendaUpdateInput = {};
    if (dto.frecuencia !== undefined && dto.frecuencia !== c.frecuencia) {
      const permitidas = c.producto.planRecurrente?.frecuencias ?? [];
      if (!esFrecuencia(dto.frecuencia) || !permitidas.includes(dto.frecuencia)) {
        throw new BadRequestException('Esa frecuencia no está disponible para este producto.');
      }
      data.frecuencia = dto.frecuencia;
      // Mensual: el ancla pasa a ser el día de la próxima entrega.
      if (dto.frecuencia === 'CADA_MES') data.diaMes = c.proximaFecha.getUTCDate();
    }
    if (dto.cantidad !== undefined) data.cantidad = dto.cantidad;
    if (dto.medioPago !== undefined && dto.medioPago !== c.medioPago) {
      if (!esMedioRecurrente(dto.medioPago) || !(await this.mediosPermitidos(tienda.id)).includes(dto.medioPago)) {
        throw new BadRequestException('Elige un medio de pago que acepte la tienda.');
      }
      data.medioPago = dto.medioPago;
    }
    await this.prisma.compraRecurrenteTienda.update({ where: { id: c.id }, data });
    return { ok: true };
  }

  async accionMia(
    tienda: TiendaRetencion,
    cliente: ClienteAutenticado,
    id: number,
    accion: 'pausar' | 'reanudar' | 'saltar' | 'cancelar',
    ahora = new Date(),
  ) {
    await this.exigirFuncion(tienda.id);
    const c = await this.propia(tienda, cliente, id);
    return this.aplicarAccion(c, accion, 'CLIENTE', ahora);
  }

  private async aplicarAccion(
    c: CompraFila,
    accion: 'pausar' | 'reanudar' | 'saltar' | 'cancelar',
    quien: 'CLIENTE' | 'NEGOCIO',
    ahora: Date,
  ) {
    if (c.estado === 'CANCELADA') throw new BadRequestException('Esta compra recurrente ya está cancelada.');
    const hoy = hoyLima(ahora);
    const proxima = dateAFecha(c.proximaFecha);
    switch (accion) {
      case 'pausar':
        if (c.estado !== 'PAUSADA') {
          await this.prisma.compraRecurrenteTienda.update({ where: { id: c.id }, data: { estado: 'PAUSADA', pausadaEn: ahora } });
        }
        break;
      case 'reanudar':
        if (c.estado === 'PAUSADA') {
          await this.prisma.compraRecurrenteTienda.update({
            where: { id: c.id },
            data: { estado: 'ACTIVA', pausadaEn: null, ultimoAviso: null, proximaFecha: fechaADate(fechaAlReanudar(proxima, hoy)) },
          });
        }
        break;
      case 'saltar': {
        if (c.estado !== 'ACTIVA') throw new BadRequestException('Solo puedes saltar la próxima entrega de una compra activa.');
        // El ciclo saltado queda registrado: el cron ya no lo genera.
        const fecha = fechaADate(proxima);
        const motivo = quien === 'CLIENTE' ? 'Saltada por el cliente' : 'Saltada por el negocio';
        await this.prisma.cicloCompraRecurrenteTienda.upsert({
          where: { compraRecurrenteId_fechaCiclo: { compraRecurrenteId: c.id, fechaCiclo: fecha } },
          create: { compraRecurrenteId: c.id, fechaCiclo: fecha, estado: 'OMITIDO', motivo },
          update: { estado: 'OMITIDO', motivo },
        });
        await this.prisma.compraRecurrenteTienda.updateMany({
          where: { id: c.id, proximaFecha: fecha },
          data: { proximaFecha: fechaADate(proximaDespuesDe(proxima, c.frecuencia as Frecuencia, c.diaMes, sumarDias(hoy, -1))) },
        });
        break;
      }
      case 'cancelar':
        await this.prisma.compraRecurrenteTienda.update({
          where: { id: c.id },
          data: { estado: 'CANCELADA', canceladaEn: ahora, canceladaPor: quien },
        });
        break;
    }
    const fila = await this.prisma.compraRecurrenteTienda.findUniqueOrThrow({ where: { id: c.id } });
    return { id: fila.id, estado: fila.estado, proximaFecha: dateAFecha(fila.proximaFecha) };
  }

  // ─── Panel ───────────────────────────────────────────────────────────────

  async productos(empresaId: number, q: ListarProductosRecurrentesDto = {}) {
    const busqueda = String(q.q ?? '').trim();
    const where: Prisma.ProductoWhereInput = {
      empresaId,
      productoPadreId: null,
      estado: 'ACTIVO',
      ...(busqueda
        ? { OR: [{ descripcion: { contains: busqueda, mode: 'insensitive' } }, { codigo: { contains: busqueda, mode: 'insensitive' } }] }
        : { planRecurrente: { isNot: null } }),
    };
    const productos = await this.prisma.producto.findMany({
      where,
      select: {
        id: true,
        codigo: true,
        descripcion: true,
        imagenUrl: true,
        precioUnitario: true,
        precioOferta: true,
        fechaInicioOferta: true,
        fechaFinOferta: true,
        publicarEnTienda: true,
        planRecurrente: { select: { activo: true, frecuencias: true, descuentoPct: true } },
        _count: { select: { comprasRecurrentes: { where: { estado: 'ACTIVA' } } } },
      },
      orderBy: [{ id: 'desc' }],
      take: POR_PAGINA,
    });
    return productos.map(({ _count, planRecurrente, precioOferta, fechaInicioOferta, fechaFinOferta, precioUnitario, ...p }) => ({
      ...p,
      precio: precioLineaTienda({ precioUnitario, precioOferta, fechaInicioOferta, fechaFinOferta }, { esVariante: false }),
      plan: planRecurrente
        ? {
            activo: planRecurrente.activo,
            frecuencias: FRECUENCIAS.filter((f) => planRecurrente.frecuencias.includes(f)),
            descuentoPct: Number(planRecurrente.descuentoPct),
          }
        : null,
      suscripcionesActivas: _count.comprasRecurrentes,
    }));
  }

  async guardarPlan(empresaId: number, productoId: number, dto: GuardarPlanRecurrenteDto) {
    const producto = await this.prisma.producto.findFirst({
      where: { id: productoId, empresaId, productoPadreId: null },
      select: { id: true },
    });
    if (!producto) throw new NotFoundException('Producto no encontrado');
    const frecuencias = FRECUENCIAS.filter((f) => dto.frecuencias.includes(f));
    if (!frecuencias.length) throw new BadRequestException('Elige al menos una frecuencia.');
    const data = { activo: dto.activo, frecuencias, descuentoPct: normalizarDescuento(dto.descuentoPct) };
    const plan = await this.prisma.planRecurrenteProducto.upsert({
      where: { productoId },
      create: { empresaId, productoId, ...data },
      update: data,
    });
    return { productoId, activo: plan.activo, frecuencias: plan.frecuencias, descuentoPct: Number(plan.descuentoPct) };
  }

  async suscripciones(empresaId: number, q: ListarSuscripcionesDto = {}, ahora = new Date()) {
    const busqueda = String(q.q ?? '').trim();
    const where: Prisma.CompraRecurrenteTiendaWhereInput = {
      empresaId,
      ...(q.estado ? { estado: q.estado } : {}),
      ...(busqueda
        ? {
            OR: [
              { producto: { descripcion: { contains: busqueda, mode: 'insensitive' } } },
              { clienteTienda: { nombre: { contains: busqueda, mode: 'insensitive' } } },
              { clienteTienda: { celular: { contains: busqueda.replace(/\D/g, '') || busqueda } } },
            ],
          }
        : {}),
    };
    const pagina = Math.max(1, Number(q.pagina) || 1);
    const include = {
      clienteTienda: { select: { nombre: true, celular: true, email: true } },
      producto: {
        select: {
          descripcion: true,
          imagenUrl: true,
          precioUnitario: true,
          precioOferta: true,
          fechaInicioOferta: true,
          fechaFinOferta: true,
          planRecurrente: { select: { descuentoPct: true } },
        },
      },
      pedidos: { orderBy: { id: 'desc' as const }, take: 1, select: { id: true, codigoSeguimiento: true, creadoEn: true } },
    } satisfies Prisma.CompraRecurrenteTiendaInclude;
    const [filas, total, porEstado, activas] = await Promise.all([
      this.prisma.compraRecurrenteTienda.findMany({
        where,
        include,
        orderBy: [{ estado: 'asc' }, { proximaFecha: 'asc' }, { id: 'desc' }],
        skip: (pagina - 1) * POR_PAGINA,
        take: POR_PAGINA,
      }),
      this.prisma.compraRecurrenteTienda.count({ where }),
      this.prisma.compraRecurrenteTienda.groupBy({ by: ['estado'], where: { empresaId }, _count: { _all: true } }),
      this.prisma.compraRecurrenteTienda.findMany({ where: { empresaId, estado: 'ACTIVA' }, include, take: 5000 }),
    ]);
    const variantes = await this.variantesDe([...filas, ...activas]);
    const precioDe = (c: (typeof filas)[number]) => {
      const v = c.varianteId ? variantes.get(c.varianteId) : null;
      return v ? Number(v.precioUnitario ?? 0) : precioLineaTienda(c.producto, { esVariante: false }, ahora);
    };
    const hoy = hoyLima(ahora);
    const en7 = sumarDias(hoy, 7);
    const cuenta = (e: string) => porEstado.find((x) => x.estado === e)?._count._all ?? 0;
    const ingreso = activas.reduce(
      (s, c) => s + ingresoMensual(precioDe(c), c.cantidad, c.producto.planRecurrente?.descuentoPct ?? 0, c.frecuencia as Frecuencia),
      0,
    );
    return {
      items: filas.map((c) => {
        const v = c.varianteId ? variantes.get(c.varianteId) : null;
        const pct = Number(c.producto.planRecurrente?.descuentoPct ?? 0);
        const bruto = precioDe(c) * c.cantidad;
        return {
          id: c.id,
          cliente: { nombre: c.clienteTienda.nombre, celular: c.clienteTienda.celular, email: c.clienteTienda.email },
          producto: v?.descripcion || c.producto.descripcion,
          imagenUrl: c.producto.imagenUrl,
          cantidad: c.cantidad,
          frecuencia: c.frecuencia,
          estado: c.estado,
          proximaFecha: dateAFecha(c.proximaFecha),
          tipoEntrega: c.tipoEntrega,
          medioPago: c.medioPago,
          totalEstimado: Math.round((bruto - descuentoRecurrenteDe(bruto, pct)) * 100) / 100,
          pedidosGenerados: c.pedidosGenerados,
          ultimoAviso: c.ultimoAviso,
          ultimoPedido: c.pedidos[0] ?? null,
          creadoEn: c.creadoEn,
          canceladaPor: c.canceladaPor,
        };
      }),
      total,
      pagina,
      porPagina: POR_PAGINA,
      resumen: {
        activas: cuenta('ACTIVA'),
        pausadas: cuenta('PAUSADA'),
        canceladas: cuenta('CANCELADA'),
        ingresoMensualEstimado: Math.round(ingreso * 100) / 100,
        proximos7Dias: activas.filter((c) => dateAFecha(c.proximaFecha) <= en7).length,
      },
    };
  }

  async cambiarEstado(empresaId: number, id: number, estado: 'ACTIVA' | 'PAUSADA' | 'CANCELADA', ahora = new Date()) {
    const c = await this.prisma.compraRecurrenteTienda.findFirst({ where: { id, empresaId } });
    if (!c) throw new NotFoundException('Compra recurrente no encontrada');
    const accion = estado === 'ACTIVA' ? 'reanudar' : estado === 'PAUSADA' ? 'pausar' : 'cancelar';
    return this.aplicarAccion(c, accion, 'NEGOCIO', ahora);
  }

  /** "Generar pedidos de hoy" desde el panel: lo mismo que el cron, solo para esta empresa. */
  generarAhora(empresaId: number, ahora = new Date()) {
    return this.generarPendientes({ empresaId, ahora });
  }

  // ─── Generación ──────────────────────────────────────────────────────────

  @Cron('0 7-20 * * *', { name: 'compras-recurrentes-tienda', timeZone: 'America/Lima' })
  async procesarRecurrentes() {
    try {
      const r = await this.generarPendientes();
      if (r.revisadas) this.logger.log(`Compras recurrentes: ${JSON.stringify(r)}`);
    } catch (e) {
      this.logger.warn(`Compras recurrentes: ${(e as Error)?.message ?? e}`);
    }
  }

  /** Genera los pedidos de las suscripciones activas cuyo día llegó. */
  async generarPendientes(opts: { empresaId?: number; ahora?: Date } = {}) {
    const ahora = opts.ahora ?? new Date();
    const hoy = hoyLima(ahora);
    const pendientes = await this.prisma.compraRecurrenteTienda.findMany({
      where: { estado: 'ACTIVA', proximaFecha: { lte: fechaADate(hoy) }, ...(opts.empresaId ? { empresaId: opts.empresaId } : {}) },
      orderBy: [{ proximaFecha: 'asc' }, { id: 'asc' }],
      take: MAX_POR_CORRIDA,
    });
    const conFuncion = new Map<number, boolean>();
    const conteo = { revisadas: pendientes.length, generados: 0, sinStock: 0, fallidos: 0, omitidos: 0, otros: 0 };
    for (const c of pendientes) {
      if (!conFuncion.has(c.empresaId)) {
        conFuncion.set(c.empresaId, (await funcionesDeEmpresa(this.prisma, c.empresaId)).recurrentes);
      }
      if (!conFuncion.get(c.empresaId)) {
        conteo.otros++;
        continue;
      }
      try {
        const r = await this.generarCiclo(c, ahora);
        if (r.estado === 'GENERADO') conteo.generados++;
        else if (r.estado === 'SIN_STOCK') conteo.sinStock++;
        else if (r.estado === 'FALLIDO') conteo.fallidos++;
        else if (r.estado === 'OMITIDO') conteo.omitidos++;
        else conteo.otros++;
      } catch (e) {
        conteo.otros++;
        this.logger.warn(`Compra recurrente ${c.id}: ${(e as Error)?.message ?? e}`);
      }
    }
    return conteo;
  }

  /**
   * Un ciclo de una suscripción: reclama (suscripción, fecha) y crea el pedido.
   * `primera`: la primera entrega al suscribirse; si falla, lanza el error
   * sin registrar ni avisar (la suscripción no se crea).
   */
  async generarCiclo(compra: CompraFila, ahora = new Date(), opts: { primera?: boolean } = {}): Promise<ResultadoCiclo> {
    const hoy = hoyLima(ahora);
    const fechaCiclo = dateAFecha(compra.proximaFecha);
    if (fechaCiclo > hoy) return { estado: 'NO_TOCA' };
    if (!(await funcionesDeEmpresa(this.prisma, compra.empresaId)).recurrentes) return { estado: 'SIN_FUNCION' };
    const claveCiclo = { compraRecurrenteId_fechaCiclo: { compraRecurrenteId: compra.id, fechaCiclo: fechaADate(fechaCiclo) } };

    // 1) Reclamar el ciclo. La clave única (suscripción, fecha) es la garantía.
    let ciclo = await this.prisma.cicloCompraRecurrenteTienda.findUnique({ where: claveCiclo });
    if (!ciclo) {
      try {
        ciclo = await this.prisma.cicloCompraRecurrenteTienda.create({
          data: { compraRecurrenteId: compra.id, fechaCiclo: fechaADate(fechaCiclo), estado: 'PROCESANDO', intentos: 1 },
        });
      } catch (e) {
        if (esUnico(e)) return { estado: 'OCUPADO' };
        throw e;
      }
    } else {
      if (ciclo.estado === 'GENERADO' || ciclo.estado === 'OMITIDO') {
        // Ya resuelto (p. ej. se cayó antes de mover la fecha): solo se avanza.
        await this.avanzarFecha(compra, fechaCiclo, hoy);
        return { estado: 'YA_GENERADO' };
      }
      if (ciclo.estado === 'PROCESANDO') {
        if (ahora.getTime() - ciclo.actualizadoEn.getTime() < CICLO_COLGADO_MS) return { estado: 'OCUPADO' };
        // Colgado: si el pedido llegó a crearse, se cierra el ciclo con él.
        const pedido = await this.prisma.pedidoTienda.findFirst({
          where: { compraRecurrenteId: compra.id, creadoEn: { gte: ciclo.creadoEn } },
          select: { id: true },
        });
        if (pedido) {
          await this.cerrarGenerado(compra, ciclo.id, fechaCiclo, hoy, pedido.id);
          return { estado: 'YA_GENERADO' };
        }
      } else if (ciclo.reintentarEn && ciclo.reintentarEn > ahora) {
        return { estado: 'ESPERA' };
      }
      const r = await this.prisma.cicloCompraRecurrenteTienda.updateMany({
        where: { id: ciclo.id, estado: ciclo.estado, actualizadoEn: ciclo.actualizadoEn },
        data: { estado: 'PROCESANDO', intentos: { increment: 1 } },
      });
      if (!r.count) return { estado: 'OCUPADO' };
      ciclo = { ...ciclo, intentos: ciclo.intentos + 1 };
    }

    // 2) Crear el pedido con la misma lógica del checkout (precios, stock, promos).
    const [empresa, cliente, plan, variante] = await Promise.all([
      this.prisma.empresa.findUnique({
        where: { id: compra.empresaId },
        select: { slugTienda: true, nombreComercial: true, razonSocial: true },
      }),
      this.prisma.clienteTienda.findUnique({ where: { id: compra.clienteTiendaId } }),
      this.prisma.planRecurrenteProducto.findUnique({
        where: { productoId: compra.productoId },
        select: { descuentoPct: true, producto: { select: { descripcion: true } } },
      }),
      compra.varianteId
        ? this.prisma.producto.findUnique({ where: { id: compra.varianteId }, select: { descripcion: true } })
        : Promise.resolve(null),
    ]);
    const nombreProducto = variante?.descripcion || plan?.producto.descripcion || 'tu producto';
    const nombreTienda = empresa?.nombreComercial || empresa?.razonSocial || 'la tienda';
    const descuentoPct = Number(plan?.descuentoPct ?? 0);
    let pedido: { id: number; codigoSeguimiento: string; total: unknown; descuentoRecurrente?: unknown };
    try {
      if (!empresa?.slugTienda) throw new BadRequestException('La tienda no está publicada.');
      if (!cliente?.celular) throw new BadRequestException('La cuenta del comprador no tiene celular.');
      const dto = {
        clienteNombre: cliente.nombre?.trim() || 'Cliente',
        clienteTelefono: cliente.celular,
        clienteEmail: cliente.email || undefined,
        clienteDocumento: cliente.documento || undefined,
        clienteDireccion: compra.tipoEntrega === 'ENVIO' ? compra.direccion || undefined : undefined,
        clienteReferencia: compra.tipoEntrega === 'ENVIO' ? compra.referencia || undefined : undefined,
        ubigeoEnvio: compra.tipoEntrega === 'ENVIO' ? compra.ubigeoEnvio || undefined : undefined,
        items: [{ productoId: compra.productoId, cantidad: compra.cantidad, ...(compra.varianteId ? { varianteId: compra.varianteId } : {}) }],
        medioPago: compra.medioPago,
        tipoEntrega: compra.tipoEntrega,
        ...(compra.sedeId ? { sedeId: compra.sedeId } : {}),
        observaciones: `Compra recurrente (${NOMBRE_FRECUENCIA[compra.frecuencia as Frecuencia]}) · entrega del ${fechaLarga(fechaCiclo)}`,
      } as unknown as CrearPedidoDto;
      pedido = await this.tienda.crearPedido(empresa.slugTienda, dto, {
        clienteTiendaId: compra.clienteTiendaId,
        recurrente: { compraRecurrenteId: compra.id, descuentoPct },
      });
    } catch (e) {
      const motivo = String((e as Error)?.message || 'No se pudo crear el pedido').slice(0, 300);
      if (opts.primera) {
        await this.prisma.cicloCompraRecurrenteTienda.delete({ where: { id: ciclo.id } }).catch(() => undefined);
        throw e;
      }
      return this.registrarFallo(compra, ciclo, fechaCiclo, hoy, motivo, {
        cliente,
        slug: empresa?.slugTienda ?? null,
        producto: nombreProducto,
        tienda: nombreTienda,
      });
    }

    // 3) Cerrar el ciclo y mover la fecha.
    const proxima = await this.cerrarGenerado(compra, ciclo.id, fechaCiclo, hoy, pedido.id);
    const total = Number(pedido.total ?? 0);
    if (this.whatsapp && cliente?.celular && empresa?.slugTienda) {
      const texto = textoPedidoGenerado({
        nombre: cliente.nombre,
        producto: nombreProducto,
        cantidad: compra.cantidad,
        tienda: nombreTienda,
        codigo: pedido.codigoSeguimiento,
        total,
        ahorro: Number(pedido.descuentoRecurrente ?? 0),
        medio: compra.medioPago,
        proxima,
        urlSeguimiento: urlTienda(empresa.slugTienda, `/seguimiento?codigo=${encodeURIComponent(pedido.codigoSeguimiento)}`),
        urlCuenta: urlTienda(empresa.slugTienda, '/cuenta?seccion=recurrentes'),
      });
      await this.whatsapp
        .enviarTexto(cliente.celular, texto, compra.empresaId)
        .catch((e) => this.logger.warn(`Aviso de compra recurrente ${compra.id} no enviado: ${(e as Error)?.message ?? e}`));
    }
    return { estado: 'GENERADO', pedidoId: pedido.id, codigoSeguimiento: pedido.codigoSeguimiento, total };
  }

  /** Marca el ciclo generado y mueve la próxima fecha (solo si nadie la movió). Devuelve la próxima. */
  private async cerrarGenerado(compra: CompraFila, cicloId: number, fechaCiclo: string, hoy: string, pedidoId: number) {
    await this.prisma.cicloCompraRecurrenteTienda.update({
      where: { id: cicloId },
      data: { estado: 'GENERADO', pedidoId, motivo: null, reintentarEn: null },
    });
    await this.prisma.compraRecurrenteTienda.update({
      where: { id: compra.id },
      data: { pedidosGenerados: { increment: 1 }, ultimoPedidoId: pedidoId, ultimoAviso: null },
    });
    return this.avanzarFecha(compra, fechaCiclo, hoy);
  }

  private async avanzarFecha(compra: CompraFila, fechaCiclo: string, hoy: string): Promise<string> {
    const proxima = proximaDespuesDe(fechaCiclo, compra.frecuencia as Frecuencia, compra.diaMes, hoy);
    await this.prisma.compraRecurrenteTienda.updateMany({
      where: { id: compra.id, proximaFecha: fechaADate(fechaCiclo) },
      data: { proximaFecha: fechaADate(proxima) },
    });
    return proxima;
  }

  /**
   * No salió el pedido. Sin stock: se reintenta mañana a las 7 a. m. (hasta 3
   * días) y luego se salta ese ciclo. Otro motivo (el producto ya no se
   * vende, fuera de zona…): mismos reintentos y luego se pausa la suscripción.
   * Se avisa al comprador y al negocio el primer día y al rendirse.
   */
  private async registrarFallo(
    compra: CompraFila,
    ciclo: { id: number; intentos: number },
    fechaCiclo: string,
    hoy: string,
    motivo: string,
    ctx: { cliente: { nombre: string | null; celular: string | null } | null; slug: string | null; producto: string; tienda: string },
  ): Promise<ResultadoCiclo> {
    const sinStock = esErrorDeStock(motivo);
    const seRinde = ciclo.intentos >= MAX_INTENTOS_CICLO;
    let proxima: string | null = null;
    if (seRinde) {
      await this.prisma.cicloCompraRecurrenteTienda.update({
        where: { id: ciclo.id },
        data: { estado: 'OMITIDO', motivo, reintentarEn: null },
      });
      proxima = await this.avanzarFecha(compra, fechaCiclo, hoy);
      await this.prisma.compraRecurrenteTienda.update({
        where: { id: compra.id },
        data: sinStock
          ? { ultimoAviso: `Sin stock el ${fechaLarga(fechaCiclo)}: se saltó esa entrega.` }
          : { estado: 'PAUSADA', pausadaEn: new Date(), ultimoAviso: `Pausada: ${motivo}` },
      });
    } else {
      await this.prisma.cicloCompraRecurrenteTienda.update({
        where: { id: ciclo.id },
        data: { estado: sinStock ? 'SIN_STOCK' : 'FALLIDO', motivo, reintentarEn: sieteDeLaManana(sumarDias(hoy, 1)) },
      });
      await this.prisma.compraRecurrenteTienda.update({ where: { id: compra.id }, data: { ultimoAviso: motivo } });
    }

    if (ciclo.intentos === 1 || seRinde) {
      const celular = ctx.cliente?.celular;
      if (this.whatsapp && celular && ctx.slug && sinStock) {
        const texto = textoSinStock({
          nombre: ctx.cliente?.nombre,
          producto: ctx.producto,
          tienda: ctx.tienda,
          omitido: seRinde,
          proxima,
          urlCuenta: urlTienda(ctx.slug, '/cuenta?seccion=recurrentes'),
        });
        await this.whatsapp
          .enviarTexto(celular, texto, compra.empresaId)
          .catch((e) => this.logger.warn(`Aviso sin stock ${compra.id} no enviado: ${(e as Error)?.message ?? e}`));
      }
      await this.notificaciones
        ?.notificarAdminsEmpresa({
          empresaId: compra.empresaId,
          tipo: 'WARNING',
          titulo: sinStock ? 'Compra recurrente sin stock' : 'Compra recurrente sin generar',
          mensaje: `${ctx.cliente?.nombre || 'Un cliente'} · ${ctx.producto}: ${motivo}${
            seRinde ? (sinStock ? ' Se saltó esta entrega.' : ' La suscripción quedó pausada.') : ' Se reintenta mañana.'
          }`,
          metaData: { compraRecurrenteId: compra.id, fechaCiclo },
        })
        .catch((e) => this.logger.warn(`Notificación de compra recurrente ${compra.id}: ${(e as Error)?.message ?? e}`));
    }
    if (seRinde) return { estado: 'OMITIDO', motivo };
    return { estado: sinStock ? 'SIN_STOCK' : 'FALLIDO', motivo };
  }
}
