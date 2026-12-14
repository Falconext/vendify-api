import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../prisma/prisma.service';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { PagoService } from '../pago/pago.service';
import { exigirOperacionLibre } from '../pago/nro-operacion-unico';
import { nombreDeUsuario } from '../common/utils/nombre-usuario.util';
import { exigirGastosEnvio } from '../common/guards/gastos-envio-plan.guard';
import { montoDeFlete } from './pago-flete';
import { EnvioDespachoService } from './envio-despacho.service';
import { EstadoDespacho } from './dto/envio-despacho.dto';
import { direccionDeDomicilio, referenciaDeEnvio } from './direccion-domicilio';
import {
  AsignarRepartoDto,
  ConfirmarCobroDto,
  DeclararCobroDto,
  JefePedidosQueryDto,
  MisEntregasQueryDto,
  NoEntregadoDto,
  ReprogramarRepartoDto,
} from './dto/reparto.dto';
import {
  TRANSPORTISTA_PROPIO,
  UsuarioDeReparto,
  aCobrarDe,
  cobroDe,
  esJefeDeReparto,
  horaRealDeAccion,
  yaEstabaHecho,
  esMedioDeCobro,
  esMotorizado,
  factorASoles,
  filtroDeSituacion,
  leerMotivoNoEntrega,
  noEntregadoDe,
  redondear2,
  referenciaDeNota,
  itemsDelPaquete,
  repartirCobro,
  saldoDeNota,
  situacionDeReparto,
  totalesDelPaquete,
} from './reparto-propio';

/**
 * Reparto propio (PUNTO FERRETERO, fase 3): el panel del jefe, el panel del
 * motorizado y lo que el enlace público comparte con ellos.
 *
 * Las reglas están en `reparto-propio.ts`; los cambios de estado pasan por
 * `EnvioDespachoService` (historial, aviso al cliente, tienda y embudo), que
 * es el mismo camino del Panel de Ventas. Acá se decide quién puede, sobre
 * qué pedido, y se arma lo que ve cada uno.
 */

/** El usuario como lo deja `JwtStrategy` en el request. */
export interface UsuarioSesion extends UsuarioDeReparto {
  id?: number;
}

/** Cuándo hizo el motorizado la acción, si la mandó desde la cola sin señal. */
interface MomentoDeAccion {
  hechoEn?: unknown;
  enviadoEn?: unknown;
}

/** Quién firma una acción del motorizado (su usuario o el enlace). */
interface Firma {
  usuarioId?: number;
  nombre: string;
}

const NOTA_SELECT = {
  id: true,
  serie: true,
  correlativo: true,
  mtoImpVenta: true,
  saldo: true,
  estadoPago: true,
  estadoEnvioSunat: true,
  tipoMoneda: true,
  tipoCambio: true,
} as const;

/** Todo lo que hace falta para armar una fila del jefe o una entrega del motorizado. */
const DESPACHO_INCLUDE = {
  repartidor: { select: { id: true, nombre: true, color: true, celular: true } },
  notasExtra: {
    select: {
      comprobante: {
        select: {
          ...NOTA_SELECT,
          // El motorizado lleva lo de todas las notas del paquete.
          detalles: {
            select: { cantidad: true, descripcion: true },
            orderBy: { id: 'asc' as const },
          },
        },
      },
    },
  },
  comprobante: {
    select: {
      ...NOTA_SELECT,
      empresaId: true,
      cliente: { select: { nombre: true, telefono: true } },
      detalles: {
        select: { cantidad: true, descripcion: true },
        orderBy: { id: 'asc' as const },
      },
    },
  },
} as const;

/** Una venta anulada no se reparte ni se cobra (mismo criterio que el panel de despachos). */
const NO_ANULADO = {
  estadoEnvioSunat: { not: 'ANULADO' as any },
  NOT: { estadoPago: 'ANULADO' as any },
};

const CERRADOS = [EstadoDespacho.ENTREGADO, EstadoDespacho.DEVUELTO] as string[];

const soles = (n: number) => `S/ ${redondear2(n).toFixed(2)}`;

@Injectable()
export class RepartoService {
  private readonly logger = new Logger(RepartoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly despachos: EnvioDespachoService,
    private readonly pagos: PagoService,
    // Solo para avisar al jefe (no entregado, cobro declarado); las specs no lo pasan.
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  // ───────────────────────────── Quién puede ─────────────────────────────

  /** El jefe de reparto y su empresa; 403 si el usuario no lo es. */
  exigirJefe(user: UsuarioSesion | null | undefined): number {
    const empresaId = Number(user?.empresaId);
    if (!esJefeDeReparto(user) || !(empresaId > 0)) {
      throw new ForbiddenException(
        'Solo el administrador o el jefe de reparto puede ver y asignar el reparto.',
      );
    }
    return empresaId;
  }

  /** El motorizado, su repartidor y su empresa; 403 si el usuario no tiene repartidor ligado. */
  async exigirMotorizado(user: UsuarioSesion | null | undefined): Promise<{
    empresaId: number;
    usuarioId: number | undefined;
    repartidor: { id: number; nombre: string };
  }> {
    const empresaId = Number(user?.empresaId);
    if (!esMotorizado(user) || !(empresaId > 0)) {
      throw new ForbiddenException(
        'Tu usuario no está vinculado a un repartidor. Pídele al administrador que lo vincule en Usuarios.',
      );
    }
    const repartidor = await this.prisma.repartidor.findFirst({
      where: { id: Number(user!.repartidorId), empresaId },
      select: { id: true, nombre: true },
    });
    if (!repartidor) {
      throw new ForbiddenException(
        'Tu usuario no está vinculado a un repartidor. Pídele al administrador que lo vincule en Usuarios.',
      );
    }
    return {
      empresaId,
      usuarioId: user?.id,
      repartidor: { id: repartidor.id, nombre: repartidor.nombre },
    };
  }

  // ───────────────────────────── Fechas ─────────────────────────────

  private hoyLima(): string {
    return new Date()
      .toLocaleDateString('en-CA', { timeZone: 'America/Lima' })
      .slice(0, 10);
  }

  /**
   * Los despachos de un día (o rango). `fechaEstimada` es una fecha "solo día"
   * (mediodía UTC; las antiguas, medianoche UTC): se compara por día calendario
   * UTC. Sin fecha programada cuenta el día en que se creó, en hora de Lima.
   * Mismo criterio que el reporte de reparto.
   */
  private filtroDeDia(fecha: string, fechaFin?: string) {
    const fin = fechaFin && fechaFin > fecha ? fechaFin : fecha;
    return {
      programado: {
        OR: [
          {
            fechaEstimada: {
              gte: new Date(`${fecha}T00:00:00.000Z`),
              lte: new Date(`${fin}T23:59:59.999Z`),
            },
          },
          { fechaEstimada: null, creadoEn: this.rangoLima(fecha, fin) },
        ],
      },
      instante: this.rangoLima(fecha, fin),
    };
  }

  private rangoLima(fecha: string, fin: string) {
    return {
      gte: new Date(`${fecha}T00:00:00-05:00`),
      lte: new Date(`${fin}T23:59:59.999-05:00`),
    };
  }

  // ───────────────────────────── Vistas ─────────────────────────────

  /** Las notas del paquete que cuentan para el cobro: la principal y las que viajan con ella. */
  private notasDelPaquete(d: any): any[] {
    return [
      d.comprobante,
      ...(d.notasExtra ?? [])
        .map((x: any) => x.comprobante)
        .filter(
          (n: any) =>
            n &&
            String(n.estadoEnvioSunat) !== 'ANULADO' &&
            String(n.estadoPago) !== 'ANULADO',
        ),
    ];
  }

  private direccionDe(d: any): string | null {
    return (
      (d.tipoEnvio === 'DOMICILIO' ? direccionDeDomicilio(d) : '') ||
      d.direccionDestino ||
      d.agenciaDestino ||
      null
    );
  }

  /** Lo común a la fila del jefe y a la entrega del motorizado. */
  private base(d: any, fotos?: { despacho: number; entrega: number }) {
    const c = d.comprobante;
    const { total, saldoPendiente } = totalesDelPaquete(this.notasDelPaquete(d));
    return {
      comprobanteId: d.comprobanteId as number,
      referencia: referenciaDeNota(c),
      situacion: situacionDeReparto(d),
      estado: d.estado as string,
      destinatario: (d.nombreDestinatario || c?.cliente?.nombre || 'Cliente') as string,
      telefono: (d.celularDest || c?.cliente?.telefono || null) as string | null,
      direccion: this.direccionDe(d),
      distrito: (d.distrito ?? null) as string | null,
      provincia: (d.provincia ?? null) as string | null,
      referencia_direccion: referenciaDeEnvio(d),
      coordenadas: (d.coordenadas ?? null) as string | null,
      fechaEstimada: (d.fechaEstimada ?? null) as Date | null,
      turnoEnvio: (d.turnoEnvio ?? null) as string | null,
      paquetes: Number(d.nroPaquetes ?? 1) || 1,
      observaciones: (d.observaciones ?? null) as string | null,
      tipoVentaReparto: (d.tipoVentaReparto ?? null) as string | null,
      aCobrar: aCobrarDe(d, saldoPendiente),
      noEntregado: noEntregadoDe(d),
      fotosEntrega: fotos?.entrega ?? 0,
      entregadoEn: (d.entregadoEn ?? null) as Date | null,
      total,
      saldoPendiente,
    };
  }

  /** La fila del panel del jefe. */
  private filaDe(d: any, fotos?: { despacho: number; entrega: number }) {
    const b = this.base(d, fotos);
    return {
      comprobanteId: b.comprobanteId,
      referencia: b.referencia,
      situacion: b.situacion,
      estado: b.estado,
      cliente: (d.comprobante?.cliente?.nombre ?? null) as string | null,
      destinatario: b.destinatario,
      telefono: b.telefono,
      direccion: b.direccion,
      distrito: b.distrito,
      provincia: b.provincia,
      referencia_direccion: b.referencia_direccion,
      coordenadas: b.coordenadas,
      fechaEstimada: b.fechaEstimada,
      turnoEnvio: b.turnoEnvio,
      paquetes: b.paquetes,
      repartidorId: (d.repartidorId ?? null) as number | null,
      repartidor: d.repartidor
        ? {
            id: d.repartidor.id,
            nombre: d.repartidor.nombre,
            color: d.repartidor.color ?? null,
            celular: d.repartidor.celular ?? null,
          }
        : null,
      tipoVentaReparto: b.tipoVentaReparto,
      // Lo que se le paga al motorizado por este envío ("Pago del flete").
      costoCourier: (d.costoCourier ?? null) as number | null,
      total: b.total,
      saldoPendiente: b.saldoPendiente,
      aCobrar: b.aCobrar,
      cobro: cobroDe(d),
      noEntregado: b.noEntregado,
      fotosDespacho: fotos?.despacho ?? 0,
      fotosEntrega: b.fotosEntrega,
      entregadoEn: b.entregadoEn,
      observaciones: b.observaciones,
    };
  }

  /**
   * La entrega como la ve el motorizado: a quién, dónde, qué lleva y cuánto
   * cobra. Sin el total de la venta, sin precios y sin quién confirmó el cobro.
   */
  private entregaDe(d: any, fotos?: { despacho: number; entrega: number }) {
    const b = this.base(d, fotos);
    const cobro = cobroDe(d);
    return {
      comprobanteId: b.comprobanteId,
      referencia: b.referencia,
      situacion: b.situacion,
      estado: b.estado,
      destinatario: b.destinatario,
      telefono: b.telefono,
      direccion: b.direccion,
      distrito: b.distrito,
      provincia: b.provincia,
      referencia_direccion: b.referencia_direccion,
      coordenadas: b.coordenadas,
      fechaEstimada: b.fechaEstimada,
      turnoEnvio: b.turnoEnvio,
      paquetes: b.paquetes,
      observaciones: b.observaciones,
      aCobrar: b.aCobrar,
      formaPagoCobro: (d.formaPagoCobro ?? null) as string | null,
      tipoVentaReparto: b.tipoVentaReparto,
      cobro: cobro
        ? {
            monto: cobro.monto,
            medio: cobro.medio,
            referencia: cobro.referencia,
            declaradoEn: cobro.declaradoEn,
            confirmadoEn: cobro.confirmadoEn,
          }
        : null,
      noEntregado: b.noEntregado,
      items: itemsDelPaquete([
        d.comprobante,
        ...(d.notasExtra ?? []).map((x: any) => x.comprobante),
      ]),
      fotosEntrega: b.fotosEntrega,
      entregadoEn: b.entregadoEn,
    };
  }

  /** Cuántas fotos vigentes tiene cada despacho, por etapa. */
  private async fotosDe(
    despachoIds: number[],
  ): Promise<Map<number, { despacho: number; entrega: number }>> {
    const mapa = new Map<number, { despacho: number; entrega: number }>();
    if (!despachoIds.length) return mapa;
    const grupos = await this.prisma.evidenciaEntrega.groupBy({
      by: ['despachoId', 'etapa'],
      where: { despachoId: { in: despachoIds }, anuladaEn: null },
      _count: { _all: true },
    });
    for (const g of grupos) {
      const fila = mapa.get(g.despachoId) ?? { despacho: 0, entrega: 0 };
      if (g.etapa === 'DESPACHO') fila.despacho += g._count._all;
      else fila.entrega += g._count._all;
      mapa.set(g.despachoId, fila);
    }
    return mapa;
  }

  /**
   * Un despacho de reparto propio de la empresa, con todo lo que piden las
   * vistas. Con `repartidorId` solo aparece si es de ese motorizado.
   *
   * Para el motorizado, un pedido ajeno y uno que no existe responden el
   * mismo 404: no se le confirma que el pedido de un compañero existe.
   */
  private async cargar(
    comprobanteId: number,
    empresaId: number,
    opciones: { repartidorId?: number } = {},
  ) {
    const d = await this.prisma.envioDespacho.findFirst({
      where: {
        comprobanteId,
        comprobante: { empresaId, ...NO_ANULADO },
        ...(opciones.repartidorId
          ? {
              repartidorId: opciones.repartidorId,
              transportista: TRANSPORTISTA_PROPIO,
            }
          : {}),
      },
      include: DESPACHO_INCLUDE,
    });
    if (!d) {
      throw new NotFoundException(
        opciones.repartidorId
          ? 'Esta entrega no está en tu lista. Puede que la hayan reasignado: vuelve a cargar tus entregas.'
          : 'No se encontró el pedido o no tiene despacho.',
      );
    }
    if (d.transportista !== TRANSPORTISTA_PROPIO) {
      throw new BadRequestException('Este pedido no es de reparto propio.');
    }
    return d;
  }

  private async fila(comprobanteId: number, empresaId: number) {
    const d = await this.cargar(comprobanteId, empresaId);
    return this.filaDe(d, (await this.fotosDe([d.id])).get(d.id));
  }

  private async entrega(
    comprobanteId: number,
    empresaId: number,
    repartidorId: number,
  ) {
    const d = await this.cargar(comprobanteId, empresaId, { repartidorId });
    return this.entregaDe(d, (await this.fotosDe([d.id])).get(d.id));
  }

  /** Agrega una línea al historial sin cambiar el estado (es una nota, no un cambio). */
  private async anotar(
    despachoId: number,
    nota: string,
    firma: { usuarioId?: number; nombre?: string | null },
    datos: Record<string, unknown> = {},
  ): Promise<void> {
    const actual = await this.prisma.envioDespacho.findUnique({
      where: { id: despachoId },
      select: { estado: true, historial: true },
    });
    if (!actual) return;
    await this.prisma.envioDespacho.update({
      where: { id: despachoId },
      data: {
        ...(datos as any),
        historial: [
          ...(Array.isArray(actual.historial) ? (actual.historial as any[]) : []),
          {
            estado: actual.estado,
            fecha: new Date().toISOString(),
            nota,
            ...(firma.usuarioId && { usuarioId: firma.usuarioId }),
            ...(firma.nombre && { usuarioNombre: firma.nombre }),
          },
        ],
      },
    });
  }

  // ───────────────────────────── Jefe ─────────────────────────────

  /**
   * El panel del jefe: los pedidos de reparto propio del día (o lo pendiente
   * de cualquier día si no se elige fecha), con los contadores y el resumen
   * por motorizado.
   *
   * Los contadores salen del día completo, no de la página ni de los filtros
   * de situación/repartidor/búsqueda: son las pestañas del panel y no deben
   * cambiar al filtrar.
   */
  async pedidosDelJefe(user: UsuarioSesion, q: JefePedidosQueryDto) {
    const empresaId = this.exigirJefe(user);
    const page = Math.max(Number(q.page) || 1, 1);
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);

    const propios = {
      transportista: TRANSPORTISTA_PROPIO,
      comprobante: { empresaId, ...NO_ANULADO },
    };
    let alcance: Record<string, unknown>;
    if (q.fecha) {
      alcance = this.filtroDeDia(q.fecha, q.fechaFin).programado;
    } else {
      // Sin fecha: lo que sigue abierto de cualquier día, lo de hoy (aunque ya
      // esté entregado) y los cobros que el jefe todavía no confirmó.
      const hoy = this.filtroDeDia(this.hoyLima());
      alcance = {
        OR: [
          { estado: { notIn: CERRADOS as any } },
          ...hoy.programado.OR,
          { entregadoEn: hoy.instante },
          { cobroDeclaradoEn: { not: null }, cobroConfirmadoEn: null },
        ],
      };
    }

    const filtros: Record<string, unknown>[] = [];
    const porSituacion = filtroDeSituacion(q.situacion);
    if (porSituacion) filtros.push(porSituacion);
    if (q.repartidorId) filtros.push({ repartidorId: Number(q.repartidorId) });
    if (['1', 'true'].includes(String(q.sinAsignar ?? '').toLowerCase())) {
      filtros.push({ repartidorId: null, estado: { notIn: CERRADOS as any } });
    }
    const buscar = String(q.buscar ?? '').trim();
    if (buscar) {
      const contiene = { contains: buscar, mode: 'insensitive' as const };
      const numero = /^\d{1,9}$/.test(buscar) ? Number(buscar) : null;
      filtros.push({
        OR: [
          { nombreDestinatario: contiene },
          { celularDest: contiene },
          { direccionDestino: contiene },
          { agenciaDestino: contiene },
          { distrito: contiene },
          { comprobante: { cliente: { nombre: contiene } } },
          ...(numero !== null ? [{ comprobante: { correlativo: numero } }] : []),
        ],
      });
    }

    const whereDia = { AND: [propios, alcance] };
    const where = { AND: [propios, alcance, ...filtros] };

    const [items, total, delDia, repartidores] = await Promise.all([
      this.prisma.envioDespacho.findMany({
        where: where as any,
        include: DESPACHO_INCLUDE,
        orderBy: [
          { fechaEstimada: { sort: 'asc', nulls: 'last' } },
          { creadoEn: 'asc' },
        ],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.envioDespacho.count({ where: where as any }),
      this.prisma.envioDespacho.findMany({
        where: whereDia as any,
        select: {
          estado: true,
          repartidorId: true,
          noEntregadoEn: true,
          montoCOD: true,
          tipoVentaReparto: true,
          cobroDeclaradoMonto: true,
          cobroDeclaradoEn: true,
          cobroConfirmadoEn: true,
          comprobante: { select: NOTA_SELECT },
          notasExtra: { select: { comprobante: { select: NOTA_SELECT } } },
        },
      }),
      this.prisma.repartidor.findMany({
        where: { empresaId },
        orderBy: { nombre: 'asc' },
        select: {
          id: true,
          nombre: true,
          color: true,
          celular: true,
          activo: true,
          usuario: { select: { id: true } },
        },
      }),
    ]);

    const fotos = await this.fotosDe(items.map((d) => d.id));

    const resumen = {
      sinAsignar: 0,
      asignados: 0,
      enCamino: 0,
      entregados: 0,
      noEntregados: 0,
      devueltos: 0,
      porConfirmarCobro: 0,
      montoPorConfirmar: 0,
      montoPorCobrar: 0,
    };
    const cuenta = new Map<
      number,
      { asignados: number; enCamino: number; entregados: number; noEntregados: number; montoDeclarado: number }
    >();
    const CLAVE: Record<string, keyof typeof resumen> = {
      SIN_ASIGNAR: 'sinAsignar',
      ASIGNADO: 'asignados',
      EN_CAMINO: 'enCamino',
      ENTREGADO: 'entregados',
      NO_ENTREGADO: 'noEntregados',
      DEVUELTO: 'devueltos',
    };
    for (const d of delDia) {
      const situacion = situacionDeReparto(d);
      resumen[CLAVE[situacion]] += 1;
      const porConfirmar = !!d.cobroDeclaradoEn && !d.cobroConfirmadoEn;
      const declarado = porConfirmar ? Number(d.cobroDeclaradoMonto ?? 0) : 0;
      if (porConfirmar) {
        resumen.porConfirmarCobro += 1;
        resumen.montoPorConfirmar += declarado;
      }
      // Por cobrar: lo que falta cobrar en la calle (pedidos todavía abiertos).
      if (situacion !== 'ENTREGADO' && situacion !== 'DEVUELTO' && !porConfirmar) {
        const { saldoPendiente } = totalesDelPaquete(this.notasDelPaquete(d));
        resumen.montoPorCobrar += aCobrarDe(d, saldoPendiente);
      }
      if (d.repartidorId) {
        const r = cuenta.get(d.repartidorId) ?? {
          asignados: 0,
          enCamino: 0,
          entregados: 0,
          noEntregados: 0,
          montoDeclarado: 0,
        };
        if (situacion === 'ASIGNADO') r.asignados += 1;
        else if (situacion === 'EN_CAMINO') r.enCamino += 1;
        else if (situacion === 'ENTREGADO') r.entregados += 1;
        else if (situacion === 'NO_ENTREGADO') r.noEntregados += 1;
        r.montoDeclarado += declarado;
        cuenta.set(d.repartidorId, r);
      }
    }
    resumen.montoPorConfirmar = redondear2(resumen.montoPorConfirmar);
    resumen.montoPorCobrar = redondear2(resumen.montoPorCobrar);

    return {
      data: items.map((d) => this.filaDe(d, fotos.get(d.id))),
      total,
      page,
      totalPages: Math.max(Math.ceil(total / limit), 1),
      resumen,
      // Los activos siempre (para poder asignarles), y un inactivo solo si
      // todavía tiene pedidos en el día.
      porRepartidor: repartidores
        .filter((r) => r.activo || cuenta.has(r.id))
        .map((r) => {
          const c = cuenta.get(r.id);
          return {
            repartidorId: r.id,
            nombre: r.nombre,
            color: r.color ?? null,
            celular: r.celular ?? null,
            tieneUsuario: !!r.usuario,
            asignados: c?.asignados ?? 0,
            enCamino: c?.enCamino ?? 0,
            entregados: c?.entregados ?? 0,
            noEntregados: c?.noEntregados ?? 0,
            // Lo que declaró haber cobrado y todavía no entregó al jefe.
            montoDeclarado: redondear2(c?.montoDeclarado ?? 0),
          };
        }),
    };
  }

  /** Los repartidores de la empresa y, si entran con cuenta, su usuario. */
  async motorizados(user: UsuarioSesion) {
    const empresaId = this.exigirJefe(user);
    const filas = await this.prisma.repartidor.findMany({
      where: { empresaId },
      orderBy: [{ activo: 'desc' }, { nombre: 'asc' }],
      select: {
        id: true,
        nombre: true,
        celular: true,
        color: true,
        tipo: true,
        activo: true,
        usuario: { select: { id: true, nombre: true, email: true } },
      },
    });
    return filas.map((r) => ({ ...r, usuario: r.usuario ?? null }));
  }

  private async repartidorActivo(empresaId: number, repartidorId: number) {
    const repartidor = await this.prisma.repartidor.findFirst({
      where: { id: repartidorId, empresaId },
      select: { id: true, nombre: true, activo: true },
    });
    if (!repartidor) {
      throw new BadRequestException('El repartidor elegido no existe en tu empresa.');
    }
    if (!repartidor.activo) {
      throw new BadRequestException(
        `${repartidor.nombre} está inactivo. Actívalo en Repartidores o elige a otro.`,
      );
    }
    return repartidor;
  }

  /**
   * Asigna (o quita, con `null`) el repartidor de varios pedidos a la vez.
   *
   * Todo va en una transacción: o quedan asignados todos los que se podían, o
   * ninguno. Los que no se pueden (entregados, devueltos, de otro courier, sin
   * despacho) se devuelven con su motivo en vez de hacer fallar el lote.
   */
  async asignar(user: UsuarioSesion, dto: AsignarRepartoDto) {
    const empresaId = this.exigirJefe(user);
    const ids = [...new Set((dto.comprobanteIds ?? []).map(Number).filter((n) => n > 0))];
    if (!ids.length) throw new BadRequestException('Elige al menos un pedido.');
    const repartidor =
      dto.repartidorId === null
        ? null
        : await this.repartidorActivo(empresaId, Number(dto.repartidorId));
    const quien = await nombreDeUsuario(this.prisma, user.id);
    const nota = repartidor
      ? `Asignado a ${repartidor.nombre}`
      : 'Se quitó la asignación de repartidor';

    return this.prisma.$transaction(async (tx) => {
      const despachos = await tx.envioDespacho.findMany({
        where: { comprobanteId: { in: ids }, comprobante: { empresaId } },
        select: {
          id: true,
          comprobanteId: true,
          estado: true,
          transportista: true,
          repartidorId: true,
          historial: true,
          comprobante: { select: { estadoEnvioSunat: true, estadoPago: true } },
        },
      });
      const porComprobante = new Map(despachos.map((d) => [d.comprobanteId, d]));
      const omitidos: { comprobanteId: number; motivo: string }[] = [];
      let asignados = 0;

      for (const comprobanteId of ids) {
        const d = porComprobante.get(comprobanteId);
        const omitir = (motivo: string) => omitidos.push({ comprobanteId, motivo });
        if (!d) {
          omitir('No se encontró el pedido o no tiene despacho.');
          continue;
        }
        if (
          String(d.comprobante.estadoEnvioSunat) === 'ANULADO' ||
          String(d.comprobante.estadoPago) === 'ANULADO'
        ) {
          omitir('La venta está anulada.');
          continue;
        }
        if (d.transportista !== TRANSPORTISTA_PROPIO) {
          omitir('No es de reparto propio.');
          continue;
        }
        if (d.estado === EstadoDespacho.ENTREGADO) {
          omitir('Ya fue entregado.');
          continue;
        }
        if (d.estado === EstadoDespacho.DEVUELTO) {
          omitir('Ya fue devuelto.');
          continue;
        }
        // Ya está como se pidió: cuenta como asignado, sin ensuciar el historial.
        if ((d.repartidorId ?? null) === (repartidor?.id ?? null)) {
          asignados += 1;
          continue;
        }
        // Condicionado al estado: si justo lo entregaron, no se le cambia el repartidor.
        const { count } = await tx.envioDespacho.updateMany({
          where: { id: d.id, estado: { notIn: CERRADOS as any } },
          data: {
            repartidorId: repartidor?.id ?? null,
            historial: [
              ...(Array.isArray(d.historial) ? (d.historial as any[]) : []),
              {
                estado: d.estado,
                fecha: new Date().toISOString(),
                nota,
                ...(user.id && { usuarioId: user.id }),
                ...(quien && { usuarioNombre: quien }),
              },
            ],
          },
        });
        if (count === 0) omitir('Se cerró mientras lo asignabas.');
        else asignados += 1;
      }
      return { asignados, omitidos };
    });
  }

  /**
   * Reprograma un pedido: otro día, otro turno u otro repartidor. Limpia la
   * marca de "no entregado" (el historial queda) y, si estaba en la calle, lo
   * devuelve al almacén sin avisarle nada al cliente.
   */
  async reprogramar(
    user: UsuarioSesion,
    comprobanteId: number,
    dto: ReprogramarRepartoDto,
  ) {
    const empresaId = this.exigirJefe(user);
    const d = await this.cargar(comprobanteId, empresaId);
    if (CERRADOS.includes(d.estado)) {
      throw new BadRequestException(
        d.estado === EstadoDespacho.ENTREGADO
          ? 'Este pedido ya fue entregado: no se puede reprogramar.'
          : 'Este pedido ya fue devuelto: no se puede reprogramar.',
      );
    }
    const cambiaFecha = dto.fechaEstimada !== undefined;
    const cambiaTurno = dto.turnoEnvio !== undefined;
    const cambiaRepartidor = dto.repartidorId !== undefined;
    if (!cambiaFecha && !cambiaTurno && !cambiaRepartidor) {
      throw new BadRequestException(
        'Indica la nueva fecha, el turno o el repartidor.',
      );
    }
    let fecha: Date | undefined;
    if (cambiaFecha) {
      const [y, m, dia] = String(dto.fechaEstimada).split('-').map(Number);
      fecha = new Date(Date.UTC(y, m - 1, dia, 12, 0, 0));
      // 2026-02-31 "existe" para Date (cae en marzo): se rechaza.
      if (fecha.getUTCMonth() !== m - 1 || fecha.getUTCDate() !== dia) {
        throw new BadRequestException('La fecha indicada no existe.');
      }
    }
    const repartidor =
      cambiaRepartidor && dto.repartidorId !== null
        ? await this.repartidorActivo(empresaId, Number(dto.repartidorId))
        : null;

    // Estaba en la calle: vuelve al almacén por el camino de siempre (tienda y
    // embudo), sin aviso al cliente.
    if (d.estado !== EstadoDespacho.PREPARANDO && d.estado !== EstadoDespacho.CONFIRMADO) {
      await this.despachos.update(
        comprobanteId,
        empresaId,
        { estado: EstadoDespacho.CONFIRMADO, notificar: false } as never,
        user.id,
        'Vuelve al almacén para reprogramarse',
      );
    }

    const partes: string[] = [];
    if (fecha) {
      partes.push(
        `para el ${fecha.toLocaleDateString('es-PE', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' })}`,
      );
    }
    if (cambiaTurno) {
      const turno: Record<string, string> = { MANANA: 'mañana', TARDE: 'tarde', NOCHE: 'noche' };
      partes.push(`turno ${turno[String(dto.turnoEnvio)] ?? dto.turnoEnvio}`);
    }
    if (cambiaRepartidor) {
      partes.push(repartidor ? `con ${repartidor.nombre}` : 'sin repartidor asignado');
    }
    await this.anotar(
      d.id,
      `Reprogramado ${partes.join(', ')}`,
      { usuarioId: user.id, nombre: await nombreDeUsuario(this.prisma, user.id) },
      {
        ...(fecha && { fechaEstimada: fecha }),
        ...(cambiaTurno && { turnoEnvio: dto.turnoEnvio }),
        ...(cambiaRepartidor && { repartidorId: repartidor?.id ?? null }),
        noEntregadoEn: null,
        noEntregadoMotivo: null,
      },
    );
    return this.fila(comprobanteId, empresaId);
  }

  /** El pedido vuelve al negocio: DEVUELTO, sin aviso al cliente. */
  async devolver(user: UsuarioSesion, comprobanteId: number, nota?: string) {
    const empresaId = this.exigirJefe(user);
    const d = await this.cargar(comprobanteId, empresaId);
    if (d.estado === EstadoDespacho.DEVUELTO) {
      throw new BadRequestException('Este pedido ya figura como devuelto.');
    }
    if (d.estado === EstadoDespacho.ENTREGADO) {
      throw new BadRequestException(
        'Este pedido ya fue entregado. Si el cliente lo devolvió, regístralo desde Ventas.',
      );
    }
    const aclaracion = String(nota ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    await this.despachos.update(
      comprobanteId,
      empresaId,
      { estado: EstadoDespacho.DEVUELTO, notificar: false } as never,
      user.id,
      aclaracion
        ? `Devuelto por el jefe de reparto: ${aclaracion}`
        : 'Devuelto por el jefe de reparto',
    );
    return this.fila(comprobanteId, empresaId);
  }

  /**
   * El jefe confirma que recibió el dinero de un contraentrega: recién acá se
   * registra el Pago en la venta, con su usuario.
   *
   * Por defecto se confirma lo que declaró el motorizado. Si el paquete lleva
   * varias notas, el cobro se reparte entre ellas en orden. Lo que el
   * motorizado cobró por encima de lo que se debe (un flete, por ejemplo) no
   * es pago de la venta y no se registra como tal.
   *
   * Dos clics seguidos no registran dos pagos: antes de tocar la venta se
   * "toma" la confirmación con una escritura condicionada a que nadie la haya
   * tomado (`cobroConfirmadoEn IS NULL`). Si el registro falla, se suelta.
   */
  /** El pago del flete que viene con la confirmación, ya validado; `null` = no se toca. */
  private async fleteDelCobro(empresaId: number, dto: ConfirmarCobroDto): Promise<number | null> {
    if (dto.pagoFlete === undefined || dto.pagoFlete === null) return null;
    await exigirGastosEnvio(this.prisma, empresaId);
    return montoDeFlete(dto.pagoFlete);
  }

  private notaDeFlete(flete: number | null): string {
    return flete !== null ? ` · Pago del flete: ${soles(flete)}` : '';
  }

  async confirmarCobro(
    user: UsuarioSesion,
    comprobanteId: number,
    dto: ConfirmarCobroDto,
  ) {
    const empresaId = this.exigirJefe(user);
    // "Pago del flete": solo con el plan que lo incluye, y se valida ANTES de
    // tocar el cobro para no dejar un cobro confirmado a medias por esto.
    const flete = await this.fleteDelCobro(empresaId, dto);
    const d = await this.cargar(comprobanteId, empresaId);
    if (d.cobroConfirmadoEn) {
      throw new BadRequestException(
        `Este cobro ya fue confirmado${d.cobroConfirmadoPor ? ` por ${d.cobroConfirmadoPor}` : ''}.`,
      );
    }

    // Saldos en soles: el motorizado cobra en soles aunque la venta sea en dólares.
    const notas = this.notasDelPaquete(d).map((n) => ({
      comprobanteId: n.id as number,
      factor: factorASoles(n),
      saldoNota: saldoDeNota(n),
      saldo: redondear2(saldoDeNota(n) * factorASoles(n)),
      referencia: referenciaDeNota(n),
    }));
    const saldoTotal = redondear2(notas.reduce((s, n) => s + n.saldo, 0));
    if (saldoTotal <= 0) {
      throw new BadRequestException(
        'Esta venta ya no tiene saldo por cobrar: no hay ningún pago que registrar.',
      );
    }

    const declarado = d.cobroDeclaradoEn ? redondear2(d.cobroDeclaradoMonto) : 0;
    const explicito = dto.monto !== undefined && dto.monto !== null;
    const pedido = explicito ? redondear2(dto.monto) : declarado || saldoTotal;
    if (!(pedido > 0)) {
      throw new BadRequestException('Indica el monto que recibiste.');
    }
    if (explicito && pedido > saldoTotal) {
      throw new BadRequestException(
        `El monto (${soles(pedido)}) es mayor a lo que falta pagar de la venta (${soles(saldoTotal)}).`,
      );
    }
    // Lo declarado puede traer un extra que no es de la venta: se aplica hasta el saldo.
    const monto = Math.min(pedido, saldoTotal);

    const medio = String(dto.medio ?? d.cobroDeclaradoMedio ?? d.formaPagoCobro ?? 'EFECTIVO').toUpperCase();
    const medioFinal = esMedioDeCobro(medio) ? medio : dto.medio ? null : 'EFECTIVO';
    if (!medioFinal) {
      throw new BadRequestException(
        'El medio de pago debe ser efectivo, Yape, Plin, transferencia o POS.',
      );
    }
    // Sin `referencia` en el cuerpo vale la declarada; mandarla vacía la quita
    // (el jefe corrige a efectivo un cobro declarado como Yape).
    const referencia =
      String(dto.referencia ?? d.cobroDeclaradoReferencia ?? '').trim().slice(0, 60) || null;

    // N° de operación único (si la empresa lo exige): se valida ANTES de tomar
    // la confirmación, contra todas las notas del paquete.
    if (referencia) {
      await exigirOperacionLibre(this.prisma, {
        empresaId,
        referencias: [referencia],
        comprobanteIds: notas.map((n) => n.comprobanteId),
      });
    }

    const { partes } = repartirCobro(monto, notas);
    const jefe = (await nombreDeUsuario(this.prisma, user.id)) ?? 'Jefe de reparto';
    const ahora = new Date();
    const tomada = await this.prisma.envioDespacho.updateMany({
      where: { id: d.id, cobroConfirmadoEn: null },
      data: {
        cobroConfirmadoEn: ahora,
        cobroConfirmadoPor: jefe,
        // Queda lo que de verdad se confirmó; quién y cuándo lo declaró no se toca.
        cobroDeclaradoMonto: explicito || !d.cobroDeclaradoEn ? monto : declarado,
        cobroDeclaradoMedio: medioFinal,
        cobroDeclaradoReferencia: referencia,
      },
    });
    if (tomada.count === 0) {
      throw new BadRequestException('Este cobro ya fue confirmado hace un momento.');
    }

    const motorizado = d.cobroDeclaradoPor || d.repartidor?.nombre || null;
    let registrado = 0;
    try {
      for (const [i, parte] of partes.entries()) {
        const nota = notas.find((n) => n.comprobanteId === parte.comprobanteId)!;
        // A la moneda de la nota; si queda a céntimos del saldo, se cierra exacto.
        let enMoneda = redondear2(parte.monto / nota.factor);
        if (Math.abs(enMoneda - nota.saldoNota) <= 0.02) enMoneda = nota.saldoNota;
        await this.pagos.registrarPago(
          parte.comprobanteId,
          {
            monto: enMoneda,
            medioPago: medioFinal,
            // Una sola operación paga todo el paquete: el número va en la
            // primera nota; en las demás se deja escrito en la observación.
            ...(referencia && i === 0 ? { referencia } : {}),
            observacion:
              `Cobro de reparto confirmado${motorizado ? ` (cobró ${motorizado})` : ''}` +
              (i > 0 ? ` · mismo pago de ${notas[0].referencia}${referencia ? `, op. ${referencia}` : ''}` : ''),
          },
          user.id,
          empresaId,
        );
        registrado = redondear2(registrado + parte.monto);
      }
    } catch (e) {
      if (registrado <= 0) {
        // Nada entró a la venta: se suelta la confirmación y queda como estaba.
        await this.prisma.envioDespacho.updateMany({
          where: { id: d.id, cobroConfirmadoEn: ahora },
          data: {
            cobroConfirmadoEn: null,
            cobroConfirmadoPor: null,
            cobroDeclaradoMonto: d.cobroDeclaradoMonto,
            cobroDeclaradoMedio: d.cobroDeclaradoMedio,
            cobroDeclaradoReferencia: d.cobroDeclaradoReferencia,
          },
        });
        throw e;
      }
      // Entró una parte: no se suelta (se registraría dos veces). Queda dicho
      // qué falta para que lo completen a mano.
      const falta = redondear2(monto - registrado);
      this.logger.error(
        `Cobro de reparto ${comprobanteId}: se registraron ${soles(registrado)} y fallaron ${soles(falta)}: ${e instanceof Error ? e.message : String(e)}`,
      );
      await this.anotar(
        d.id,
        `Cobro confirmado a medias: se registraron ${soles(registrado)}; faltan ${soles(falta)} por registrar en Gestión de pagos`,
        { usuarioId: user.id, nombre: jefe },
      );
      throw new BadRequestException(
        `Se registraron ${soles(registrado)}, pero ${soles(falta)} no se pudieron registrar` +
          `${e instanceof Error && e.message ? ` (${e.message})` : ''}. Regístralos en Gestión de pagos.`,
      );
    }

    const extra = redondear2(pedido - monto);
    await this.anotar(
      d.id,
      `Cobro confirmado: ${soles(monto)} (${medioFinal}${referencia ? `, op. ${referencia}` : ''})` +
        (extra > 0 ? `. El motorizado declaró ${soles(pedido)}: ${soles(extra)} no son de la venta` : '') +
        this.notaDeFlete(flete),
      { usuarioId: user.id, nombre: jefe },
      flete !== null ? { costoCourier: flete } : {},
    );
    return this.fila(comprobanteId, empresaId);
  }

  // ───────────────────────────── Motorizado ─────────────────────────────

  /**
   * Las entregas del motorizado. Sin fecha: todo lo que tiene pendiente (de
   * cualquier día) y lo que cerró hoy. Con fecha: lo de ese día.
   *
   * El resumen sale de todo el día, no de la pestaña elegida con `ver`.
   */
  async misEntregas(user: UsuarioSesion, q: MisEntregasQueryDto) {
    const { empresaId, repartidor } = await this.exigirMotorizado(user);
    const dia = this.filtroDeDia(q.fecha || this.hoyLima());
    const abiertos = { estado: { notIn: CERRADOS as any } };
    const cerrados = { estado: { in: CERRADOS as any } };
    const cerradoEseDia = {
      ...cerrados,
      OR: [
        { entregadoEn: dia.instante },
        // Devuelto (o entregado sin hora, dato viejo): cuenta el día en que se tocó.
        { entregadoEn: null, actualizadoEn: dia.instante },
      ],
    };
    const alcance = q.fecha
      ? { OR: [dia.programado, cerradoEseDia] }
      : { OR: [abiertos, cerradoEseDia] };

    const todas = await this.prisma.envioDespacho.findMany({
      where: {
        AND: [
          {
            transportista: TRANSPORTISTA_PROPIO,
            repartidorId: repartidor.id,
            comprobante: { empresaId, ...NO_ANULADO },
          },
          alcance,
        ],
      } as any,
      include: DESPACHO_INCLUDE,
      orderBy: [
        { fechaEstimada: { sort: 'asc', nulls: 'last' } },
        { creadoEn: 'asc' },
      ],
      take: 500,
    });
    const fotos = await this.fotosDe(todas.map((d) => d.id));

    const resumen = {
      pendientes: 0,
      enCamino: 0,
      entregados: 0,
      noEntregados: 0,
      cobradoDeclarado: 0,
    };
    for (const d of todas) {
      const situacion = situacionDeReparto(d);
      if (situacion === 'EN_CAMINO') resumen.enCamino += 1;
      else if (situacion === 'ENTREGADO') resumen.entregados += 1;
      else if (situacion === 'NO_ENTREGADO') resumen.noEntregados += 1;
      else if (situacion !== 'DEVUELTO') resumen.pendientes += 1;
      if (d.cobroDeclaradoEn) {
        resumen.cobradoDeclarado += Number(d.cobroDeclaradoMonto ?? 0);
      }
    }
    resumen.cobradoDeclarado = redondear2(resumen.cobradoDeclarado);

    const ver = String(q.ver ?? 'PENDIENTES').toUpperCase();
    const visibles = todas.filter((d) => {
      const cerrado = CERRADOS.includes(d.estado);
      if (ver === 'HECHAS') return cerrado;
      if (ver === 'TODAS') return true;
      return !cerrado;
    });
    return {
      repartidor,
      data: visibles.map((d) => this.entregaDe(d, fotos.get(d.id))),
      resumen,
    };
  }

  /**
   * El motorizado confirma que la entrega es suya (PROPIOS y asignada a su
   * repartidor). Devuelve lo que hace falta para firmar la acción.
   */
  async entregaPropia(user: UsuarioSesion, comprobanteId: number) {
    const sesion = await this.exigirMotorizado(user);
    const d = await this.cargar(comprobanteId, sesion.empresaId, {
      repartidorId: sesion.repartidor.id,
    });
    return { ...sesion, despacho: d };
  }

  /** "Salí" / "entregué" desde el usuario del motorizado. */
  async marcarEstado(
    user: UsuarioSesion,
    comprobanteId: number,
    estado: string,
    momento?: MomentoDeAccion | null,
  ) {
    const { empresaId, repartidor, usuarioId, despacho } = await this.entregaPropia(
      user,
      comprobanteId,
    );
    const marca = String(estado ?? '').toUpperCase();
    // Reintento de la cola del celular (se cortó la señal antes de la
    // respuesta): ya está como pidió, responde bien y no toca nada.
    if (yaEstabaHecho(despacho, marca)) {
      return this.entrega(comprobanteId, empresaId, repartidor.id);
    }
    const hecho = horaRealDeAccion(momento?.hechoEn, momento?.enviadoEn);
    await this.despachos.marcarComoRepartidor(
      comprobanteId,
      empresaId,
      marca,
      { usuarioId, origen: 'su usuario', hechoEn: hecho },
    );
    return this.entrega(comprobanteId, empresaId, repartidor.id);
  }

  /** "No se pudo entregar" desde el usuario del motorizado. */
  async noEntregado(user: UsuarioSesion, comprobanteId: number, dto: NoEntregadoDto) {
    const { empresaId, repartidor, usuarioId, despacho } = await this.entregaPropia(
      user,
      comprobanteId,
    );
    // Reintento de la cola: ya quedó marcado con este mismo motivo.
    const motivo = leerMotivoNoEntrega(dto?.motivo, dto?.nota);
    if (!('error' in motivo) && yaEstabaHecho(despacho, 'NO_ENTREGADO', motivo.guardado)) {
      return this.entrega(comprobanteId, empresaId, repartidor.id);
    }
    const hecho = horaRealDeAccion(dto?.hechoEn, dto?.enviadoEn);
    await this.registrarNoEntregado(
      comprobanteId,
      empresaId,
      dto,
      { usuarioId, nombre: repartidor.nombre },
      hecho,
    );
    return this.entrega(comprobanteId, empresaId, repartidor.id);
  }

  /** "Registrar cobro" desde el usuario del motorizado. */
  async declararCobro(user: UsuarioSesion, comprobanteId: number, dto: DeclararCobroDto) {
    const { empresaId, repartidor, usuarioId, despacho } = await this.entregaPropia(
      user,
      comprobanteId,
    );
    await this.registrarCobroDeclarado(despacho, dto, {
      usuarioId,
      nombre: repartidor.nombre,
    });
    return this.entrega(comprobanteId, empresaId, repartidor.id);
  }

  // ───────────────────────── Enlace público ─────────────────────────

  // ─────────────────── Lo que comparten usuario y enlace ───────────────────

  private async registrarNoEntregado(
    comprobanteId: number,
    empresaId: number,
    dto: NoEntregadoDto,
    firma: Firma,
    hecho: Date = new Date(),
  ): Promise<void> {
    const motivo = leerMotivoNoEntrega(dto?.motivo, dto?.nota);
    if ('error' in motivo) throw new BadRequestException(motivo.error);
    await this.despachos.marcarNoEntregado(comprobanteId, empresaId, {
      guardado: motivo.guardado,
      texto: motivo.texto,
      usuarioId: firma.usuarioId,
      quien: firma.nombre,
      en: hecho,
    });
    await this.avisarAlJefe(comprobanteId, empresaId, (pedido, cliente) => ({
      tipo: 'WARNING',
      titulo: `No se pudo entregar · ${pedido}`,
      mensaje:
        `${firma.nombre} no pudo entregar el pedido de ${cliente}: ${motivo.texto}. ` +
        'Reprográmalo o márcalo devuelto desde Reparto propio.',
      metaData: { tipo: 'REPARTO_NO_ENTREGADO', comprobanteId },
    }));
  }

  /**
   * Aviso al jefe de reparto (campana y celular). Nunca falla: lo que hizo el
   * motorizado ya quedó guardado y el jefe igual lo ve en su panel.
   */
  private async avisarAlJefe(
    comprobanteId: number,
    empresaId: number,
    armar: (
      pedido: string,
      cliente: string,
    ) => {
      tipo: 'INFO' | 'WARNING';
      titulo: string;
      mensaje: string;
      metaData: Record<string, any>;
    },
  ): Promise<void> {
    if (!this.moduleRef) return;
    try {
      const c = await this.prisma.comprobante.findFirst({
        where: { id: comprobanteId, empresaId },
        select: {
          serie: true,
          correlativo: true,
          cliente: { select: { nombre: true } },
          envioDespacho: { select: { nombreDestinatario: true } },
        },
      });
      if (!c) return;
      const pedido = `${c.serie}-${String(c.correlativo).padStart(8, '0')}`;
      const cliente =
        c.envioDespacho?.nombreDestinatario || c.cliente?.nombre || 'tu cliente';
      const notificaciones = this.moduleRef.get(NotificacionesService, {
        strict: false,
      });
      await notificaciones.notificarJefesReparto({
        empresaId,
        ...armar(pedido, cliente),
      });
    } catch (e) {
      this.logger.warn(
        `No se pudo avisar al jefe de reparto (${comprobanteId}): ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * El motorizado declara lo que cobró. NO crea ningún pago: la venta sigue
   * debiendo hasta que el jefe confirme que recibió el dinero.
   *
   * Puede corregir su declaración las veces que haga falta mientras el jefe
   * no la confirme; después queda cerrada.
   */
  private async registrarCobroDeclarado(
    d: { id: number; estado: string; cobroConfirmadoEn: Date | null },
    dto: DeclararCobroDto,
    firma: Firma,
  ): Promise<void> {
    const confirmado =
      'El jefe de reparto ya confirmó este cobro: no se puede cambiar. Si hay un error, avísale.';
    if (d.cobroConfirmadoEn) throw new BadRequestException(confirmado);
    if (d.estado === EstadoDespacho.DEVUELTO) {
      throw new BadRequestException(
        'Este pedido figura como devuelto: no se registra un cobro.',
      );
    }
    const monto = redondear2(dto?.monto);
    if (!(monto > 0)) {
      throw new BadRequestException('Indica cuánto cobraste (un monto mayor a cero).');
    }
    if (monto > 999_999.99) {
      throw new BadRequestException('El monto indicado es demasiado alto. Revísalo.');
    }
    const medio = String(dto?.medio ?? '').trim().toUpperCase();
    if (!esMedioDeCobro(medio)) {
      throw new BadRequestException(
        'Indica cómo te pagaron: efectivo, Yape, Plin, transferencia o POS.',
      );
    }
    const referencia = String(dto?.referencia ?? '').trim().slice(0, 60) || null;

    const { count } = await this.prisma.envioDespacho.updateMany({
      where: { id: d.id, cobroConfirmadoEn: null },
      data: {
        cobroDeclaradoMonto: monto,
        cobroDeclaradoMedio: medio,
        cobroDeclaradoReferencia: referencia,
        cobroDeclaradoEn: new Date(),
        cobroDeclaradoPor: firma.nombre,
      },
    });
    if (count === 0) throw new BadRequestException(confirmado);
    await this.anotar(
      d.id,
      `Cobro declarado: ${soles(monto)} (${medio}${referencia ? `, op. ${referencia}` : ''})`,
      firma,
    );
    const venta = await this.prisma.envioDespacho.findUnique({
      where: { id: d.id },
      select: { comprobanteId: true, comprobante: { select: { empresaId: true } } },
    });
    if (venta?.comprobante) {
      await this.avisarAlJefe(venta.comprobanteId, venta.comprobante.empresaId, (pedido, cliente) => ({
        tipo: 'INFO',
        titulo: `Cobro por confirmar · ${pedido}`,
        mensaje:
          `${firma.nombre} registró que cobró ${soles(monto)} (${medio}) a ${cliente}. ` +
          'Cuando recibas el dinero, confírmalo en Reparto propio para que la venta quede pagada.',
        metaData: { tipo: 'REPARTO_COBRO_DECLARADO', comprobanteId: venta.comprobanteId, monto, medio },
      }));
    }
  }
}
