import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { montoEnPen } from '../common/utils/moneda.util';
import {
  egresosCajaWhere,
  normalizarEgresoCaja,
  fechaKeyLima,
  EGRESO_CAJA_SELECT,
} from '../common/utils/egresos-caja.util';
import { montoCompraEnSoles, pagoCompraEnSoles } from '../common/utils/moneda-compra';
import { NOTA_SIN_CONVERTIR } from '../comprobante/convertidos';
import {
  filtroExcluirConvertidos,
  ingresoLineaSinIgv,
  costoSegunCriterio,
  normalizarCriterio,
} from './igv-ventas';
import { COMPRA_CON_DINERO, PAGO_DE_COMPRA_CON_DINERO } from '../compras/solo-credito-igv';
import { exigirDeLaEmpresa } from '../common/utils/pertenece-a-empresa';
import { NOTA_CONVERTIDA } from '../comprobante/convertidos';
import { normalizarTurnos, resumirVentasPorHorario, turnosGuardados } from './ventas-horario';

@Injectable()
export class FinanzasService {
  constructor(private readonly prisma: PrismaService) {}

  // ── Ventas por horario, vendedor y canal ─────────────────────────────────

  async ventasPorHorario(
    empresaId: number,
    fechaInicio?: string,
    fechaFin?: string,
    sedeId?: number,
  ) {
    const valida = (f?: string) => !!f && /^\d{4}-\d{2}-\d{2}$/.test(f);
    if (!valida(fechaInicio) || !valida(fechaFin)) {
      throw new BadRequestException('fechaInicio y fechaFin (AAAA-MM-DD) son requeridos.');
    }
    const gte = new Date(`${fechaInicio}T00:00:00.000-05:00`);
    const lte = new Date(`${fechaFin}T23:59:59.999-05:00`);
    if (lte.getTime() - gte.getTime() > 400 * 86400000) {
      throw new BadRequestException('El periodo no puede pasar de un año.');
    }

    const [ventas, empresa] = await Promise.all([
      this.prisma.comprobante.findMany({
        where: {
          empresaId,
          ...(sedeId ? { sedeId } : {}),
          fechaEmision: { gte, lte },
          estadoEnvioSunat: { not: 'ANULADO' as any },
          // Notas de crédito/débito, cotizaciones y OT no son pedidos; la
          // nota ya convertida cuenta por su boleta/factura.
          tipoDoc: { notIn: ['07', '08', 'COT', 'OT'] },
          NOT: NOTA_CONVERTIDA,
        },
        select: {
          creadoEn: true,
          usuarioId: true,
          vendedorCampoId: true,
          vendedorCampoNombre: true,
          canalVenta: true,
          mtoImpVenta: true,
          tipoMoneda: true,
          tipoCambio: true,
          usuario: { select: { nombre: true } },
        },
      }),
      this.prisma.empresa.findUnique({
        where: { id: empresaId },
        select: { comisionDesdePedido: true, turnosVenta: true },
      }),
    ]);

    // vendedorCampoNombre es texto denormalizado que no todos los clientes
    // mandan (app, API): si falta, el nombre sale del usuario.
    const idsCampo = [
      ...new Set(
        ventas
          .filter((v) => v.vendedorCampoId && !v.vendedorCampoNombre?.trim())
          .map((v) => v.vendedorCampoId as number),
      ),
    ];
    const nombresCampo = new Map(
      idsCampo.length
        ? (
            await this.prisma.usuario.findMany({
              where: { empresaId, id: { in: idsCampo } },
              select: { id: true, nombre: true },
            })
          ).map((u) => [u.id, u.nombre])
        : [],
    );

    return resumirVentasPorHorario(
      ventas.map((v) => ({
        creadoEn: v.creadoEn,
        vendedorId: v.vendedorCampoId ?? v.usuarioId ?? null,
        vendedorNombre: v.vendedorCampoId
          ? v.vendedorCampoNombre?.trim() ||
            nombresCampo.get(v.vendedorCampoId) ||
            null
          : (v.usuario?.nombre ?? null),
        canalVenta: v.canalVenta,
        monto: montoEnPen(v.mtoImpVenta, v.tipoMoneda, v.tipoCambio),
      })),
      empresa?.comisionDesdePedido ?? null,
      turnosGuardados(empresa?.turnosVenta),
    );
  }

  /** Turnos de venta propios (lives). Vacío = mañana/tarde/noche de siempre. */
  async obtenerTurnos(empresaId: number) {
    const e = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { turnosVenta: true },
    });
    return { turnos: turnosGuardados(e?.turnosVenta) ?? [] };
  }

  async fijarTurnos(empresaId: number, entrada: unknown) {
    const turnos = normalizarTurnos(entrada ?? []);
    if (typeof turnos === 'string') throw new BadRequestException(turnos);
    await this.prisma.empresa.update({
      where: { id: empresaId },
      data: { turnosVenta: turnos.length ? turnos : Prisma.DbNull },
    });
    return { turnos };
  }

  // ── Compromisos mensuales (préstamo, alquiler…) ──────────────────────────

  listarCompromisos(empresaId: number) {
    return this.prisma.compromisoMensual.findMany({
      where: { empresaId, activo: true },
      orderBy: { creadoEn: 'asc' },
    });
  }

  private validarCompromiso(body: { nombre?: unknown; monto?: unknown }) {
    const nombre = String(body?.nombre ?? '').trim();
    const monto = Number(body?.monto);
    if (!nombre) throw new BadRequestException('Ponle un nombre al compromiso.');
    if (!Number.isFinite(monto) || monto <= 0) {
      throw new BadRequestException('El monto mensual debe ser mayor a 0.');
    }
    return { nombre: nombre.slice(0, 120), monto: Math.round(monto * 100) / 100 };
  }

  crearCompromiso(empresaId: number, body: { nombre?: unknown; monto?: unknown }) {
    return this.prisma.compromisoMensual.create({
      data: { empresaId, ...this.validarCompromiso(body) },
    });
  }

  async actualizarCompromiso(
    empresaId: number,
    id: number,
    body: { nombre?: unknown; monto?: unknown },
  ) {
    const existe = await this.prisma.compromisoMensual.findFirst({
      where: { id, empresaId, activo: true },
      select: { id: true },
    });
    if (!existe) throw new NotFoundException('Compromiso no encontrado.');
    return this.prisma.compromisoMensual.update({
      where: { id },
      data: this.validarCompromiso(body),
    });
  }

  async eliminarCompromiso(empresaId: number, id: number) {
    const r = await this.prisma.compromisoMensual.updateMany({
      where: { id, empresaId, activo: true },
      data: { activo: false },
    });
    if (!r.count) throw new NotFoundException('Compromiso no encontrado.');
    return { ok: true };
  }


  private parseRange(fechaInicio?: string, fechaFin?: string) {
    if (!fechaInicio || !fechaFin) {
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      return { gte: start, lte: end };
    }
    const start = new Date(`${fechaInicio}T00:00:00.000-05:00`);
    const end = new Date(`${fechaFin}T23:59:59.999-05:00`);
    return { gte: start, lte: end };
  }

  async getResumenFinanciero(
    empresaId: number,
    fechaInicio?: string,
    fechaFin?: string,
    sedeId?: number,
    usuarioId?: number,
  ) {
    const rangoFecha = this.parseRange(fechaInicio, fechaFin);

    // 1. Cuentas por Pagar (Compras) — filtradas por sede
    // Saldo en soles: las compras en dólares se convierten con su TC.
    const porPagarFilas = await this.prisma.compra.findMany({
      where: {
        empresaId,
        ...(sedeId ? { sedeId } : {}),
        estado: { notIn: ['ANULADO', 'RECHAZADA', 'PENDIENTE_APROBACION'] as any },
        saldo: { gt: 0 },
        // Solo para crédito de IGV: la empresa no la debe.
        ...COMPRA_CON_DINERO,
      },
      select: { saldo: true, moneda: true, tipoCambio: true },
    });
    const porPagarAgg = {
      _sum: {
        saldo: porPagarFilas.reduce(
          (acc, c) => acc + montoCompraEnSoles(c.saldo, c),
          0,
        ),
      },
    };

    // 2. Cuentas por Cobrar — filtradas por sede
    const porCobrarAgg = await this.prisma.comprobante.aggregate({
      where: {
        empresaId,
        ...(sedeId ? { sedeId } : {}),
        ...(usuarioId ? { usuarioId } : {}),
        estadoEnvioSunat: { notIn: ['ANULADO'] },
        estadoPago: { notIn: ['COMPLETADO', 'ANULADO'] },
        // Mismo criterio que Cuentas por cobrar: sin pedidos (NP), cotizaciones ni
        // notas de crédito, y sin notas ya convertidas: su deuda vive en el formal.
        // Si no, una NV a crédito facturada y cobrada seguía sumando (WAWABB, 04-12).
        tipoDoc: { notIn: ['NP', 'COT', '07'] },
        saldo: { gt: 0 },
        ...NOTA_SIN_CONVERTIR,
      },
      _sum: { saldo: true },
    });

    const totalPorCobrar = Number(porCobrarAgg._sum.saldo || 0);

    // 3. Flujo de Caja (Ingresos vs Egresos) en el rango de fechas.
    // Fuente principal: pagos reales. Respaldo: comprobantes antiguos completados sin pagos.
    // Se excluyen las COTIZACIONES (COT) — son presupuestos, no ventas — y las
    // notas de crédito (07) — son devoluciones, no ingresos. Antes se colaban en el
    // flujo de caja e inflaban los ingresos del día (ej. cotizaciones marcadas COMPLETADO).
    const TIPOS_NO_INGRESO = ['COT', '07'];
    const pagosIngreso = await this.prisma.pago.findMany({
      where: {
        empresaId,
        fecha: rangoFecha,
        comprobante: {
          ...(sedeId ? { sedeId } : {}),
          ...(usuarioId ? { usuarioId } : {}),
          estadoEnvioSunat: { not: 'ANULADO' },
          tipoDoc: { notIn: TIPOS_NO_INGRESO },
        },
      },
      select: {
        fecha: true,
        monto: true,
        medioPago: true,
        referencia: true,
        cuentaBancaria: {
          select: { banco: true, alias: true, numeroCuenta: true },
        },
        // El pago se guarda en la moneda nativa del comprobante (p.ej. USD si la
        // Nota de Venta/Factura se emitió en dólares). Se necesita para convertir
        // a soles antes de sumar — de lo contrario un pago de US$ 4,000 se sumaba
        // como si fueran S/ 4,000.
        comprobante: {
          select: { tipoMoneda: true, tipoCambio: true },
        },
      },
    });

    const ventasContadoSinPago = await this.prisma.comprobante.findMany({
      where: {
        empresaId,
        ...(sedeId ? { sedeId } : {}),
        ...(usuarioId ? { usuarioId } : {}),
        fechaEmision: rangoFecha,
        formaPagoTipo: { in: ['Contado', 'CONTADO', 'contado'] },
        estadoEnvioSunat: { not: 'ANULADO' },
        estadoPago: 'COMPLETADO',
        tipoDoc: { notIn: TIPOS_NO_INGRESO },
        pagos: { none: {} },
        // Igual que en caja: el formal que sale de convertir un informal ya
        // cobrado no tiene pagos propios (la plata ingresó con la nota). Sin este
        // filtro el mismo cobro inflaba los ingresos del flujo de caja.
        comprobanteOrigenId: null,
      },
      select: {
        fechaEmision: true,
        mtoImpVenta: true,
        medioPago: true,
        tipoMoneda: true,
        tipoCambio: true,
      },
    });

    // PAGOS A PROVEEDORES (Egreso Real) — filtrados por sede
    // Egreso real en soles: un pago de factura en dólares sale al TC del día
    // del pago (montoSoles), no por su valor nominal en US$.
    const pagosComprasFilas = await this.prisma.pagoCompra.findMany({
      where: {
        empresaId,
        fecha: rangoFecha,
        // Una factura registrada solo por su IGV no sacó plata de la caja.
        ...PAGO_DE_COMPRA_CON_DINERO,
      },
      select: {
        fecha: true,
        monto: true,
        montoSoles: true,
        tipoCambio: true,
        moneda: true,
        compra: { select: { moneda: true, tipoCambio: true } },
      },
    });
    const pagosPorFecha = new Map<string, { fecha: Date; soles: number }>();
    for (const p of pagosComprasFilas) {
      const clave = p.fecha.toISOString().split('T')[0];
      const actual = pagosPorFecha.get(clave) ?? { fecha: p.fecha, soles: 0 };
      actual.soles += pagoCompraEnSoles(p, p.compra);
      pagosPorFecha.set(clave, actual);
    }
    const pagosCompras = Array.from(pagosPorFecha.values()).map((p) => ({
      fecha: p.fecha,
      _sum: { monto: p.soles },
    }));

    // Mapear datos para el gráfico
    const mapDatos = new Map<
      string,
      { fecha: string; ingresos: number; egresos: number }
    >();

    const resumenMetodos = new Map<
      string,
      { metodo: string; total: number; cantidad: number; referencias: number }
    >();
    const sumarMetodo = (
      metodoRaw: string | null | undefined,
      monto: number,
      tieneReferencia = false,
    ) => {
      const metodo = String(metodoRaw || 'EFECTIVO').toUpperCase();
      const actual = resumenMetodos.get(metodo) || {
        metodo,
        total: 0,
        cantidad: 0,
        referencias: 0,
      };
      actual.total += Number(monto || 0);
      actual.cantidad += 1;
      if (tieneReferencia) actual.referencias += 1;
      resumenMetodos.set(metodo, actual);
    };

    pagosIngreso.forEach((p) => {
      const montoPen = montoEnPen(
        p.monto,
        p.comprobante?.tipoMoneda,
        p.comprobante?.tipoCambio,
      );
      const fecha = p.fecha.toISOString().split('T')[0];
      const actual = mapDatos.get(fecha) || { fecha, ingresos: 0, egresos: 0 };
      actual.ingresos += montoPen;
      mapDatos.set(fecha, actual);
      sumarMetodo(p.medioPago, montoPen, Boolean(p.referencia));
    });

    ventasContadoSinPago.forEach((v) => {
      const fecha = v.fechaEmision.toISOString().split('T')[0];
      const montoPen = montoEnPen(v.mtoImpVenta, v.tipoMoneda, v.tipoCambio);
      const actual = mapDatos.get(fecha) || { fecha, ingresos: 0, egresos: 0 };
      actual.ingresos += montoPen;
      mapDatos.set(fecha, actual);
      sumarMetodo(v.medioPago, montoPen, false);
    });

    // Procesar Egresos (Pagos a Proveedores)
    pagosCompras.forEach((p) => {
      const fecha = p.fecha.toISOString().split('T')[0];
      const actual = mapDatos.get(fecha) || { fecha, ingresos: 0, egresos: 0 };
      actual.egresos += Number(p._sum.monto || 0);
      mapDatos.set(fecha, actual);
    });

    // GASTOS OPERATIVOS (Egreso real) — antes NO se incluían en el flujo de caja,
    // por eso los gastos no aparecían en Egresos. Son a nivel empresa (sin sede).
    const gastosOperativos = await this.prisma.gastoOperativo.findMany({
      where: {
        empresaId,
        OR: [
          { fecha: rangoFecha },
          {
            recurrenteDiario: true,
            fechaInicio: { lte: rangoFecha.lte },
            OR: [{ fechaFin: null }, { fechaFin: { gte: rangoFecha.gte } }],
          },
        ],
      },
    });
    const hoyGasto = new Date();
    gastosOperativos.forEach((g) => {
      const monto = Number(g.monto || 0);
      const sumar = (fecha: string) => {
        const actual = mapDatos.get(fecha) || { fecha, ingresos: 0, egresos: 0 };
        actual.egresos += monto;
        mapDatos.set(fecha, actual);
      };
      if (g.recurrenteDiario) {
        // Recurrente diario: suma su monto por cada día ACTIVO del rango
        // (igual que listarEgresos), acotado hasta hoy.
        const inicio =
          g.fechaInicio && g.fechaInicio > rangoFecha.gte
            ? g.fechaInicio
            : rangoFecha.gte;
        const finClamp =
          g.fechaFin && g.fechaFin < rangoFecha.lte
            ? g.fechaFin
            : rangoFecha.lte;
        const fin = hoyGasto < finClamp ? hoyGasto : finClamp;
        for (
          const d = new Date(inicio);
          d <= fin;
          d.setDate(d.getDate() + 1)
        ) {
          sumar(d.toISOString().split('T')[0]);
        }
      } else if (g.fecha) {
        sumar(g.fecha.toISOString().split('T')[0]);
      }
    });

    // GASTOS DE CAJA (MovimientoCaja EGRESO) — misma naturaleza que los gastos
    // operativos: plata que salió del negocio. Antes no se leían acá y el P&L
    // reportaba egresos en 0 aunque el efectivo hubiera salido del cajón.
    const egresosCaja = await this.prisma.movimientoCaja.findMany({
      where: egresosCajaWhere(empresaId, rangoFecha.gte, rangoFecha.lte),
      select: { fecha: true, monto: true },
    });
    egresosCaja.forEach((e) => {
      const fecha = fechaKeyLima(e.fecha);
      const actual = mapDatos.get(fecha) || { fecha, ingresos: 0, egresos: 0 };
      actual.egresos += Number(e.monto || 0);
      mapDatos.set(fecha, actual);
    });

    const chartData = Array.from(mapDatos.values()).sort((a, b) =>
      a.fecha.localeCompare(b.fecha),
    );

    const ingresosMes = chartData.reduce((acc, curr) => acc + curr.ingresos, 0);
    const egresosMes = chartData.reduce((acc, curr) => acc + curr.egresos, 0);
    const balanceMes = ingresosMes - egresosMes;
    const metodosPago = Array.from(resumenMetodos.values())
      .map((item) => ({
        ...item,
        total: Number(item.total.toFixed(2)),
        explicacion: this.explicacionMetodoPago(item.metodo),
      }))
      .sort((a, b) => b.total - a.total);

    return {
      kpis: {
        porPagar: Number(porPagarAgg._sum.saldo || 0),
        porCobrar: totalPorCobrar,
        ingresosPeriodo: ingresosMes,
        egresosPeriodo: egresosMes,
        balancePeriodo: balanceMes,
      },
      chartData,
      metodosPago,
      conciliacion: {
        fuentePrincipal: 'pagos',
        pagosRegistrados: pagosIngreso.length,
        comprobantesRespaldo: ventasContadoSinPago.length,
        totalPorMetodo: Number(
          metodosPago.reduce((sum, item) => sum + item.total, 0).toFixed(2),
        ),
      },
    };
  }

  private explicacionMetodoPago(metodo: string) {
    const labels: Record<string, string> = {
      EFECTIVO: 'Dinero físico que debe cuadrar con caja.',
      YAPE: 'Cobros que deben coincidir con el movimiento de Yape.',
      PLIN: 'Cobros que deben coincidir con el movimiento de Plin.',
      TRANSFERENCIA: 'Depósitos bancarios con cuenta destino y operación.',
      TARJETA: 'Voucher/POS o pasarela, pendiente de liquidación bancaria.',
      MIXTO:
        'Pago antiguo sin separación; las nuevas ventas mixtas se distribuyen por método.',
    };
    return labels[metodo] || 'Ingreso registrado por método de pago.';
  }

  async getResumenEcommerce(
    empresaId: number,
    fechaInicioStr?: string,
    fechaFinStr?: string,
    sedeId?: number | null,
  ) {
    const hoy = new Date();
    const inicioRango = fechaInicioStr
      ? new Date(`${fechaInicioStr}T00:00:00`)
      : new Date(hoy.getFullYear(), hoy.getMonth(), 1);
    const finRango = fechaFinStr
      ? new Date(`${fechaFinStr}T23:59:59.999`)
      : new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0, 23, 59, 59, 999);

    const comprobanteWhere: any = {
      empresaId,
      estadoEnvioSunat: { not: 'ANULADO' },
      // Excluir cotizaciones (COT, presupuestos) y notas de crédito (07, devoluciones):
      // no son ventas reales y no deben contar en ingresos/rentabilidad.
      tipoDoc: { notIn: ['COT', '07'] },
      fechaEmision: { gte: inicioRango, lte: finRango },
      // Una nota de venta convertida no suma: suma su boleta.
      ...filtroExcluirConvertidos,
    };
    if (sedeId) {
      comprobanteWhere.sedeId = sedeId;
    }

    // Detalles de ventas del mes con info de producto
    const detalles = await this.prisma.detalleComprobante.findMany({
      where: {
        comprobante: comprobanteWhere,
      },
      include: {
        producto: {
          select: {
            id: true,
            descripcion: true,
            costoPromedio: true,
            costoFijo: true,
            tipoAfectacionIGV: true,
          },
        },
        // El tipo decide si se descuenta IGV; la moneda, si hay que convertir.
        comprobante: {
          select: {
            id: true,
            tipoDoc: true,
            tipoMoneda: true,
            tipoCambio: true,
            mtoDescuentoGlobal: true,
          },
        },
      },
    });

    // Mismo criterio de IGV que el Análisis Financiero: venta y costo en una sola base.
    const empresaIgv = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { criterioIgvVentas: true },
    });
    const criterioIgv = normalizarCriterio(empresaIgv?.criterioIgvVentas);

    // Gasto de publicidad real hasta hoy por producto en el rango
    const finReal = hoy < finRango ? hoy : finRango;
    const campanas = await this.prisma.campanaMarketing.findMany({
      where: { empresaId },
    });
    const gastoAdsPorProducto = new Map<number, number>();
    let gastoAdsTotal = 0;
    for (const c of campanas) {
      if (c.estado === 'PAUSADA' || !c.productoId) continue;
      const inicio = c.fechaInicio > inicioRango ? c.fechaInicio : inicioRango;
      if (inicio > finReal) continue;
      const dias = Math.max(
        0,
        Math.ceil((finReal.getTime() - inicio.getTime()) / 86400000),
      );
      const gasto = Number(c.presupuestoDiario) * dias;
      gastoAdsPorProducto.set(
        c.productoId,
        (gastoAdsPorProducto.get(c.productoId) ?? 0) + gasto,
      );
      gastoAdsTotal += gasto;
    }

    // Comisiones pagadas/pendientes del rango
    const comisionesWhere: any = {
      empresaId,
      comprobante: comprobanteWhere,
    };

    const comisionesAgg = await this.prisma.comisionVendedor.aggregate({
      where: comisionesWhere,
      _sum: { montoComision: true },
    });
    const totalComisiones = Number(comisionesAgg._sum.montoComision ?? 0);

    // Acumular totales y por producto
    const comprobanteIds = new Set<number>();
    let ingresos = 0,
      costoMercaderia = 0,
      costoEnvios = 0;

    type ProdEntry = {
      descripcion: string;
      unidades: number;
      ingresos: number;
      costoMercaderia: number;
      costoEnvio: number;
      ads: number;
    };
    const porProducto = new Map<number, ProdEntry>();

    // Total por comprobante, para repartir su descuento global entre las líneas.
    const brutoPorComprobante = new Map<number, number>();
    for (const d of detalles) {
      const prev = brutoPorComprobante.get(d.comprobanteId) ?? 0;
      brutoPorComprobante.set(
        d.comprobanteId,
        prev +
          ingresoLineaSinIgv(
            String((d as any).comprobante?.tipoDoc ?? ''),
            {
              cantidad: Number(d.cantidad),
              mtoPrecioUnitario: Number(d.mtoPrecioUnitario),
              mtoValorVenta: (d as any).mtoValorVenta,
              tipAfeIgv: (d as any).tipAfeIgv,
            },
            criterioIgv,
          ),
      );
    }

    for (const d of detalles) {
      const cant = Number(d.cantidad);
      const comp = (d as any).comprobante;
      const bruto = ingresoLineaSinIgv(
        String(comp?.tipoDoc ?? ''),
        {
          cantidad: cant,
          mtoPrecioUnitario: Number(d.mtoPrecioUnitario),
          mtoValorVenta: (d as any).mtoValorVenta,
          tipAfeIgv: (d as any).tipAfeIgv,
        },
        criterioIgv,
      );
      const totalDoc = brutoPorComprobante.get(d.comprobanteId) ?? 0;
      const descuentoGlobal = Number(comp?.mtoDescuentoGlobal ?? 0);
      const suParte =
        descuentoGlobal > 0 && totalDoc > 0
          ? (descuentoGlobal * bruto) / totalDoc
          : 0;
      // En soles: una venta en dólares se convierte con el TC del documento.
      const ingreso = montoEnPen(
        bruto - suParte,
        comp?.tipoMoneda,
        comp?.tipoCambio,
      );
      // En la misma base que el ingreso (ver costoSegunCriterio).
      const costo = d.producto
        ? costoSegunCriterio(
            Number(d.producto.costoPromedio ?? 0),
            String(comp?.tipoDoc ?? ''),
            criterioIgv,
            (d.producto as any).tipoAfectacionIGV,
          ) * cant
        : 0;
      const cf = d.producto
        ? Number((d.producto as any).costoFijo ?? 0) * cant
        : 0;

      ingresos += ingreso;
      costoMercaderia += costo;
      costoEnvios += cf;
      comprobanteIds.add(d.comprobanteId);

      if (d.productoId && d.producto) {
        const e = porProducto.get(d.productoId) ?? {
          descripcion: d.producto.descripcion,
          unidades: 0,
          ingresos: 0,
          costoMercaderia: 0,
          costoEnvio: 0,
          ads: 0,
        };
        e.unidades += cant;
        e.ingresos += ingreso;
        e.costoMercaderia += costo;
        e.costoEnvio += cf;
        porProducto.set(d.productoId, e);
      }
    }

    for (const [prodId, gasto] of gastoAdsPorProducto) {
      const e = porProducto.get(prodId);
      if (e) e.ads = gasto;
    }

    const gananciaReal =
      ingresos -
      costoMercaderia -
      costoEnvios -
      gastoAdsTotal -
      totalComisiones;
    const margen =
      ingresos > 0 ? Math.round((gananciaReal / ingresos) * 100) : 0;

    const productos = Array.from(porProducto.entries())
      .map(([id, p]) => {
        const ganancia = p.ingresos - p.costoMercaderia - p.costoEnvio - p.ads;
        const margenProd =
          p.ingresos > 0 ? Math.round((ganancia / p.ingresos) * 100) : 0;
        return {
          id,
          descripcion: p.descripcion,
          unidades: Math.round(p.unidades),
          ingresos: Math.round(p.ingresos * 100) / 100,
          costoMercaderia: Math.round(p.costoMercaderia * 100) / 100,
          costoEnvio: Math.round(p.costoEnvio * 100) / 100,
          ads: Math.round(p.ads * 100) / 100,
          ganancia: Math.round(ganancia * 100) / 100,
          margen: margenProd,
          estado:
            margenProd >= 20
              ? 'bien'
              : margenProd >= 0
                ? 'alerta'
                : ('perdida' as const),
        };
      })
      .sort((a, b) => b.ingresos - a.ingresos);

    return {
      fechaInicio: fechaInicioStr,
      fechaFin: fechaFinStr,
      resumen: {
        ingresos: Math.round(ingresos * 100) / 100,
        costoMercaderia: Math.round(costoMercaderia * 100) / 100,
        costoEnvios: Math.round(costoEnvios * 100) / 100,
        gastoPublicidad: Math.round(gastoAdsTotal * 100) / 100,
        comisiones: Math.round(totalComisiones * 100) / 100,
        gananciaReal: Math.round(gananciaReal * 100) / 100,
        margen,
        totalVentas: comprobanteIds.size,
        ticketPromedio:
          comprobanteIds.size > 0
            ? Math.round((ingresos / comprobanteIds.size) * 100) / 100
            : 0,
        productosDistintos: porProducto.size,
      },
      productos,
    };
  }

  // ─── Ingresos Manuales ────────────────────────────────────────────────────

  async listarIngresos(
    empresaId: number,
    fechaInicio?: string,
    fechaFin?: string,
    tipo?: string,
  ) {
    const rango = this.parseRange(fechaInicio, fechaFin);
    const items = await this.prisma.ingresoManual.findMany({
      where: {
        empresaId,
        fecha: rango,
        ...(tipo && tipo !== 'TODOS' ? { tipo } : {}),
      },
      orderBy: { fecha: 'desc' },
    });
    const total = items.reduce((s, i) => s + Number(i.monto), 0);
    return { items, total };
  }

  async crearIngreso(
    empresaId: number,
    body: {
      concepto: string;
      tipo: string;
      monto: number;
      fecha: string;
      descripcion?: string;
    },
  ) {
    return this.prisma.ingresoManual.create({
      data: {
        empresaId,
        concepto: body.concepto,
        tipo: body.tipo,
        monto: body.monto,
        fecha: new Date(`${body.fecha}T12:00:00.000-05:00`),
        descripcion: body.descripcion,
      },
    });
  }

  async actualizarIngreso(
    empresaId: number,
    id: number,
    body: Partial<{
      concepto: string;
      tipo: string;
      monto: number;
      fecha: string;
      descripcion: string;
    }>,
  ) {
    return this.prisma.ingresoManual.updateMany({
      where: { id, empresaId },
      data: {
        ...(body.concepto !== undefined ? { concepto: body.concepto } : {}),
        ...(body.tipo !== undefined ? { tipo: body.tipo } : {}),
        ...(body.monto !== undefined ? { monto: body.monto } : {}),
        ...(body.fecha !== undefined
          ? { fecha: new Date(`${body.fecha}T12:00:00.000-05:00`) }
          : {}),
        ...(body.descripcion !== undefined
          ? { descripcion: body.descripcion }
          : {}),
      },
    });
  }

  async eliminarIngreso(empresaId: number, id: number) {
    return this.prisma.ingresoManual.deleteMany({ where: { id, empresaId } });
  }

  // ─── Egresos (GastoOperativo por rango de fecha) ─────────────────────────

  async listarEgresos(
    empresaId: number,
    fechaInicio?: string,
    fechaFin?: string,
    categoria?: string,
  ) {
    const rango = this.parseRange(fechaInicio, fechaFin);
    const items = await this.prisma.gastoOperativo.findMany({
      where: {
        empresaId,
        OR: [
          { fecha: rango },
          {
            recurrenteDiario: true,
            fechaInicio: { lte: rango.lte },
            OR: [{ fechaFin: null }, { fechaFin: { gte: rango.gte } }],
          },
        ],
        ...(categoria && categoria !== 'TODOS'
          ? { categoria: categoria as any }
          : {}),
      },
      orderBy: { fecha: 'desc' },
    });
    const total = items.reduce((s, i) => s + Number(i.monto), 0);

    // Gastos de caja chica: se listan en su propio bloque y en SOLO LECTURA
    // (se editan en Caja, donde se registraron). Van aparte de `items` para que
    // la UI muestre cada origen por separado y nadie los recargue a mano.
    const movsCaja = await this.prisma.movimientoCaja.findMany({
      where: egresosCajaWhere(empresaId, rango.gte, rango.lte),
      select: EGRESO_CAJA_SELECT,
      orderBy: { fecha: 'desc' },
    });
    const itemsCaja = movsCaja
      .map(normalizarEgresoCaja)
      .filter(
        (i) => !categoria || categoria === 'TODOS' || i.categoria === categoria,
      );
    const totalCaja = itemsCaja.reduce((s, i) => s + i.montoPeriodo, 0);

    // `items` y `total` se mantienen con el significado de siempre (solo los
    // operativos) para no romper consumidores; el total real del periodo es
    // `totalGeneral`.
    return {
      items,
      total,
      itemsCaja,
      totalCaja,
      totalGeneral: total + totalCaja,
    };
  }

  async crearEgreso(
    empresaId: number,
    body: {
      categoria: string;
      etiqueta?: string;
      monto: number;
      fecha: string;
      descripcion?: string;
      // Pago en moneda extranjera / por cuenta bancaria (opcional).
      moneda?: string;
      tipoCambio?: number;
      cuentaBancariaId?: number;
      medioPago?: string;
    },
  ) {
    await exigirDeLaEmpresa(
      this.prisma,
      'cuentaBancaria',
      [body.cuentaBancariaId],
      empresaId,
      'La cuenta bancaria no pertenece a la empresa',
    );
    const fechaDate = new Date(`${body.fecha}T12:00:00.000-05:00`);
    const monedaNorm = (body.moneda || 'PEN').toUpperCase() === 'USD' ? 'USD' : 'PEN';
    return this.prisma.gastoOperativo.create({
      data: {
        empresaId,
        mes: fechaDate.getMonth() + 1,
        anio: fechaDate.getFullYear(),
        fecha: fechaDate,
        categoria: body.categoria as any,
        etiqueta: body.etiqueta,
        monto: body.monto,
        descripcion: body.descripcion,
        moneda: monedaNorm,
        // TC solo aplica a USD; en PEN se ignora.
        tipoCambio: monedaNorm === 'USD' && body.tipoCambio ? body.tipoCambio : null,
        cuentaBancariaId: body.cuentaBancariaId || null,
        medioPago: body.medioPago ? body.medioPago.toUpperCase() : null,
      },
    });
  }

  async actualizarEgreso(
    empresaId: number,
    id: number,
    body: Partial<{
      categoria: string;
      etiqueta: string;
      monto: number;
      fecha: string;
      descripcion: string;
      moneda: string;
      tipoCambio: number;
      cuentaBancariaId: number;
      medioPago: string;
    }>,
  ) {
    await exigirDeLaEmpresa(
      this.prisma,
      'cuentaBancaria',
      [body.cuentaBancariaId],
      empresaId,
      'La cuenta bancaria no pertenece a la empresa',
    );
    const extraDate = body.fecha
      ? {
          mes: new Date(`${body.fecha}T12:00:00.000-05:00`).getMonth() + 1,
          anio: new Date(`${body.fecha}T12:00:00.000-05:00`).getFullYear(),
          fecha: new Date(`${body.fecha}T12:00:00.000-05:00`),
        }
      : {};
    // Si se cambia la moneda a PEN, se limpia el TC (no aplica en soles).
    const monedaNorm =
      body.moneda !== undefined
        ? body.moneda.toUpperCase() === 'USD'
          ? 'USD'
          : 'PEN'
        : undefined;
    return this.prisma.gastoOperativo.updateMany({
      where: { id, empresaId },
      data: {
        ...extraDate,
        ...(body.categoria !== undefined
          ? { categoria: body.categoria as any }
          : {}),
        ...(body.etiqueta !== undefined ? { etiqueta: body.etiqueta } : {}),
        ...(body.monto !== undefined ? { monto: body.monto } : {}),
        ...(body.descripcion !== undefined
          ? { descripcion: body.descripcion }
          : {}),
        ...(monedaNorm !== undefined
          ? {
              moneda: monedaNorm,
              tipoCambio:
                monedaNorm === 'USD' && body.tipoCambio ? body.tipoCambio : null,
            }
          : body.tipoCambio !== undefined
            ? { tipoCambio: body.tipoCambio }
            : {}),
        ...(body.cuentaBancariaId !== undefined
          ? { cuentaBancariaId: body.cuentaBancariaId || null }
          : {}),
        ...(body.medioPago !== undefined
          ? { medioPago: body.medioPago ? body.medioPago.toUpperCase() : null }
          : {}),
      },
    });
  }

  async eliminarEgreso(empresaId: number, id: number) {
    return this.prisma.gastoOperativo.deleteMany({ where: { id, empresaId } });
  }
}
