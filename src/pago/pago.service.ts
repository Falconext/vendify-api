import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from '../s3/s3.service';
import { CrearPagoDto } from './dto/crear-pago.dto';
import { resolverCuentaVinculada } from '../common/utils/cuenta-vinculada.util';
import { exigirDeLaEmpresa } from '../common/utils/pertenece-a-empresa';
import { resolverFechaPago } from '../compras/fecha-pago';
import { exigirOperacionLibre } from './nro-operacion-unico';
import { FORMAL_VIVO, formalSigueVivo } from '../comprobante/convertidos';


// Saldo en céntimos exactos. Restar 300 + 300 + 12.30 de 612.30 en coma
// flotante deja 8.9e-15: la nota quedaba "Parcial" pagada entera (IRBA NV01-33).
export const centimos = (n: number) => Math.round(n * 100) / 100;

@Injectable()
export class PagoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3: S3Service,
  ) {}

  // Sube la imagen del comprobante de pago a S3 y la guarda en pago.comprobanteUrl.
  async subirComprobante(
    pagoId: number,
    file: Express.Multer.File,
    empresaId?: number,
  ) {
    if (!file?.buffer) {
      throw new BadRequestException('No se recibió ninguna imagen');
    }
    const ct = file.mimetype || 'image/jpeg';
    if (!/^image\//i.test(ct)) {
      throw new BadRequestException('El comprobante debe ser una imagen');
    }

    const pago = await this.prisma.pago.findUnique({ where: { id: pagoId } });
    if (!pago) {
      throw new NotFoundException('Pago no encontrado');
    }
    if (empresaId && pago.empresaId && pago.empresaId !== empresaId) {
      throw new BadRequestException('El pago no pertenece a tu empresa');
    }

    const key = `pagos/empresa-${empresaId ?? pago.empresaId ?? 0}/pago-${pagoId}/comprobante-${Date.now()}.webp`;
    const url = await this.s3.uploadImage(file.buffer, key, ct);

    const actualizado = await this.prisma.pago.update({
      where: { id: pagoId },
      data: { comprobanteUrl: url },
    });

    return { comprobanteUrl: actualizado.comprobanteUrl };
  }

  async registrarPago(
    comprobanteId: number,
    dto: CrearPagoDto,
    usuarioId?: number,
    empresaId?: number,
  ) {
    const comprobante = await this.prisma.comprobante.findUnique({
      where: { id: comprobanteId },
    });

    if (!comprobante) {
      throw new NotFoundException('Comprobante no encontrado');
    }

    // Validar que el comprobante pertenezca a la empresa del usuario
    if (empresaId && comprobante.empresaId !== empresaId) {
      throw new BadRequestException('El comprobante no pertenece a tu empresa');
    }

    if (comprobante.estadoEnvioSunat === 'ANULADO') {
      throw new BadRequestException(
        'No se puede registrar pago en comprobante anulado',
      );
    }

    let saldoActual = centimos(Number(comprobante.saldo ?? 0));
    const epActual = String(comprobante.estadoPago ?? '');

    // Auto-fix: si saldo es 0 pero el doc no está COMPLETADO, recalcularlo desde
    // los pagos registrados + el adelanto guardado (cubre NP/OT creados antes de
    // que el backend inicializara saldo correctamente)
    if (
      saldoActual === 0 &&
      Number(comprobante.mtoImpVenta) > 0 &&
      epActual !== 'COMPLETADO'
    ) {
      const montoDescontado = Number(comprobante.montoDetraccion || 0);
      const pagosExistentes = await this.prisma.pago.findMany({
        where: { comprobanteId },
        select: { monto: true },
      });
      const totalPagadoRegistrado = pagosExistentes.reduce(
        (s: number, p: any) => s + Number(p.monto),
        0,
      );
      const adelantoGuardado = Number((comprobante as any).adelanto ?? 0);
      // Al céntimo: restar decimales dejaba 499.9999999999 y cobrar los
      // S/ 500 que se ven en pantalla "excedía el saldo" (IRBA, NV01-64).
      saldoActual = centimos(
        Math.max(
          0,
          Number(comprobante.mtoImpVenta) -
            montoDescontado -
            totalPagadoRegistrado -
            adelantoGuardado,
        ),
      );

      if (saldoActual > 0) {
        await this.prisma.comprobante.update({
          where: { id: comprobanteId },
          data: { saldo: saldoActual },
        });
      }
    }

    if (dto.monto <= 0) {
      throw new BadRequestException('El monto debe ser mayor a 0');
    }
    if (centimos(dto.monto) > saldoActual) {
      throw new BadRequestException(
        `El monto no puede exceder el saldo pendiente (${saldoActual.toFixed(2)})`,
      );
    }

    // Cobros anotados días después (WAWABB, 04-12): el pago lleva el día en que
    // se cobró, y así cae en la caja y los reportes de ese día, no en los de hoy.
    const fechaPago = resolverFechaPago(dto.fecha, comprobante.fechaEmision, new Date(), 'del comprobante');

    await exigirDeLaEmpresa(
      this.prisma,
      'cuentaBancaria',
      [dto.cuentaBancariaId],
      comprobante.empresaId,
      'La cuenta bancaria no pertenece a la empresa',
    );
    await exigirOperacionLibre(this.prisma, {
      empresaId: comprobante.empresaId,
      referencias: [dto.referencia],
      comprobanteIds: [comprobanteId],
    });
    const medioPagoNormalizado = (dto.medioPago ?? 'EFECTIVO').toUpperCase();
    const pago = await this.prisma.pago.create({
      data: {
        comprobanteId,
        usuarioId,
        empresaId,
        monto: dto.monto,
        fecha: fechaPago.fecha,
        medioPago: medioPagoNormalizado,
        observacion: dto.observacion,
        referencia: dto.referencia,
        cuentaBancariaId:
          dto.cuentaBancariaId ??
          // Yape/Plin abonan directo a la cuenta vinculada de la empresa.
          (await resolverCuentaVinculada(
            this.prisma,
            comprobante.empresaId,
            medioPagoNormalizado,
          )),
        dirigidoA: dto.dirigidoA ? dto.dirigidoA.toUpperCase() : null,
        // El vendedor de campo (quién envió el comprobante) se registra SIEMPRE,
        // independiente de a qué cuenta se dirigió el dinero (dirigidoA).
        vendedorId: dto.vendedorId ?? null,
        vendedorNombre: dto.vendedorNombre ?? null,
      },
    });

    const nuevoSaldo = centimos(saldoActual - dto.monto);
    let nuevoEstado = 'PAGO_PARCIAL';
    if (nuevoSaldo <= 0) {
      nuevoEstado = 'COMPLETADO';
    } else if (nuevoSaldo === saldoActual) {
      nuevoEstado = 'PENDIENTE_PAGO';
    }

    const comprobanteActualizado = await this.prisma.comprobante.update({
      where: { id: comprobanteId },
      data: {
        saldo: Math.max(0, nuevoSaldo),
        estadoPago: nuevoEstado as any,
        // Cobranza en campo: si en el cobro se indicó el vendedor de campo que
        // envió el comprobante, se atribuye la venta a ese vendedor (se muestra
        // en panel/notas/comprobante en vez del usuario que la registró).
        ...(dto.vendedorId
          ? {
              vendedorCampoId: dto.vendedorId,
              vendedorCampoNombre: dto.vendedorNombre ?? null,
            }
          : {}),
      },
    });

    await this.sincronizarPedidoTienda(comprobanteActualizado);

    return { pago, comprobanteActualizado };
  }

  /**
   * El pedido de la tienda que se convirtió en esta nota muestra lo mismo que
   * ella: si la nota se terminó de cobrar, el pedido queda pagado; si no, lo
   * cobrado hasta ahora. Antes el cobro quedaba solo en la nota y el pedido
   * seguía "Pendiente" en Tienda → Pedidos.
   */
  /**
   * Nota ya convertida a boleta/factura: la deuda vive en el formal y cobrarla
   * a mano la cobraba dos veces (IRBA, NV01-13 → F0A1-3, 11-11). Solo para el
   * "Registrar pago" del usuario: el cobro de despacho sigue su propio camino.
   */
  async asegurarNoConvertida(comprobanteId: number) {
    const formal = await this.formalVigenteDeNota(comprobanteId);
    if (formal) {
      throw new BadRequestException(
        `Esta nota ya se convirtió a ${formal.serie}-${String(formal.correlativo).padStart(8, '0')}. Registra el pago en ese comprobante.`,
      );
    }
  }

  /**
   * El formal vigente (ni anulado ni rechazado por SUNAT) en que terminó una
   * nota (ver convertidos.ts), o null.
   */
  private async formalVigenteDeNota(
    notaId: number,
  ): Promise<{ serie: string; correlativo: number } | null> {
    const directo = await this.prisma.comprobante.findFirst({
      where: { comprobanteOrigenId: notaId, ...FORMAL_VIVO },
      select: { serie: true, correlativo: true },
    });
    if (directo) return directo;
    const extra = await this.prisma.comprobanteOrigenExtra.findUnique({
      where: { origenId: notaId },
      select: { formal: { select: { serie: true, correlativo: true, estadoEnvioSunat: true } } },
    });
    return extra?.formal && formalSigueVivo(extra.formal.estadoEnvioSunat)
      ? { serie: extra.formal.serie, correlativo: extra.formal.correlativo }
      : null;
  }

  private async sincronizarPedidoTienda(c: { id: number; mtoImpVenta: unknown; saldo: unknown }) {
    const pedidos = await this.prisma.pedidoTienda.findMany({
      where: { comprobanteId: c.id },
      select: { id: true, total: true, montoPagado: true },
    });
    for (const p of pedidos) {
      const total = Number(p.total);
      const saldoNota = Number(c.saldo ?? 0);
      const cobrado = saldoNota <= 0.009 ? total : Math.min(total, Number(c.mtoImpVenta ?? 0) - saldoNota);
      const montoPagado = Math.max(Number(p.montoPagado), Math.round(cobrado * 100) / 100);
      await this.prisma.pedidoTienda.update({
        where: { id: p.id },
        data: { montoPagado, saldoPendiente: Math.max(0, Math.round((total - montoPagado) * 100) / 100) },
      });
    }
  }

  async obtenerPagos(comprobanteId: number, empresaId?: number) {
    const comprobante = await this.prisma.comprobante.findUnique({
      where: { id: comprobanteId },
      include: {
        pagos: {
          orderBy: { fecha: 'desc' },
          include: { usuario: { select: { nombre: true } } },
        },
        origenesExtra: { select: { origenId: true } },
      },
    });

    if (!comprobante) {
      throw new NotFoundException('Comprobante no encontrado');
    }

    if (empresaId !== undefined && comprobante.empresaId !== empresaId) {
      throw new NotFoundException('Comprobante no encontrado');
    }

    const pagosOrigen = await this.pagosDeOrigen(comprobante);
    return {
      comprobanteId,
      pagos: comprobante.pagos,
      totalPagado: comprobante.pagos.reduce((sum, p) => sum + p.monto, 0),
      saldoPendiente: comprobante.saldo,
      estadoPago: comprobante.estadoPago,
      // Adelantos cobrados en la nota de pedido de la que salió (PF fase 5):
      // se quedan en ella, así que la nota de venta los muestra aparte.
      pagosOrigen,
      adelantosOrigen:
        Math.round(pagosOrigen.reduce((s, p) => s + Number(p.monto || 0), 0) * 100) / 100,
    };
  }

  /** Pagos de la nota (o notas) de origen: `comprobanteOrigenId` y las consolidadas. */
  private async pagosDeOrigen(comprobante: {
    empresaId: number;
    comprobanteOrigenId: number | null;
    origenesExtra?: { origenId: number }[];
  }) {
    const ids = [
      comprobante.comprobanteOrigenId,
      ...(comprobante.origenesExtra ?? []).map((o) => o.origenId),
    ].filter((id): id is number => Number(id) > 0);
    if (!ids.length) return [];
    const pagos = await this.prisma.pago.findMany({
      where: { comprobanteId: { in: ids }, comprobante: { empresaId: comprobante.empresaId } },
      orderBy: { fecha: 'asc' },
      select: {
        id: true,
        fecha: true,
        monto: true,
        medioPago: true,
        referencia: true,
        comprobanteUrl: true,
        comprobante: { select: { serie: true, correlativo: true } },
      },
    });
    return pagos.map(({ comprobante: c, ...p }) => ({
      ...p,
      documento: c ? `${c.serie}-${c.correlativo}` : null,
    }));
  }

  async listarTodos(filtros?: {
    empresaId?: number;
    usuarioId?: number;
    clienteId?: number;
    estadoPago?: string;
    fechaInicio?: string;
    fechaFin?: string;
    medioPago?: string;
    search?: string;
  }) {
    const where: any = {};
    if (filtros?.empresaId) where.empresaId = filtros.empresaId;
    if (filtros?.usuarioId) where.usuarioId = filtros.usuarioId;
    if (filtros?.medioPago) where.medioPago = filtros.medioPago.toUpperCase();
    if (filtros?.fechaInicio || filtros?.fechaFin) {
      where.fecha = {};
      if (filtros.fechaInicio)
        where.fecha.gte = new Date(`${filtros.fechaInicio}T00:00:00.000-05:00`);
      if (filtros.fechaFin)
        where.fecha.lte = new Date(`${filtros.fechaFin}T23:59:59.999-05:00`);
    }
    if (filtros?.clienteId) {
      where.comprobante = { clienteId: filtros.clienteId };
    }
    if (filtros?.estadoPago) {
      where.comprobante = {
        ...where.comprobante,
        estadoPago: filtros.estadoPago,
      };
    }

    // Búsqueda por serie, correlativo o referencia
    if (filtros?.search) {
      const searchTerm = filtros.search.trim();
      where.OR = [
        { referencia: { contains: searchTerm, mode: 'insensitive' } },
        { observacion: { contains: searchTerm, mode: 'insensitive' } },
        {
          comprobante: {
            OR: [
              { serie: { contains: searchTerm, mode: 'insensitive' } },
              {
                cliente: {
                  nombre: { contains: searchTerm, mode: 'insensitive' },
                },
              },
            ],
          },
        },
      ];
      // Si parece ser un número, buscar también por correlativo
      const numSearch = parseInt(searchTerm.replace(/\D/g, ''), 10);
      if (!isNaN(numSearch)) {
        where.OR.push({
          comprobante: { correlativo: numSearch },
        });
      }
    }

    const pagos = await this.prisma.pago.findMany({
      where,
      orderBy: { fecha: 'desc' },
      include: {
        usuario: { select: { id: true, nombre: true, email: true } },
        comprobante: {
          select: {
            id: true,
            serie: true,
            correlativo: true,
            tipoDoc: true,
            fechaEmision: true,
            mtoImpVenta: true,
            estadoPago: true,
            saldo: true,
            cliente: {
              select: { id: true, nombre: true, nroDoc: true },
            },
          },
        },
      },
    });
    return pagos;
  }

  async reportePorPeriodo(
    empresaId: number,
    fechaInicio: string,
    fechaFin: string,
  ) {
    const inicio = new Date(`${fechaInicio}T00:00:00.000-05:00`);
    const fin = new Date(`${fechaFin}T23:59:59.999-05:00`);

    const pagos = await this.prisma.pago.findMany({
      where: {
        empresaId,
        fecha: { gte: inicio, lte: fin },
      },
      include: {
        usuario: { select: { id: true, nombre: true } },
        comprobante: {
          select: {
            id: true,
            serie: true,
            correlativo: true,
            tipoDoc: true,
            mtoImpVenta: true,
            cliente: { select: { nombre: true } },
          },
        },
      },
      orderBy: { fecha: 'desc' },
    });

    const totalPagado = pagos.reduce((sum, p) => sum + p.monto, 0);
    const porMedioPago = pagos.reduce(
      (acc, p) => {
        acc[p.medioPago] = (acc[p.medioPago] || 0) + p.monto;
        return acc;
      },
      {} as Record<string, number>,
    );

    return {
      periodo: { inicio, fin },
      totalPagado,
      cantidadPagos: pagos.length,
      porMedioPago,
      pagos,
    };
  }

  /**
   * Edita datos internos de un pago ya registrado (N° de operación/referencia,
   * método de pago, observación). NO forma parte del XML/UBL declarado a SUNAT,
   * por lo que es seguro para comprobantes ya emitidos y no requiere reenvío.
   */
  async editarDatosPago(
    pagoId: number,
    empresaId: number,
    body: { referencia?: string | null; medioPago?: string; observacion?: string | null },
  ) {
    const pago = await this.prisma.pago.findUnique({ where: { id: pagoId } });
    if (!pago) throw new NotFoundException('Pago no encontrado');
    if (pago.empresaId !== empresaId) {
      throw new BadRequestException('El pago no pertenece a tu empresa');
    }
    if (body.referencia && body.referencia !== pago.referencia) {
      await exigirOperacionLibre(this.prisma, {
        empresaId,
        referencias: [body.referencia],
        comprobanteIds: [pago.comprobanteId],
      });
    }

    return this.prisma.pago.update({
      where: { id: pagoId },
      data: {
        ...(body.referencia !== undefined ? { referencia: body.referencia || null } : {}),
        ...(body.medioPago ? { medioPago: body.medioPago.toUpperCase() } : {}),
        ...(body.observacion !== undefined ? { observacion: body.observacion || null } : {}),
      },
      select: { id: true, referencia: true, medioPago: true, observacion: true },
    });
  }

  async reversarPago(pagoId: number, empresaId?: number) {
    const pago = await this.prisma.pago.findUnique({
      where: { id: pagoId },
      include: { comprobante: true },
    });

    if (!pago) throw new NotFoundException('Pago no encontrado');

    if (empresaId && pago.empresaId !== empresaId) {
      throw new BadRequestException('El pago no pertenece a tu empresa');
    }

    const comprobante = pago.comprobante;

    // Eliminar pago primero
    await this.prisma.pago.delete({ where: { id: pagoId } });

    // Restaurar saldo
    const nuevoSaldo = centimos((comprobante.saldo ?? 0) + pago.monto);

    // Determinar nuevo estado según pagos restantes
    const pagosRestantes = await this.prisma.pago.count({
      where: { comprobanteId: comprobante.id },
    });
    let nuevoEstado: string;
    if (pagosRestantes === 0) {
      nuevoEstado = 'PENDIENTE_PAGO';
    } else {
      nuevoEstado = 'PAGO_PARCIAL';
    }

    // Actualizar comprobante
    return this.prisma.comprobante.update({
      where: { id: comprobante.id },
      data: { saldo: nuevoSaldo, estadoPago: nuevoEstado as any },
    });
  }

  /**
   * Recalcula el saldo de un comprobante y elimina pagos excedentes
   * Útil para corregir comprobantes con datos inconsistentes
   */
  async recalcularSaldoComprobante(comprobanteId: number, empresaId?: number) {
    const comprobante = await this.prisma.comprobante.findUnique({
      where: { id: comprobanteId },
      include: { pagos: { orderBy: { fecha: 'asc' } } },
    });

    if (!comprobante) {
      throw new NotFoundException('Comprobante no encontrado');
    }

    if (empresaId && comprobante.empresaId !== empresaId) {
      throw new BadRequestException('El comprobante no pertenece a tu empresa');
    }

    // Calcular el saldo neto correcto (total - retención/detracción)
    const totalComprobante = Number(comprobante.mtoImpVenta || 0);
    const montoDescontado = Number(comprobante.montoDetraccion || 0);
    const saldoNetoOriginal = Math.max(0, totalComprobante - montoDescontado);

    // Procesar pagos válidos y eliminar los excedentes
    let saldoRestante = saldoNetoOriginal;
    const pagosValidos: number[] = [];
    const pagosAEliminar: number[] = [];

    for (const pago of comprobante.pagos) {
      if (saldoRestante >= pago.monto) {
        // Este pago es válido
        saldoRestante = centimos(saldoRestante - pago.monto);
        pagosValidos.push(pago.id);
      } else if (saldoRestante > 0 && saldoRestante < pago.monto) {
        // Este pago excede el saldo, marcarlo para eliminar
        pagosAEliminar.push(pago.id);
      } else {
        // Saldo ya es 0, este pago no debió existir
        pagosAEliminar.push(pago.id);
      }
    }

    // Eliminar pagos excedentes
    if (pagosAEliminar.length > 0) {
      await this.prisma.pago.deleteMany({
        where: { id: { in: pagosAEliminar } },
      });
    }

    // Calcular nuevo saldo
    const totalPagadoValido = saldoNetoOriginal - saldoRestante;
    const nuevoSaldo = Math.max(0, centimos(saldoRestante));

    // Determinar nuevo estado
    let nuevoEstado = 'PENDIENTE_PAGO';
    if (nuevoSaldo === 0) {
      nuevoEstado = 'COMPLETADO';
    } else if (totalPagadoValido > 0) {
      nuevoEstado = 'PAGO_PARCIAL';
    }

    // Actualizar comprobante
    const comprobanteActualizado = await this.prisma.comprobante.update({
      where: { id: comprobanteId },
      data: {
        saldo: nuevoSaldo,
        estadoPago: nuevoEstado as any,
      },
    });

    return {
      comprobanteId,
      saldoNetoOriginal,
      totalPagadoValido,
      nuevoSaldo,
      nuevoEstado,
      pagosValidosCount: pagosValidos.length,
      pagosEliminadosCount: pagosAEliminar.length,
      pagosEliminadosIds: pagosAEliminar,
    };
  }

  /**
   * Recalcula saldos para TODOS los comprobantes al crédito de una empresa
   */
  async recalcularTodosSaldos(empresaId: number) {
    // Obtener todos los comprobantes al crédito
    const comprobantes = await this.prisma.comprobante.findMany({
      where: {
        empresaId,
        formaPagoTipo: { in: ['CREDITO', 'Credito', 'credito'] },
      },
      select: { id: true },
    });

    const resultados: any[] = [];
    for (const comp of comprobantes) {
      try {
        const resultado = await this.recalcularSaldoComprobante(
          comp.id,
          empresaId,
        );
        if (
          resultado.pagosEliminadosCount > 0 ||
          resultado.nuevoEstado !== 'COMPLETADO'
        ) {
          resultados.push(resultado);
        }
      } catch (error) {
        resultados.push({ comprobanteId: comp.id, error: error.message });
      }
    }

    return {
      totalProcesados: comprobantes.length,
      comprobantesCorregidos: resultados,
    };
  }
}
