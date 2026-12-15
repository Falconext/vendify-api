import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { guardarSecreto } from '../common/utils/secreto.util';
import {
  exigirImagenDeLaEmpresa,
  keyDeUrlS3,
} from '../common/utils/imagen-de-la-empresa';
import { contrasenaInicial } from '../common/utils/contrasena-inicial';
import {
  Reseller,
  ResellerRecarga,
  ResellerMovimiento,
  EstadoType,
  Prisma,
} from '@prisma/client'; // Import EstadoType
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { NotificacionesService } from 'src/notificaciones/notificaciones.service';
import { SedeService } from 'src/sede/sede.service';
import { S3Service } from 'src/s3/s3.service';
import * as bcrypt from 'bcrypt';
import { resolveBillingProvider } from 'src/common/utils/billing-provider';
import { getDiasRestantesLima } from 'src/common/utils/fecha-lima';
import { QpseClient } from 'src/common/utils/qpse.client';
import { EmpresaService } from 'src/empresa/empresa.service';
import axios from 'axios';

// Sistema/producto que corre la empresa. 'facturacion' vive en este mismo POS;
// 'restaurante' y 'hotel' se aprovisionan (sync M2M) en sus backends dedicados.
function normalizeProducto(
  value?: string | null,
): 'facturacion' | 'hotel' | 'restaurante' {
  const v = String(value ?? '')
    .trim()
    .toLowerCase();
  if (v === 'hotel') return 'hotel';
  if (v === 'restaurante') return 'restaurante';
  return 'facturacion';
}

// Vendify volume-based reseller pricing (cost the platform charges the reseller per active client/month).
// Tiers: [1-5 clients, 6-15 clients, 16-30 clients, 31+ clients]
// Precio mayorista MENSUAL por tramos de volumen (1-5, 6-15, 16-30, 31+).
const VENDIFY_VOLUME_PRICING: Record<string, [number, number, number, number]> =
  {
    Emprendedor: [15, 14, 13, 12],
    Negocio: [30, 29, 28, 27],
    Corporativo: [45, 44, 43, 42],
  };

// Precio mayorista ANUAL (plano, 10× base = 2 meses gratis). Sin tramos.
const VENDIFY_ANNUAL_PRICING: Record<string, number> = {
  Emprendedor: 150,
  Negocio: 300,
  Corporativo: 450,
};

// Los planes anuales se llaman "EMPRENDEDOR ANUAL", "NEGOCIO ANUAL", etc.; la
// tabla usa el nombre base, así que se quita el sufijo "anual" antes de buscar.
// Sin esto nunca coincidía y se caía al fallback (mensual con descuento × 10),
// cobrando p.ej. S/1200 en vez de S/150.
function getAnnualPrice(planNombre: string): number | null {
  const normalized = normalizePlanName(planNombre)
    .replace(/[\s_-]*anual\s*$/i, '')
    .trim();
  const key = Object.keys(VENDIFY_ANNUAL_PRICING).find(
    (item) => normalizePlanName(item) === normalized,
  );
  return key ? VENDIFY_ANNUAL_PRICING[key] : null;
}

// Planes anuales ("EMPRENDEDOR ANUAL", etc.): se pagan una vez al año, así que en
// la proyección mensual se prorratean (÷12) en vez de contarse cada mes.
function esPlanAnual(planNombre: string): boolean {
  return /\banual\b/i.test(String(planNombre || ''));
}

function normalizePlanName(planNombre: string): string {
  return String(planNombre || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

// Cuota MENSUAL de marca blanca que la plataforma le cobra al reseller (aparte
// del costo por cliente). Escala por cantidad de clientes activos en producción,
// los mismos que definen el tramo de volumen del plan.
// 1-19 => S/50 · 20-49 => S/70 · 50-99 => S/100 · 100+ => WHITE_LABEL_FEE_TOPE.
const WHITE_LABEL_FEE_TIERS: { menosDe: number; monto: number }[] = [
  { menosDe: 20, monto: 50 },
  { menosDe: 50, monto: 70 },
  { menosDe: 100, monto: 100 },
];
// Tramo abierto (100 clientes o más). Sin definición de negocio todavía: se
// mantiene el último tramo. Cambiar aquí si el tope debe subir.
const WHITE_LABEL_FEE_TOPE = 100;

function getWhiteLabelFee(clientesActivos: number): number {
  const tier = WHITE_LABEL_FEE_TIERS.find((t) => clientesActivos < t.menosDe);
  return tier ? tier.monto : WHITE_LABEL_FEE_TOPE;
}

// Período de la cuota en formato YYYY-MM (día de Lima). Es la clave de
// idempotencia: un solo cobro APLICADO de marca blanca por reseller y mes.
function getPeriodoMarcaBlanca(fecha: Date): string {
  return fecha
    .toLocaleDateString('en-CA', { timeZone: 'America/Lima' })
    .slice(0, 7);
}

// Suma meses conservando el día (aniversario). Si el mes destino no tiene ese
// día (31 -> 30/28), setMonth desborda al mes siguiente: retrocedemos al último
// día del mes correcto.
function sumarMeses(fecha: Date, meses: number): Date {
  const d = new Date(fecha);
  const dia = d.getDate();
  d.setMonth(d.getMonth() + meses);
  if (d.getDate() !== dia) d.setDate(0);
  return d;
}

function getVolumeTierPrice(
  planNombre: string,
  clientesActivos: number,
): number | null {
  const normalized = normalizePlanName(planNombre);
  const key = Object.keys(VENDIFY_VOLUME_PRICING).find(
    (item) => normalizePlanName(item) === normalized,
  );
  const prices = key ? VENDIFY_VOLUME_PRICING[key] : undefined;
  if (!prices) return null;
  if (clientesActivos <= 5) return prices[0];
  if (clientesActivos <= 15) return prices[1];
  if (clientesActivos <= 30) return prices[2];
  return prices[3];
}

@Injectable()
export class ResellerService {
  constructor(
    private prisma: PrismaService,
    private readonly notificacionesService: NotificacionesService,
    private readonly sedeService: SedeService,
    private readonly s3: S3Service,
    private readonly qpseClient: QpseClient,
    private readonly empresaService: EmpresaService,
  ) {}

  async uploadLogo(
    resellerId: number,
    file: Express.Multer.File,
  ): Promise<string> {
    const ct = file.mimetype || 'image/jpeg';
    const ext = ct.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
    const key = `logos/reseller-${resellerId}/logo-${Date.now()}.${ext}`;
    return this.s3.uploadImage(file.buffer, key, ct);
  }

  /**
   * El logo del cliente se firma después sacando la key de la URL. Una de S3
   * tiene que ser la que subió ESTE distribuidor (`uploadLogo`), de la empresa
   * cliente, o la que ya estaba guardada. Al crear (`empresaId` 0) todavía no
   * hay empresa: solo vale la carpeta del distribuidor.
   */
  private async exigirLogoDelCliente(
    resellerId: number,
    logo: unknown,
    empresaId: number,
    guardado?: string | null,
  ): Promise<void> {
    if (keyDeUrlS3(logo)?.startsWith(`logos/reseller-${Number(resellerId)}/`))
      return;
    await exigirImagenDeLaEmpresa(
      this.prisma,
      [logo as string],
      empresaId,
      [guardado],
      'El logo no pertenece a este cliente. Súbelo de nuevo desde tu equipo.',
    );
  }

  private calculatePlanCostWithDiscount(planCost: number, discount: number) {
    return planCost * (1 - discount / 100);
  }

  private resolveClientCost(
    planNombre: string,
    planCosto: number,
    porcentajeDescuento: number,
    clientesActivos: number,
    ciclo: string = 'MENSUAL',
  ): number {
    // Ciclo ANUAL: precio plano (sin tramos de volumen).
    if (String(ciclo).toUpperCase() === 'ANUAL') {
      const annual = getAnnualPrice(planNombre);
      if (annual !== null) return annual;
      // Fallback: 10× el costo mensual estimado (2 meses gratis).
      const monthly =
        getVolumeTierPrice(planNombre, clientesActivos) ??
        this.calculatePlanCostWithDiscount(planCosto, porcentajeDescuento);
      return Math.round(monthly * 10 * 100) / 100;
    }
    const tierPrice = getVolumeTierPrice(planNombre, clientesActivos);
    if (tierPrice !== null) return tierPrice;
    return this.calculatePlanCostWithDiscount(planCosto, porcentajeDescuento);
  }

  // Cobra al saldo del reseller la activación de un cliente (paso demo -> producción,
  // o creación directa en producción). Lanza BadRequestException si el saldo no
  // alcanza. Debe llamarse dentro de una transacción. Devuelve el costo cobrado.
  private async cobrarActivacionCliente(
    tx: any,
    resellerId: number,
    empresa: { razonSocial: string; plan: { nombre: string; costo: any } },
    ciclo: string = 'MENSUAL',
  ): Promise<number> {
    const reseller = await tx.reseller.findUnique({
      where: { id: resellerId },
      select: { saldo: true, porcentajeDescuento: true },
    });
    if (!reseller) throw new NotFoundException('Distribuidor no encontrado');
    // Tier de volumen: solo cuentan clientes en PRODUCCIÓN (usaDemo:false). Las
    // cuentas demo no pagan y no deben inflar el tramo de precio.
    const clientesActuales = await tx.empresa.count({
      where: { resellerId, estado: 'ACTIVO', usaDemo: false },
    });
    const costoFinal = this.resolveClientCost(
      empresa.plan.nombre,
      Number(empresa.plan.costo),
      Number(reseller.porcentajeDescuento) || 0,
      clientesActuales + 1,
      ciclo,
    );
    // Cobro atómico: descuenta el saldo SOLO si alcanza, en una única operación
    // condicional. Evita la carrera (TOCTOU) donde dos activaciones simultáneas
    // leen el mismo saldo, ambas pasan el chequeo y el saldo termina negativo.
    const cobrado = await tx.reseller.updateMany({
      where: { id: resellerId, saldo: { gte: costoFinal } },
      data: { saldo: { decrement: costoFinal } },
    });
    if (cobrado.count !== 1) {
      throw new BadRequestException(
        `Saldo insuficiente. El plan cuesta S/${costoFinal.toFixed(2)} y tienes S/${Number(reseller.saldo).toFixed(2)}`,
      );
    }
    await tx.resellerMovimiento.create({
      data: {
        resellerId,
        tipo: 'ACTIVACION',
        monto: -costoFinal,
        descripcion: `Activación (producción): ${empresa.razonSocial} - Plan: ${empresa.plan.nombre}`,
      },
    });
    // Marca blanca: el ciclo de la cuota mensual arranca con el PRIMER cliente
    // que el reseller pone en producción. Deliberadamente NO bloquea la
    // activación si el saldo no alcanza (queda PENDIENTE y el cron reintenta).
    await this.iniciarCicloMarcaBlanca(tx, resellerId, clientesActuales + 1);
    return costoFinal;
  }

  /**
   * Arranca el ciclo de cobro de marca blanca del reseller: cobra la primera
   * cuota en el acto y fija el aniversario (mismo día de cada mes). Idempotente:
   * si el ciclo ya estaba iniciado no hace nada. Debe correr dentro de una
   * transacción.
   */
  private async iniciarCicloMarcaBlanca(
    tx: any,
    resellerId: number,
    clientesActivos: number,
  ): Promise<void> {
    const reseller = await tx.reseller.findUnique({
      where: { id: resellerId },
      select: { whiteLabelDesde: true },
    });
    if (!reseller || reseller.whiteLabelDesde) return;

    const ahora = new Date();
    await this.cobrarMarcaBlanca(
      tx,
      resellerId,
      clientesActivos,
      getPeriodoMarcaBlanca(ahora),
    );
    await tx.reseller.update({
      where: { id: resellerId },
      data: {
        whiteLabelDesde: ahora,
        whiteLabelProximoCobro: sumarMeses(ahora, 1),
      },
    });
  }

  /**
   * Cobra al saldo del reseller la cuota mensual de marca blanca del `periodo`
   * (YYYY-MM). A diferencia de la activación NO lanza si el saldo no alcanza:
   * deja el movimiento en PENDIENTE para que el cron lo reintente y el admin vea
   * la deuda. Idempotente por (reseller, periodo). Debe correr dentro de una
   * transacción.
   */
  private async cobrarMarcaBlanca(
    tx: any,
    resellerId: number,
    clientesActivos: number,
    periodo: string,
  ): Promise<{ cobrado: boolean; monto: number; yaEstaba: boolean }> {
    const monto = getWhiteLabelFee(clientesActivos);

    // Ya cobrado este mes: cortamos antes de tocar el saldo (el cron corre a
    // diario y el endpoint manual puede dispararse en cualquier momento).
    const yaCobrado = await tx.resellerMovimiento.findFirst({
      where: { resellerId, tipo: 'MARCA_BLANCA', estado: 'APLICADO', periodo },
      select: { id: true },
    });
    if (yaCobrado) return { cobrado: true, monto: 0, yaEstaba: true };

    // Intento previo que quedó debiendo: se reutiliza para no generar un
    // movimiento nuevo por cada día que el cron reintenta.
    const pendiente = await tx.resellerMovimiento.findFirst({
      where: { resellerId, tipo: 'MARCA_BLANCA', estado: 'PENDIENTE', periodo },
      select: { id: true, intento: true },
    });

    // Cobro atómico: descuenta solo si el saldo alcanza, en una única operación
    // condicional (mismo patrón que la activación, evita la carrera TOCTOU).
    const cobro = await tx.reseller.updateMany({
      where: { id: resellerId, saldo: { gte: monto } },
      data: { saldo: { decrement: monto } },
    });
    const cobrado = cobro.count === 1;

    const descripcion = `Marca blanca ${periodo} — ${clientesActivos} cliente${clientesActivos === 1 ? '' : 's'} en producción (S/${monto.toFixed(2)}/mes)`;

    if (cobrado) {
      if (pendiente) {
        await tx.resellerMovimiento.update({
          where: { id: pendiente.id },
          data: {
            estado: 'APLICADO',
            monto: -monto,
            motivo: null,
            fecha: new Date(),
            descripcion,
          },
        });
      } else {
        await tx.resellerMovimiento.create({
          data: {
            resellerId,
            tipo: 'MARCA_BLANCA',
            monto: -monto,
            estado: 'APLICADO',
            periodo,
            descripcion,
          },
        });
      }
      return { cobrado: true, monto, yaEstaba: false };
    }

    const motivo = `Saldo insuficiente para la cuota de marca blanca (S/${monto.toFixed(2)})`;
    if (pendiente) {
      await tx.resellerMovimiento.update({
        where: { id: pendiente.id },
        data: {
          intento: pendiente.intento + 1,
          monto: -monto,
          motivo,
          descripcion,
        },
      });
    } else {
      await tx.resellerMovimiento.create({
        data: {
          resellerId,
          tipo: 'MARCA_BLANCA',
          monto: -monto,
          estado: 'PENDIENTE',
          periodo,
          motivo,
          descripcion,
        },
      });
    }
    return { cobrado: false, monto, yaEstaba: false };
  }

  // Días a extender el vencimiento según el ciclo.
  private getCicloDias(ciclo: string): number {
    return String(ciclo).toUpperCase() === 'ANUAL' ? 365 : 30;
  }

  // Mismo criterio que el frontend (Clientes.tsx): el plan "X ANUAL" es la
  // fuente real de verdad — Plan.tipoFacturacion no se usa en la práctica
  // (ambas variantes de un mismo tier lo guardan como 'MENSUAL').
  private esPlanAnual(nombrePlan?: string | null): boolean {
    return /anual\s*$/i.test(String(nombrePlan || ''));
  }

  /**
   * Deriva el ciclo de facturación SIEMPRE del nombre del plan vigente, en vez
   * de confiar en el campo `cicloFacturacion` guardado (que puede quedar
   * desalineado si alguien cambia el plan de un cliente sin pasar por el
   * flujo que lo sincroniza). `nombrePlan` ausente cae al valor guardado.
   */
  private derivarCiclo(
    nombrePlan: string | undefined | null,
    cicloGuardado?: string | null,
  ): 'ANUAL' | 'MENSUAL' {
    if (nombrePlan) return this.esPlanAnual(nombrePlan) ? 'ANUAL' : 'MENSUAL';
    return String(cicloGuardado || 'MENSUAL').toUpperCase() === 'ANUAL'
      ? 'ANUAL'
      : 'MENSUAL';
  }

  /**
   * Fecha de inicio/fin del ciclo pagado que arranca AHORA. Se usa en TODO
   * flujo que pasa una empresa de demo a producción (activarProduccion,
   * updateClient, updateClientConfig, updateClientAmbiente), para que el
   * plan cuente desde la activación real y no desde que se creó la cuenta
   * demo — que pudo ser días o semanas antes.
   */
  private calcularFechasProduccion(ciclo: string): {
    fechaActivacion: Date;
    fechaExpiracion: Date;
  } {
    const fechaActivacion = new Date();
    const fechaExpiracion = new Date(fechaActivacion);
    fechaExpiracion.setDate(
      fechaExpiracion.getDate() + this.getCicloDias(ciclo),
    );
    return { fechaActivacion, fechaExpiracion };
  }

  /**
   * Aprovisiona (o re-aprovisiona) las credenciales QPSE de una empresa usando
   * el token maestro de la plataforma. Idempotente: si ya tiene credenciales,
   * no vuelve a crear. Reutilizado tanto en la activación de cliente como en la
   * acción manual "Generar credenciales QPSE" del detalle.
   */
  async provisionarQpse(
    empresaId: number,
    opts?: { forzar?: boolean },
  ): Promise<{ ok: boolean; message: string; provisionado?: boolean }> {
    const empresa = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: {
        id: true,
        ruc: true,
        usaDemo: true,
        billingProvider: true,
        usuarioPse: true,
        contrasenaPse: true,
        qpseExternalId: true,
      },
    });
    if (!empresa) return { ok: false, message: 'Empresa no encontrada' };
    if (String(empresa.billingProvider).toUpperCase() !== 'QPSE') {
      return { ok: false, message: 'El proveedor de la empresa no es QPSE' };
    }
    if (!this.qpseClient.getIntegrationToken()) {
      return {
        ok: false,
        message: 'La plataforma no tiene configurado el token maestro de QPSE',
      };
    }
    const usaDemo = Boolean(empresa.usaDemo);
    if (empresa.usuarioPse && empresa.contrasenaPse && !opts?.forzar) {
      // Ya tiene credenciales. Si falta el external_id (lo necesita el paso de
      // "pasar a producción"), intentamos rellenarlo sin fallar si no se puede.
      if (!empresa.qpseExternalId) {
        const externalId = await this.obtenerExternalIdQpse(
          empresa.ruc,
          usaDemo,
        );
        if (externalId) {
          await this.prisma.empresa.update({
            where: { id: empresaId },
            data: { qpseExternalId: externalId },
          });
        }
      }
      return {
        ok: true,
        message: 'La empresa ya tiene credenciales QPSE configuradas',
        provisionado: false,
      };
    }
    let username: string | undefined;
    let password: string | undefined;
    let externalId: string | undefined;
    try {
      const prov = await this.qpseClient.crearEmpresa({
        ruc: empresa.ruc,
        usaDemo,
      });
      username = prov.username;
      password = prov.password;
      externalId = prov.external_id;
    } catch (e) {
      // Caso típico: "La empresa ya se encuentra registrada en su cuenta". QPSE
      // no devuelve las credenciales al fallar el crear, así que las recuperamos
      // desde el listado de la cuenta maestra (GET /api/empresas).
      try {
        const existente = await this.qpseClient.buscarEmpresaPorRuc(
          empresa.ruc,
          usaDemo,
        );
        if (existente?.username && existente?.password) {
          username = existente.username;
          password = existente.password;
          externalId = existente.external_id;
        }
      } catch (lookupErr) {
        console.error(
          `[QPSE] No se pudo recuperar credenciales de ${empresa.ruc}: ${(lookupErr as Error)?.message}`,
        );
      }
      if (!username || !password) {
        const message =
          (e as Error)?.message || 'Error al aprovisionar en QPSE';
        console.error(
          `[QPSE] Auto-aprovisionamiento falló para ${empresa.ruc}: ${message}`,
        );
        return { ok: false, message };
      }
    }
    // crear no devuelve external_id; lo obtenemos del listado si aún falta.
    if (!externalId) {
      externalId = await this.obtenerExternalIdQpse(empresa.ruc, usaDemo);
    }
    await this.prisma.empresa.update({
      where: { id: empresaId },
      data: {
        usuarioPse: username,
        contrasenaPse: password,
        ...(externalId ? { qpseExternalId: externalId } : {}),
      },
    });
    console.log(
      `[QPSE] Empresa aprovisionada: ${empresa.ruc} → usuario ${username}`,
    );
    return {
      ok: true,
      message: 'Credenciales QPSE generadas correctamente',
      provisionado: true,
    };
  }

  /** Obtiene el external_id de QPSE para un RUC sin lanzar excepción. */
  private async obtenerExternalIdQpse(
    ruc: string,
    usaDemo: boolean,
  ): Promise<string | undefined> {
    try {
      const encontrada = await this.qpseClient.buscarEmpresaPorRuc(
        ruc,
        usaDemo,
      );
      return encontrada?.external_id;
    } catch (err) {
      console.error(
        `[QPSE] No se pudo obtener external_id de ${ruc}: ${(err as Error)?.message}`,
      );
      return undefined;
    }
  }

  /**
   * Migra la empresa de un cliente de demo a PRODUCCIÓN en QPSE (irreversible).
   * Requiere que ya tenga credenciales QPSE y que en QPSE tenga cargado el
   * certificado digital + OSE. Al éxito, marca la empresa como no-demo.
   */
  async pasarClienteAProduccion(
    resellerId: number,
    empresaId: number,
    planType: '01' | '02' = '01',
  ): Promise<{ ok: boolean; message: string; environment?: string }> {
    const empresa = await this.prisma.empresa.findFirst({
      where: { id: empresaId, resellerId },
      select: {
        id: true,
        ruc: true,
        razonSocial: true,
        usaDemo: true,
        billingProvider: true,
        usuarioPse: true,
        contrasenaPse: true,
        qpseExternalId: true,
        cicloFacturacion: true,
        plan: { select: { nombre: true, costo: true } },
      },
    });
    if (!empresa) {
      throw new BadRequestException(
        'El cliente no pertenece a este distribuidor.',
      );
    }
    if (String(empresa.billingProvider).toUpperCase() !== 'QPSE') {
      return { ok: false, message: 'El proveedor de la empresa no es QPSE' };
    }
    if (!this.qpseClient.getIntegrationToken()) {
      return {
        ok: false,
        message: 'La plataforma no tiene configurado el token maestro de QPSE',
      };
    }
    if (!empresa.usuarioPse || !empresa.contrasenaPse) {
      return {
        ok: false,
        message:
          'Primero genera las credenciales QPSE del cliente antes de pasarlo a producción.',
      };
    }
    if (!empresa.usaDemo) {
      return {
        ok: true,
        message: 'La empresa ya se encuentra en producción.',
        environment: 'production',
      };
    }
    if (planType !== '01' && planType !== '02') {
      return {
        ok: false,
        message:
          'El tipo de plan debe ser 01 (por comprobante) o 02 (ilimitado).',
      };
    }
    // Necesitamos el external_id. Está guardado o lo buscamos en la cuenta QPSE
    // (probando el entorno demo actual y, por si acaso, producción).
    let externalId = empresa.qpseExternalId || undefined;
    if (!externalId) {
      externalId =
        (await this.obtenerExternalIdQpse(empresa.ruc, true)) ||
        (await this.obtenerExternalIdQpse(empresa.ruc, false));
      if (externalId) {
        await this.prisma.empresa.update({
          where: { id: empresaId },
          data: { qpseExternalId: externalId },
        });
      }
    }
    if (!externalId) {
      return {
        ok: false,
        message:
          'No se pudo obtener el identificador (external_id) de la empresa en QPSE.',
      };
    }
    if (!empresa.plan) {
      return {
        ok: false,
        message:
          'El cliente no tiene un plan válido para activar la producción.',
      };
    }
    // Pre-chequeo de saldo: pasar a producción cobra la ACTIVACIÓN del cliente
    // al saldo del reseller (esto es el reseller pagándole a Vendify por activar
    // al cliente; distinto del costo por comprobante, que cubre Vendify en QPSE).
    // No migramos en QPSE si el saldo no alcanza, porque es irreversible.
    const ciclo = this.derivarCiclo(
      empresa.plan.nombre,
      empresa.cicloFacturacion,
    );
    const reseller = await this.prisma.reseller.findUnique({
      where: { id: resellerId },
      select: { saldo: true, porcentajeDescuento: true },
    });
    // Tier de volumen: solo clientes en PRODUCCIÓN (usaDemo:false). La cuenta que
    // se está activando aún es demo aquí, por eso se suma +1 aparte.
    const clientesActivos = await this.prisma.empresa.count({
      where: { resellerId, estado: 'ACTIVO', usaDemo: false },
    });
    const costoActivacion = this.resolveClientCost(
      empresa.plan.nombre,
      Number(empresa.plan.costo),
      Number(reseller?.porcentajeDescuento) || 0,
      clientesActivos + 1,
      ciclo,
    );
    if (!reseller || Number(reseller.saldo) < costoActivacion) {
      return {
        ok: false,
        message: `Saldo insuficiente para activar producción: cuesta S/${costoActivacion.toFixed(2)} y tienes S/${Number(reseller?.saldo || 0).toFixed(2)}. Recarga tu saldo e inténtalo de nuevo.`,
      };
    }

    // 1) Migración en QPSE (la afiliación/plan de QPSE es a nivel de la cuenta
    // maestra de Vendify; no hay certificado por empresa). Idempotente: si QPSE
    // responde que ya estaba en producción, continuamos para cobrar y marcar.
    let migracionMsg = '';
    let environment = 'production';
    try {
      const result = await this.qpseClient.pasarAProduccion({
        externalId,
        planType,
        usaDemo: true,
      });
      migracionMsg = result?.message || '';
      environment = result?.data?.environment || 'production';
    } catch (e) {
      const message = (e as Error)?.message || '';
      if (!/ya se encuentra en produc/i.test(message)) {
        console.error(
          `[QPSE] Pasar a producción falló para ${empresa.ruc}: ${message}`,
        );
        return {
          ok: false,
          message: message || 'Error al pasar la empresa a producción en QPSE',
        };
      }
      migracionMsg = 'La empresa ya estaba en producción en QPSE.';
    }

    // 2) Cobro de activación al reseller + marca local (usaDemo=false). El guard
    // de arriba (retorna si ya no es demo) evita cobrar dos veces.
    const { fechaActivacion, fechaExpiracion } =
      this.calcularFechasProduccion(ciclo);
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.cobrarActivacionCliente(
          tx,
          resellerId,
          { razonSocial: empresa.razonSocial, plan: empresa.plan },
          ciclo,
        );
        await tx.empresa.update({
          where: { id: empresaId },
          data: {
            usaDemo: false,
            qpseExternalId: externalId,
            fechaActivacion,
            fechaExpiracion,
            cicloFacturacion: ciclo,
          },
        });
      });
    } catch (e) {
      const message =
        (e as Error)?.message || 'Error al cobrar/activar la producción';
      console.error(
        `[QPSE] Cobro/activación falló para ${empresa.ruc}: ${message}`,
      );
      return { ok: false, message };
    }
    console.log(
      `[QPSE] Empresa pasada a producción: ${empresa.ruc} (external_id ${externalId})`,
    );
    return {
      ok: true,
      message:
        migracionMsg || 'Empresa actualizada a producción correctamente.',
      environment,
    };
  }

  /** Valida que la empresa pertenezca al reseller y aprovisiona QPSE. */
  async aprovisionarQpseCliente(
    resellerId: number,
    empresaId: number,
    opts?: { forzar?: boolean },
  ) {
    const empresa = await this.prisma.empresa.findFirst({
      where: { id: empresaId, resellerId },
      select: { id: true },
    });
    if (!empresa) {
      throw new BadRequestException(
        'El cliente no pertenece a este distribuidor.',
      );
    }
    return this.provisionarQpse(empresaId, opts);
  }

  // Normaliza el precio que el reseller cobra al cliente. Null/0/negativo => null
  // (se usará el precio de lista del plan como estimado de ingreso).
  private normalizePrecioClienteFinal(
    value: number | string | null | undefined,
  ): number | null {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return null;
    return Math.round(num * 100) / 100;
  }

  // Ingreso mensual del reseller por un cliente: el precio que le cobra, o si no
  // lo definió, el precio de lista del plan (supuesto: revende a precio de lista).
  private computeIngresoCliente(
    precioClienteFinal: Prisma.Decimal | number | null | undefined,
    planCosto: Prisma.Decimal | number,
  ): { ingreso: number; esEstimado: boolean } {
    const precio = this.normalizePrecioClienteFinal(
      precioClienteFinal === null || precioClienteFinal === undefined
        ? null
        : Number(precioClienteFinal),
    );
    if (precio !== null) return { ingreso: precio, esEstimado: false };
    return { ingreso: Number(planCosto) || 0, esEstimado: true };
  }

  private getTierLabel(clientesActivos: number): string {
    if (clientesActivos <= 5) return '1-5 clientes';
    if (clientesActivos <= 15) return '6-15 clientes';
    if (clientesActivos <= 30) return '16-30 clientes';
    return '31+ clientes';
  }

  private getRenewalPolicy() {
    const graceDays = Math.max(
      0,
      Number(process.env.RESELLER_RENEWAL_GRACE_DAYS ?? 3),
    );
    const maxRetries = Math.max(
      1,
      Number(process.env.RESELLER_RENEWAL_MAX_RETRIES ?? 3),
    );
    return { graceDays, maxRetries };
  }

  private normalizeUbigeo(value: unknown): string | null {
    if (Array.isArray(value)) {
      const last = value.filter(Boolean).at(-1);
      return last ? String(last).trim() : null;
    }
    const text = String(value ?? '').trim();
    return text || null;
  }

  private async notifyResellerUsers(
    tx: Prisma.TransactionClient,
    resellerId: number,
    payload: {
      tipo: 'INFO' | 'WARNING' | 'CRITICAL';
      titulo: string;
      mensaje: string;
      empresaId?: number;
    },
  ) {
    const users = await tx.usuario.findMany({
      where: { resellerId, rol: 'RESELLER', estado: 'ACTIVO' },
      select: { id: true },
    });

    for (const user of users) {
      await this.notificacionesService.crearNotificacion({
        usuarioId: user.id,
        empresaId: payload.empresaId,
        tipo: payload.tipo,
        titulo: payload.titulo,
        mensaje: payload.mensaje,
      });
    }
  }

  async validateResellerAccess(
    userId: number,
    role: string,
    resellerId: number,
  ) {
    if (role === 'ADMIN_SISTEMA') return;

    if (role !== 'RESELLER') {
      throw new ForbiddenException(
        'No tiene permisos para acceder a este recurso.',
      );
    }

    const user = await this.prisma.usuario.findUnique({
      where: { id: userId },
      select: { resellerId: true },
    });

    if (!user?.resellerId || user.resellerId !== resellerId) {
      throw new ForbiddenException('No tiene acceso a este distribuidor.');
    }
  }

  // Dominio base de la plataforma (para subdominios de reseller *.vendify.pe).
  private readonly BASE_DOMAIN = process.env.APP_BASE_DOMAIN || 'vendify.pe';
  // Subdominios reservados: no se pueden asignar a un reseller.
  private readonly SUBDOMINIOS_RESERVADOS = new Set([
    'app',
    'www',
    'api',
    'admin',
    'mail',
    'ftp',
    'smtp',
    'pop',
    'imap',
    'ns',
    'ns1',
    'ns2',
    'blog',
    'shop',
    'tienda',
    'pay',
    'pagos',
    'staging',
    'stage',
    'dev',
    'test',
    'demo',
    'soporte',
    'support',
    'vendify',
    'root',
    'system',
    'sistema',
    'panel',
    'dashboard',
    'cdn',
    'assets',
    'static',
    'status',
    'docs',
    'help',
    'ayuda',
    'account',
    'cuenta',
    'billing',
    'facturacion',
    'login',
    'auth',
  ]);

  /**
   * Normaliza un dominio a host limpio (sin protocolo, www, puerto ni ruta).
   */
  private normalizarDominio(raw?: string | null): string {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0]
      .split(':')[0];
  }

  /**
   * Valida el dominio/subdominio de un reseller. Acepta:
   *  - Subdominio directo de la plataforma: `<label>.vendify.pe` (label válido y no reservado).
   *  - Dominio propio del reseller: `misistema.com` (formato de host válido).
   * Lanza BadRequestException si es inválido o reservado. Vacío = permitido (sin dominio).
   */
  private validarDominioReseller(dominio: string): void {
    if (!dominio) return;
    if (!/^[a-z0-9.-]+$/.test(dominio) || dominio.includes('..')) {
      throw new BadRequestException(
        'El dominio contiene caracteres inválidos.',
      );
    }
    if (dominio === this.BASE_DOMAIN) {
      throw new BadRequestException(
        `No puedes usar el dominio principal ${this.BASE_DOMAIN}.`,
      );
    }
    const sufijo = `.${this.BASE_DOMAIN}`;
    if (dominio.endsWith(sufijo)) {
      const label = dominio.slice(0, -sufijo.length);
      if (label.includes('.')) {
        throw new BadRequestException(
          `Solo se permite un subdominio directo (ej: micliente.${this.BASE_DOMAIN}).`,
        );
      }
      if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) {
        throw new BadRequestException(
          'El subdominio debe tener 1-63 caracteres: letras, números y guiones (sin empezar ni terminar en guion).',
        );
      }
      if (this.SUBDOMINIOS_RESERVADOS.has(label)) {
        throw new BadRequestException(
          `El subdominio "${label}" está reservado. Elige otro.`,
        );
      }
    }
    // else: dominio propio del reseller → formato básico ya validado.
  }

  /**
   * Chequea si un dominio/subdominio está disponible para un reseller.
   * Devuelve un resultado estructurado (no lanza) para feedback en vivo en la UI.
   */
  async checkDominioDisponible(
    dominioRaw: string,
    excludeId?: number,
  ): Promise<{ disponible: boolean; motivo?: string; dominio: string }> {
    const dominio = this.normalizarDominio(dominioRaw);
    if (!dominio) {
      return { disponible: false, motivo: 'Ingresa un dominio.', dominio };
    }
    try {
      this.validarDominioReseller(dominio);
    } catch (e: any) {
      const msg =
        e instanceof BadRequestException
          ? ((e.getResponse() as any)?.message ?? e.message)
          : 'Dominio inválido.';
      return { disponible: false, motivo: msg, dominio };
    }
    const existing = await this.prisma.reseller.findFirst({
      where: {
        dominioPersonalizado: dominio,
        ...(excludeId ? { NOT: { id: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (existing) {
      return {
        disponible: false,
        motivo: 'Ese dominio ya está en uso por otro reseller.',
        dominio,
      };
    }
    return { disponible: true, dominio };
  }

  async create(data: {
    nombre: string;
    email: string;
    codigo: string;
    telefono?: string;
    representante?: string;
    dominioPersonalizado?: string;
    whiteLabelNombre?: string;
    whiteLabelLogoUrl?: string;
    whiteLabelLogoWhiteUrl?: string;
    whiteLabelFaviconUrl?: string;
    whiteLabelColorPrimario?: string;
    whiteLabelColorSecundario?: string;
    whiteLabelWebsite?: string;
    whiteLabelEmail?: string;
    whiteLabelTelefono?: string;
    whiteLabelWhatsapp?: string;
  }) {
    const dominioPersonalizado = this.normalizarDominio(
      data.dominioPersonalizado,
    );
    this.validarDominioReseller(dominioPersonalizado);

    const existing = await this.prisma.reseller.findFirst({
      where: {
        OR: [
          { email: data.email },
          { codigo: data.codigo },
          ...(dominioPersonalizado ? [{ dominioPersonalizado }] : []),
        ],
      },
    });

    if (existing) {
      throw new BadRequestException('El email o código ya existe.');
    }

    // Transaction to create Reseller AND User
    return this.prisma.$transaction(async (tx) => {
      const reseller = await tx.reseller.create({
        data: {
          ...data,
          dominioPersonalizado: dominioPersonalizado || null,
        },
      });

      // Create User for Login
      // Must have role RESELLER
      // Check if user exists first? Email matches Reseller email.
      const userExists = await tx.usuario.findUnique({
        where: { email: data.email },
      });
      if (userExists) {
        // If user exists, we might need to update role or throw error?
        // For simplicity, assume new user for now or throw
        throw new BadRequestException(
          'El usuario con este email ya existe en el sistema.',
        );
      }

      // Sin clave fija: se genera al azar y se devuelve UNA vez en la
      // respuesta (`claveInicial`) para entregársela al reseller.
      const claveInicial = contrasenaInicial();
      const hashedPassword = await bcrypt.hash(claveInicial, 10);

      await tx.usuario.create({
        data: {
          nombre: data.nombre,
          email: data.email,
          password: hashedPassword,
          rol: 'RESELLER',
          estado: 'ACTIVO',
          dni: data.codigo || '00000000', // Placeholder or use code
          celular: data.telefono || '-', // Placeholder
          resellerId: reseller.id, // LINK USER TO RESELLER
          // empresaId is null for Resellers? Or we create a placeholder company?
          // Auth logic expects company status for non-system admin.
          // IMPORTANT: AuthService:111 Checks company status if NOT system admin.
          // We need to bypass this for RESELLER in Auth Service or make Reseller a System Admin type?
          // Schema says: rol can be RESELLER.
        },
      });

      return { ...reseller, claveInicial };
    });
  }

  async update(id: number, data: any) {
    return this.prisma.$transaction(async (tx) => {
      const reseller = await tx.reseller.findUnique({
        where: { id },
        select: { id: true, email: true },
      });

      if (!reseller) {
        throw new NotFoundException('Reseller no encontrado');
      }

      const nextEmail =
        typeof data?.email === 'string' ? data.email.trim() : undefined;
      const shouldUpdateUserEmail = !!nextEmail && nextEmail !== reseller.email;
      const nextDomainRaw =
        typeof data?.dominioPersonalizado === 'string'
          ? data.dominioPersonalizado
          : undefined;
      const nextDomain =
        nextDomainRaw !== undefined
          ? this.normalizarDominio(nextDomainRaw)
          : undefined;
      if (nextDomain) this.validarDominioReseller(nextDomain);

      if (shouldUpdateUserEmail) {
        const existingUser = await tx.usuario.findFirst({
          where: {
            email: nextEmail,
            NOT: { resellerId: id },
          },
          select: { id: true },
        });

        if (existingUser) {
          throw new BadRequestException(
            'El correo ya está en uso por otro usuario del sistema.',
          );
        }

        await tx.usuario.updateMany({
          where: { resellerId: id, rol: 'RESELLER' },
          data: { email: nextEmail },
        });
      }

      if (nextDomain !== undefined) {
        const existingDomain = await tx.reseller.findFirst({
          where: {
            dominioPersonalizado: nextDomain || null,
            NOT: { id },
          },
          select: { id: true },
        });
        if (existingDomain) {
          throw new BadRequestException(
            'El dominio personalizado ya está en uso por otro reseller.',
          );
        }
        data.dominioPersonalizado = nextDomain || null;
      }

      return tx.reseller.update({
        where: { id },
        data,
      });
    });
  }

  // Lectura de la config de marca blanca del propio reseller (para el panel
  // self-service). Devuelve solo los campos de branding.
  async getBranding(id: number) {
    const reseller = await this.prisma.reseller.findUnique({
      where: { id },
      select: {
        id: true,
        nombre: true,
        codigo: true,
        dominioPersonalizado: true,
        whiteLabelNombre: true,
        whiteLabelLogoUrl: true,
        whiteLabelLogoWhiteUrl: true,
        whiteLabelFaviconUrl: true,
        whiteLabelColorPrimario: true,
        whiteLabelColorSecundario: true,
        whiteLabelWebsite: true,
        whiteLabelEmail: true,
        whiteLabelTelefono: true,
        whiteLabelWhatsapp: true,
      },
    });
    if (!reseller) throw new NotFoundException('Reseller no encontrado');
    return { ...reseller, baseDomain: this.BASE_DOMAIN };
  }

  // Actualización self-service de la marca blanca del reseller. A diferencia de
  // update() (admin, campo libre), aquí se filtran los campos permitidos para
  // que el reseller no pueda tocar saldo, descuento ni estado.
  async updateBranding(
    id: number,
    data: {
      dominioPersonalizado?: string | null;
      whiteLabelNombre?: string | null;
      whiteLabelLogoUrl?: string | null;
      whiteLabelLogoWhiteUrl?: string | null;
      whiteLabelFaviconUrl?: string | null;
      whiteLabelColorPrimario?: string | null;
      whiteLabelColorSecundario?: string | null;
      whiteLabelWebsite?: string | null;
      whiteLabelEmail?: string | null;
      whiteLabelTelefono?: string | null;
      whiteLabelWhatsapp?: string | null;
    },
  ) {
    return this.prisma.$transaction(async (tx) => {
      const reseller = await tx.reseller.findUnique({
        where: { id },
        select: { id: true },
      });
      if (!reseller) throw new NotFoundException('Reseller no encontrado');

      const update: Prisma.ResellerUpdateInput = {};

      if (data.dominioPersonalizado !== undefined) {
        const nextDomain = this.normalizarDominio(data.dominioPersonalizado);
        if (nextDomain) {
          this.validarDominioReseller(nextDomain);
          const existingDomain = await tx.reseller.findFirst({
            where: { dominioPersonalizado: nextDomain, NOT: { id } },
            select: { id: true },
          });
          if (existingDomain) {
            throw new BadRequestException(
              'El dominio personalizado ya está en uso por otro distribuidor.',
            );
          }
        }
        update.dominioPersonalizado = nextDomain || null;
      }

      const textFields: Array<keyof typeof data> = [
        'whiteLabelNombre',
        'whiteLabelLogoUrl',
        'whiteLabelLogoWhiteUrl',
        'whiteLabelFaviconUrl',
        'whiteLabelColorPrimario',
        'whiteLabelColorSecundario',
        'whiteLabelWebsite',
        'whiteLabelEmail',
        'whiteLabelTelefono',
        'whiteLabelWhatsapp',
      ];
      for (const field of textFields) {
        if (data[field] !== undefined) {
          const value = String(data[field] ?? '').trim();
          (update as any)[field] = value || null;
        }
      }

      await tx.reseller.update({ where: { id }, data: update });
      return this.getBranding(id);
    });
  }

  async toggleActiveStatus(id: number, activo: boolean) {
    const reseller = await this.prisma.reseller.findUnique({ where: { id } });
    if (!reseller) throw new NotFoundException('Reseller no encontrado');

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.reseller.update({
        where: { id },
        data: { activo },
      });

      await tx.usuario.updateMany({
        where: { resellerId: id, rol: 'RESELLER' },
        data: { estado: activo ? 'ACTIVO' : 'INACTIVO' },
      });

      return updated;
    });
  }

  async findAll() {
    return this.prisma.reseller.findMany({
      include: {
        _count: {
          select: { empresas: true },
        },
      },
    });
  }

  async findOne(id: number) {
    const reseller = await this.prisma.reseller.findUnique({
      where: { id },
      include: {
        empresas: {
          where: { estado: { not: EstadoType.ELIMINADO } },
          include: {
            plan: true,
            usuarios: {
              where: { rol: 'ADMIN_EMPRESA' },
              take: 1,
              select: { id: true, email: true, nombre: true, celular: true },
            },
          },
        },
        recargas: {
          orderBy: { fecha: 'desc' },
          take: 10,
        },
        movimientos: {
          orderBy: { fecha: 'desc' },
          take: 10,
        },
      },
    });

    if (!reseller) throw new NotFoundException('Reseller no encontrado');
    return reseller;
  }

  async recargarSaldo(
    resellerId: number,
    monto: number,
    usuarioId: number,
    referencia?: string,
  ) {
    if (monto <= 0) throw new BadRequestException('El monto debe ser positivo');

    // La recarga SOLO agrega saldo. El descuento del reseller es únicamente por
    // volumen de clientes (tramos en getVolumeTierPrice) — la recarga NUNCA
    // modifica el porcentaje de descuento.

    return this.prisma.$transaction(async (tx) => {
      // 1. Crear registro de recarga
      await tx.resellerRecarga.create({
        data: {
          resellerId,
          monto,
          usuarioId,
          referencia,
          medioPago: 'MANUAL',
        },
      });

      // 2. Actualizar saldo del reseller (sin tocar el descuento)
      const reseller = await tx.reseller.update({
        where: { id: resellerId },
        data: {
          saldo: { increment: monto },
        },
      });

      // 3. Registrar movimiento (Ingreso)
      await tx.resellerMovimiento.create({
        data: {
          resellerId,
          tipo: 'RECARGA',
          monto: monto,
          descripcion: `Recarga de saldo Ref: ${referencia || 'S/N'}`,
        },
      });

      return reseller;
    });
  }

  /**
   * Ajusta (corrige) el saldo de un reseller al valor exacto indicado. Útil
   * cuando se recargó de más o por error. Registra un movimiento de tipo AJUSTE
   * con el delta y el motivo para auditoría. NO toca el descuento.
   */
  async ajustarSaldo(resellerId: number, nuevoSaldo: number, motivo: string) {
    if (!Number.isFinite(nuevoSaldo) || nuevoSaldo < 0) {
      throw new BadRequestException('El nuevo saldo debe ser un número >= 0');
    }
    const motivoLimpio = String(motivo || '').trim();
    if (!motivoLimpio) {
      throw new BadRequestException('Debes indicar el motivo del ajuste');
    }
    const saldoFinal = Math.round(nuevoSaldo * 100) / 100;

    return this.prisma.$transaction(async (tx) => {
      const reseller = await tx.reseller.findUnique({
        where: { id: resellerId },
        select: { saldo: true },
      });
      if (!reseller) throw new NotFoundException('Distribuidor no encontrado');

      const saldoActual = Number(reseller.saldo);
      const delta = Math.round((saldoFinal - saldoActual) * 100) / 100;

      const updated = await tx.reseller.update({
        where: { id: resellerId },
        data: { saldo: saldoFinal },
      });

      await tx.resellerMovimiento.create({
        data: {
          resellerId,
          tipo: 'AJUSTE',
          monto: delta,
          estado: 'APLICADO',
          motivo: motivoLimpio,
          descripcion: `Ajuste manual de saldo: S/${saldoActual.toFixed(2)} → S/${saldoFinal.toFixed(2)} (${delta >= 0 ? '+' : ''}${delta.toFixed(2)}) · ${motivoLimpio}`,
        },
      });

      return updated;
    });
  }

  async createClient(
    resellerId: number,
    data: {
      rut: string;
      razonSocial: string;
      nombreComercial?: string;
      direccion?: string;
      logo?: string | null;
      departamento?: string;
      provincia?: string;
      distrito?: string;
      ubigeo?: string | string[];
      rubroId?: number | string | null;
      usaCodigoBarrasManual?: boolean;
      usaDemo?: boolean;
      precioClienteFinal?: number | string | null;
      esWhiteLabel?: boolean;
      cicloFacturacion?: string;
      producto?: string; // 'facturacion' | 'restaurante' | 'hotel'
      email: string;
      password?: string;
      representa?: string;
      celular?: string;
      planId?: number | string;
      billingProvider?: 'QPSE' | 'APISUNAT' | 'JAMBLE';
      billingApiBaseUrl?: string;
      billingApiDemoBaseUrl?: string;
      billingApiToken?: string;
      billingApiUser?: string;
      billingApiPassword?: string;
      providerId?: string;
      providerToken?: string;
      usuarioPse?: string;
      contrasenaPse?: string;
      series?: Array<{
        tipoDoc: string;
        serie: string;
        correlativo?: number;
        activo?: boolean;
      }>;
    },
  ) {
    const inputRuc = String(data.rut || '').trim();
    const inputEmail = String(data.email || '')
      .trim()
      .toLowerCase();
    const inputUbigeo = this.normalizeUbigeo(data.ubigeo);
    if (!inputRuc) throw new BadRequestException('El RUC es obligatorio.');
    if (!inputEmail) throw new BadRequestException('El email es obligatorio.');
    await this.exigirLogoDelCliente(resellerId, data.logo, 0);

    // Clave del administrador cuando el reseller no escribe una (ver más abajo).
    let claveGenerada: string | null = null;

    // Sistema/producto que correrá la empresa. Si es restaurante/hotel, tras
    // crear la empresa (fuente de verdad aquí) se aprovisiona su tenant en el
    // backend dedicado vía sync M2M. Se captura el cobro para poder reembolsarlo
    // si ese sync falla (rollback total, igual que el flujo admin).
    const productoEmpresa = normalizeProducto(data.producto);
    let cobroAplicado = 0;

    const empresa = await this.prisma
      .$transaction(async (tx) => {
        // 1. Fetch Reseller & Check Balance (Locked for safety?)
        const reseller = await tx.reseller.findUnique({
          where: { id: resellerId },
        });
        if (!reseller) throw new NotFoundException('Reseller no encontrado');
        if (!reseller.activo) {
          throw new BadRequestException(
            'El distribuidor está inactivo y no puede registrar nuevos clientes.',
          );
        }

        const [existingEmpresa, existingUser] = await Promise.all([
          tx.empresa.findUnique({
            where: { ruc: inputRuc },
            select: { id: true },
          }),
          tx.usuario.findUnique({
            where: { email: inputEmail },
            select: { id: true },
          }),
        ]);
        if (existingEmpresa) {
          throw new BadRequestException(
            'Ya existe una empresa registrada con ese RUC.',
          );
        }
        if (existingUser) {
          throw new BadRequestException(
            'Ya existe un usuario registrado con ese email.',
          );
        }

        // 2. Determine Plan
        const planId = data.planId ? Number(data.planId) : null;
        let plan;
        if (!planId) {
          const defaultPlan = await tx.plan.findFirst();
          if (!defaultPlan) throw new Error('No hay planes configurados');
          plan = defaultPlan;
        } else {
          plan = await tx.plan.findUnique({ where: { id: planId } });
          if (!plan) throw new NotFoundException('Plan no encontrado');
        }

        // 3. Calculate Cost (volume-based, percentage-based otherwise)
        const planCosto = Number(plan.costo);
        const descuento = Number((reseller as any).porcentajeDescuento) || 0;
        // Tier de volumen: solo clientes en PRODUCCIÓN (usaDemo:false).
        const clientesActuales = await tx.empresa.count({
          where: { resellerId, estado: 'ACTIVO', usaDemo: false },
        });
        const clientesConNuevo = clientesActuales + 1;
        const ciclo = this.derivarCiclo(
          plan.nombre,
          (data as any).cicloFacturacion,
        );
        const costoFinal = this.resolveClientCost(
          plan.nombre,
          planCosto,
          descuento,
          clientesConNuevo,
          ciclo,
        );

        // Los clientes DEMO NO cobran saldo; el cobro ocurre al pasar a producción.
        const esDemoCreacion = Boolean(data.usaDemo);
        if (!esDemoCreacion) {
          // 4. Deduct Balance — cobro atómico condicional (anti-sobregiro):
          // descuenta SOLO si el saldo alcanza, en una sola operación. Evita la
          // carrera donde varias activaciones simultáneas dejan el saldo negativo.
          const cobrado = await tx.reseller.updateMany({
            where: { id: resellerId, saldo: { gte: costoFinal } },
            data: { saldo: { decrement: costoFinal } },
          });
          if (cobrado.count !== 1) {
            throw new BadRequestException(
              `Saldo insuficiente. El plan cuesta S/${costoFinal.toFixed(2)} y tienes S/${Number(reseller.saldo).toFixed(2)}`,
            );
          }
          cobroAplicado = costoFinal;

          const usaPrecioPorVolumen =
            getVolumeTierPrice(plan.nombre, clientesConNuevo) !== null;
          const cicloLabel = ciclo === 'ANUAL' ? 'Anual' : 'Mensual';
          const descripcionActivacion = usaPrecioPorVolumen
            ? `Activación cliente: ${data.razonSocial} - Plan: ${plan.nombre} (${cicloLabel}${ciclo === 'ANUAL' ? '' : ` · Tier ${this.getTierLabel(clientesConNuevo)}`})`
            : `Activación cliente: ${data.razonSocial} - Plan: ${plan.nombre} (${cicloLabel} · ${descuento}% Off)`;

          await tx.resellerMovimiento.create({
            data: {
              resellerId,
              tipo: 'ACTIVACION',
              monto: -costoFinal,
              descripcion: descripcionActivacion,
            },
          });
        }

        const unidadMedida = await tx.unidadMedida.findFirst();
        if (!unidadMedida) {
          throw new BadRequestException(
            'No hay unidades de medida disponibles en el sistema',
          );
        }

        const requestedProvider = String(
          data.billingProvider || '',
        ).toUpperCase();
        const billingProvider =
          requestedProvider === 'QPSE' ||
          requestedProvider === 'APISUNAT' ||
          requestedProvider === 'JAMBLE'
            ? requestedProvider
            : 'QPSE';

        if (billingProvider === 'APISUNAT') {
          if (!data.providerId || !data.providerToken) {
            throw new BadRequestException(
              'Para APISUNAT debes enviar providerId y providerToken.',
            );
          }
        }

        // QPSE ya no exige credenciales manuales: si la plataforma tiene token
        // maestro se auto-aprovisionan tras crear la empresa; si no, quedan
        // vacías y se pueden completar luego desde el detalle del cliente. Por
        // eso NO se lanza error aquí para el proveedor QPSE.

        if (billingProvider === 'JAMBLE') {
          const hasToken = !!String(data.billingApiToken || '').trim();
          const hasBasicAuth =
            !!String(data.billingApiUser || '').trim() &&
            !!String(data.billingApiPassword || '').trim();
          const selectedBaseUrl = data.usaDemo
            ? String(
                data.billingApiDemoBaseUrl || data.billingApiBaseUrl || '',
              ).trim()
            : String(data.billingApiBaseUrl || '').trim();
          if (!selectedBaseUrl || (!hasToken && !hasBasicAuth)) {
            throw new BadRequestException(
              'Para JAMBLE debes enviar la URL API del entorno seleccionado y token o usuario/clave API.',
            );
          }
        }

        // 5. Create Empresa
        const empresa = await tx.empresa.create({
          data: {
            ruc: inputRuc, // RUC logic
            producto: productoEmpresa,
            razonSocial: data.razonSocial,
            nombreComercial: data.nombreComercial || data.razonSocial,
            direccion: data.direccion || '-',
            logo: data.logo || null,
            departamento: data.departamento || null,
            provincia: data.provincia || null,
            distrito: data.distrito || null,
            ubigeo: inputUbigeo,
            empresaUbigeo: inputUbigeo,
            rubroId: data.rubroId ? Number(data.rubroId) : null,
            usaCodigoBarrasManual: Boolean(data.usaCodigoBarrasManual),
            fechaActivacion: new Date(),
            fechaExpiracion: new Date(
              new Date().setDate(
                new Date().getDate() + this.getCicloDias(ciclo),
              ),
            ), // +30 (mensual) o +365 (anual)
            cicloFacturacion: ciclo,
            planId: plan.id,
            resellerId: resellerId,
            billingProvider: billingProvider as any,
            billingApiBaseUrl: data.billingApiBaseUrl || null,
            billingApiDemoBaseUrl: data.billingApiDemoBaseUrl || null,
            billingApiToken: data.billingApiToken || null,
            billingApiUser: data.billingApiUser || null,
            billingApiPassword: guardarSecreto(data.billingApiPassword) || null,
            providerId: data.providerId || null,
            providerToken: guardarSecreto(data.providerToken) || null,
            usuarioPse: data.usuarioPse || null,
            contrasenaPse: guardarSecreto(data.contrasenaPse) || null,
            usaDemo:
              data.usaDemo !== undefined
                ? Boolean(data.usaDemo)
                : billingProvider === 'APISUNAT',
            slugTienda: inputRuc + Math.floor(Math.random() * 1000), // Temp slug
            costoActivacionReseller: costoFinal,
            precioClienteFinal: this.normalizePrecioClienteFinal(
              data.precioClienteFinal,
            ),
            esWhiteLabel: Boolean(data.esWhiteLabel),
            clientes: {
              create: {
                nombre: 'CLIENTES VARIOS',
                nroDoc: '10000000',
                estado: 'ACTIVO',
                tipoDocumento: { connect: { codigo: '1' } },
              },
            },
            productos: {
              create: [
                {
                  codigo: 'DGD',
                  descripcion: 'Descuento global',
                  unidadMedidaId: unidadMedida.id,
                  precioUnitario: 0,
                  valorUnitario: 0,
                  igvPorcentaje: 0,
                  stock: 0,
                  tipoAfectacionIGV: '10',
                  estado: 'INACTIVO',
                },
                {
                  codigo: 'IPM',
                  descripcion: 'Interes por mora',
                  unidadMedidaId: unidadMedida.id,
                  precioUnitario: 0,
                  valorUnitario: 0,
                  igvPorcentaje: 0,
                  stock: 0,
                  tipoAfectacionIGV: '10',
                  estado: 'INACTIVO',
                },
                {
                  codigo: 'PLD',
                  descripcion: 'Penalidad',
                  unidadMedidaId: unidadMedida.id,
                  precioUnitario: 0,
                  valorUnitario: 0,
                  igvPorcentaje: 0,
                  stock: 0,
                  tipoAfectacionIGV: '10',
                  estado: 'INACTIVO',
                },
              ],
            },
          } as any,
        });

        // 6. Create User (Admin Empresa)
        const hashedPassword = await bcrypt.hash(
          data.password || (claveGenerada = contrasenaInicial()),
          10,
        );
        await tx.usuario.create({
          data: {
            nombre: data.representa || 'Administrador',
            email: inputEmail,
            password: hashedPassword,
            rol: 'ADMIN_EMPRESA',
            empresaId: empresa.id,
            dni: '-',
            celular: data.celular || '-',
          },
        });

        const validTipos = new Set([
          '01',
          '03',
          '07',
          '08',
          'TICKET',
          'NV',
          'RH',
          'CP',
          'NP',
          'OT',
          'COT',
        ]);
        const series = (data.series || [])
          .map((item) => ({
            tipoDoc: String(item.tipoDoc || '')
              .trim()
              .toUpperCase(),
            serie: String(item.serie || '')
              .trim()
              .toUpperCase(),
            correlativo: Math.max(1, Number(item.correlativo || 1)),
            activo: item.activo !== false,
          }))
          .filter(
            (item) => validTipos.has(item.tipoDoc) && item.serie.length >= 2,
          );
        if (series.length) {
          await tx.empresaSerie.createMany({
            data: series.map((item) => ({ empresaId: empresa.id, ...item })),
            skipDuplicates: true,
          });
        }

        return empresa;
      })
      .catch((error: unknown) => {
        if (
          error instanceof PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          throw new BadRequestException(
            'No se pudo crear el cliente porque ya existe un dato único (RUC, email o slug).',
          );
        }
        throw error;
      });

    // Auto-aprovisionamiento QPSE (fuera de la transacción para no bloquearla
    // con la llamada HTTP). Si el proveedor es QPSE, no hay credenciales
    // manuales y la plataforma tiene token maestro, creamos la empresa en QPSE
    // (que consulta la razón social en SUNAT por el RUC) y guardamos el
    // usuario/clave generados. Si falla, la empresa queda creada igual y se
    // puede re-aprovisionar luego desde el panel de sistema.
    if (empresa.billingProvider === 'QPSE') {
      // No bloquea la activación: si falla, la empresa queda creada y se puede
      // re-aprovisionar desde el detalle del cliente.
      await this.provisionarQpse(empresa.id);
    }

    const sedePrincipal = await this.sedeService.create(
      {
        nombre: 'Sede Principal',
        direccion: empresa.direccion || '-',
        codigo: '001',
        esPrincipal: true,
        activo: true,
      },
      empresa.id,
    );

    const adminEmpresa = await this.prisma.usuario.findFirst({
      where: { empresaId: empresa.id, rol: 'ADMIN_EMPRESA' },
      select: { id: true },
    });
    if (adminEmpresa && sedePrincipal?.id) {
      await this.prisma.usuarioSede.upsert({
        where: {
          usuarioId_sedeId: {
            usuarioId: adminEmpresa.id,
            sedeId: sedePrincipal.id,
          },
        },
        create: { usuarioId: adminEmpresa.id, sedeId: sedePrincipal.id },
        update: {},
      });
    }

    // Aprovisionamiento del producto en su backend dedicado (restaurante/hotel).
    // Fuera de la transacción (llamada HTTP M2M). Si falla, se hace rollback
    // total: se elimina la empresa recién creada y se reembolsa el saldo cobrado.
    if (productoEmpresa === 'restaurante' || productoEmpresa === 'hotel') {
      try {
        if (productoEmpresa === 'restaurante') {
          await this.empresaService.sincronizarRestauranteDesdeMype(
            empresa.id,
            null,
            null,
            data.password,
          );
        } else {
          await this.empresaService.sincronizarHotelDesdeMype(
            empresa.id,
            null,
            null,
            data.password,
          );
        }
      } catch (error: any) {
        // Rollback: eliminar empresa y reembolsar el cobro (si hubo).
        try {
          await this.empresaService.eliminar(empresa.id);
        } catch {
          /* la empresa pudo quedar parcialmente; se limpia manualmente si aplica */
        }
        if (cobroAplicado > 0) {
          try {
            await this.prisma.reseller.update({
              where: { id: resellerId },
              data: { saldo: { increment: cobroAplicado } },
            });
            await this.prisma.resellerMovimiento.create({
              data: {
                resellerId,
                tipo: 'DEVOLUCION',
                monto: cobroAplicado,
                descripcion: `Reverso por fallo de sincronización con el sistema ${productoEmpresa}: ${data.razonSocial}`,
              },
            });
          } catch {
            /* el reembolso se puede reconciliar manualmente si esto falla */
          }
        }
        throw new BadRequestException(
          error?.message ||
            `No se pudo crear la empresa en el sistema ${productoEmpresa}.`,
        );
      }
    }

    // La clave generada solo sale acá, una vez; la que escribió el reseller no se repite.
    return claveGenerada ? { ...empresa, claveInicial: claveGenerada } : empresa;
  }

  async consultarDocumento(numero: string, tipo: string) {
    const cleanNumero = String(numero || '').replace(/\D/g, '');
    const cleanTipo = String(tipo || '').toUpperCase();
    if (cleanTipo !== 'DNI' && cleanTipo !== 'RUC') {
      throw new BadRequestException(
        'La consulta automática solo está disponible para DNI y RUC.',
      );
    }
    if (cleanTipo === 'DNI' && cleanNumero.length !== 8) {
      throw new BadRequestException('El DNI debe tener 8 dígitos.');
    }
    if (cleanTipo === 'RUC' && cleanNumero.length !== 11) {
      throw new BadRequestException('El RUC debe tener 11 dígitos.');
    }

    const token = process.env.RENIEC_TOKEN;
    if (!token)
      throw new BadRequestException('RENIEC_TOKEN no está configurado.');

    const url =
      cleanTipo === 'DNI'
        ? 'https://apiperu.dev/api/dni'
        : 'https://apiperu.dev/api/ruc';
    const body =
      cleanTipo === 'DNI' ? { dni: cleanNumero } : { ruc: cleanNumero };
    const response = await axios.post(url, body, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    });
    return response.data?.data;
  }

  async getProfitabilityOverview(days = 30) {
    const now = new Date();
    const periodStart = new Date(now);
    periodStart.setDate(periodStart.getDate() - Math.max(1, days));

    const [resellers, rejectedRenewals, appliedRenewals] = await Promise.all([
      this.prisma.reseller.findMany({
        include: {
          empresas: {
            where: { estado: 'ACTIVO' },
            select: {
              id: true,
              usaDemo: true,
              plan: { select: { costo: true } },
            },
          },
        },
        orderBy: { creadoEn: 'desc' },
      }),
      this.prisma.resellerMovimiento.findMany({
        where: {
          tipo: 'MENSUALIDAD',
          estado: 'RECHAZADO',
          fecha: { gte: periodStart },
          empresaId: { not: null },
        },
        select: {
          resellerId: true,
          empresaId: true,
        },
      }),
      this.prisma.resellerMovimiento.groupBy({
        by: ['resellerId'],
        where: {
          tipo: 'MENSUALIDAD',
          estado: 'APLICADO',
          fecha: { gte: periodStart },
        },
        _sum: { monto: true },
        _count: { _all: true },
      }),
    ]);

    const rejectedMap = new Map<number, Set<number>>();
    for (const item of rejectedRenewals) {
      if (!item.empresaId) continue;
      if (!rejectedMap.has(item.resellerId)) {
        rejectedMap.set(item.resellerId, new Set<number>());
      }
      rejectedMap.get(item.resellerId)!.add(item.empresaId);
    }

    const appliedMap = new Map(
      appliedRenewals.map((item) => [
        item.resellerId,
        {
          totalCobrado: Math.abs(Number(item._sum.monto ?? 0)),
          renovacionesAplicadas: item._count._all,
        },
      ]),
    );

    return resellers.map((reseller) => {
      const clientesActivos = reseller.empresas.length;
      // Solo clientes en PRODUCCIÓN generan MRR; los DEMO no pagan (consistente
      // con buildEarnings). Los conteos de clientes usan _count.empresas aparte.
      const mrrBruto = reseller.empresas.reduce(
        (acc, empresa) =>
          acc + (empresa.usaDemo ? 0 : Number(empresa.plan.costo)),
        0,
      );
      const descuento = Number(reseller.porcentajeDescuento) || 0;
      const mrrNeto = this.calculatePlanCostWithDiscount(mrrBruto, descuento);
      const margenMensual = mrrBruto - mrrNeto;
      const margenPct = mrrBruto > 0 ? (margenMensual / mrrBruto) * 100 : 0;

      const clientesPerdidos30d = rejectedMap.get(reseller.id)?.size ?? 0;
      const baseCartera = clientesActivos + clientesPerdidos30d;
      const churn30dPct =
        baseCartera > 0 ? (clientesPerdidos30d / baseCartera) * 100 : 0;

      const applied = appliedMap.get(reseller.id) ?? {
        totalCobrado: 0,
        renovacionesAplicadas: 0,
      };

      return {
        resellerId: reseller.id,
        clientesActivos,
        mrrBruto,
        mrrNeto,
        margenMensual,
        margenPct,
        churn30dPct,
        clientesPerdidos30d,
        renovacionesAplicadas30d: applied.renovacionesAplicadas,
        cobradoRenovaciones30d: applied.totalCobrado,
      };
    });
  }

  /**
   * Vencimientos de clientes reseller. Este cron NUNCA cobra: la renovación es
   * SIEMPRE manual (botón "Renovar" del panel → renovarCliente()). Aquí solo:
   * 1) durante los días de gracia: recordatorio diario al reseller para renovar;
   * 2) agotada la gracia: suspende al cliente, sin tocar el saldo.
   */
  async procesarVencimientosClientes() {
    const now = new Date();
    const { graceDays } = this.getRenewalPolicy();

    const vencidas = await this.prisma.empresa.findMany({
      where: {
        resellerId: { not: null },
        fechaExpiracion: { lte: now },
        // Solo ACTIVO: los ya suspendidos (por gracia agotada o manualmente)
        // quedan como están hasta que el reseller los renueve con el botón.
        estado: 'ACTIVO',
        // Las cuentas demo no se suspenden por este cron: su fechaExpiracion es
        // el fin del período de prueba, no un ciclo pagado.
        usaDemo: false,
        // Clientes suspendidos a propósito por el reseller: fuera del ciclo.
        renovacionAutomatica: true,
      },
      select: {
        id: true,
        razonSocial: true,
        fechaExpiracion: true,
        resellerId: true,
        cicloFacturacion: true,
        plan: { select: { id: true, nombre: true, costo: true } },
      },
      orderBy: { fechaExpiracion: 'asc' },
    });

    let avisadas = 0;
    let suspendidas = 0;

    for (const empresa of vencidas) {
      if (!empresa.resellerId) continue;

      // Días vencida en días calendario de Lima (0 = venció hoy).
      const diasVencida = Math.max(
        0,
        -getDiasRestantesLima(empresa.fechaExpiracion),
      );

      if (diasVencida <= graceDays) {
        await this.notifyResellerUsers(this.prisma, empresa.resellerId, {
          empresaId: empresa.id,
          tipo: 'WARNING',
          titulo: 'Cliente vencido — renovación pendiente',
          mensaje: `El plan de ${empresa.razonSocial} venció ${diasVencida === 0 ? 'hoy' : `hace ${diasVencida} día${diasVencida === 1 ? '' : 's'}`}. Renuévalo con el botón "Renovar" de tu panel. Días de gracia restantes: ${Math.max(0, graceDays - diasVencida)}.`,
        });
        avisadas += 1;
        continue;
      }

      await this.prisma.empresa.update({
        where: { id: empresa.id },
        data: { estado: 'INACTIVO' },
      });

      await this.notifyResellerUsers(this.prisma, empresa.resellerId, {
        empresaId: empresa.id,
        tipo: 'CRITICAL',
        titulo: 'Cliente suspendido por no renovar',
        mensaje: `${empresa.razonSocial} fue suspendido: su plan venció hace ${diasVencida} días y no se renovó dentro del período de gracia. Puedes reactivarlo renovándolo desde tu panel.`,
      });

      suspendidas += 1;
    }

    return {
      totalEvaluadas: vencidas.length,
      avisadas,
      suspendidas,
    };
  }

  /**
   * Cobra las cuotas de marca blanca vencidas (aniversario cumplido). Corre a
   * diario por cron y también a mano desde POST /resellers/white-label/cobros/run.
   *
   * - Solo resellers activos con el ciclo ya iniciado (whiteLabelDesde != null),
   *   es decir, los que tienen o tuvieron un cliente en producción.
   * - El monto sale del tramo por cantidad de clientes activos en producción.
   * - Si el saldo no alcanza, el movimiento queda PENDIENTE y NO se avanza la
   *   fecha: al día siguiente se reintenta el mismo período.
   * - Si el reseller quedó atrasado varios meses, cada corrida cobra un período;
   *   los siguientes salen en las corridas posteriores.
   */
  async procesarCobrosMarcaBlanca() {
    const now = new Date();

    const resellers = await this.prisma.reseller.findMany({
      where: {
        activo: true,
        whiteLabelDesde: { not: null },
        whiteLabelProximoCobro: { lte: now },
      },
      select: { id: true, nombre: true, whiteLabelProximoCobro: true },
      orderBy: { whiteLabelProximoCobro: 'asc' },
    });

    let cobrados = 0;
    let pendientes = 0;
    let montoCobrado = 0;

    for (const reseller of resellers) {
      const vencimiento = reseller.whiteLabelProximoCobro as Date;
      const periodo = getPeriodoMarcaBlanca(vencimiento);

      // Mismo criterio que los tramos de volumen: solo producción, no demo.
      const clientesActivos = await this.prisma.empresa.count({
        where: { resellerId: reseller.id, estado: 'ACTIVO', usaDemo: false },
      });

      const resultado = await this.prisma.$transaction(async (tx) => {
        const cobro = await this.cobrarMarcaBlanca(
          tx,
          reseller.id,
          clientesActivos,
          periodo,
        );
        // La fecha avanza solo si el período quedó saldado (cobrado ahora o ya
        // cobrado antes); si quedó debiendo, se reintenta mañana.
        if (cobro.cobrado) {
          await tx.reseller.update({
            where: { id: reseller.id },
            data: { whiteLabelProximoCobro: sumarMeses(vencimiento, 1) },
          });
        }
        return cobro;
      });

      if (resultado.cobrado) {
        cobrados += 1;
        montoCobrado += resultado.monto;
        if (!resultado.yaEstaba) {
          await this.notifyResellerUsers(this.prisma, reseller.id, {
            tipo: 'INFO',
            titulo: 'Cuota de marca blanca cobrada',
            mensaje: `Se cobró S/${resultado.monto.toFixed(2)} por la marca blanca del período ${periodo} (${clientesActivos} cliente${clientesActivos === 1 ? '' : 's'} en producción).`,
          });
        }
      } else {
        pendientes += 1;
        await this.notifyResellerUsers(this.prisma, reseller.id, {
          tipo: 'WARNING',
          titulo: 'Marca blanca pendiente de pago',
          mensaje: `No se pudo cobrar la cuota de marca blanca del período ${periodo} (S/${resultado.monto.toFixed(2)}): saldo insuficiente. Recarga tu saldo; el cobro se reintenta automáticamente cada día.`,
        });
      }
    }

    return {
      totalEvaluados: resellers.length,
      cobrados,
      pendientes,
      montoCobrado: Math.round(montoCobrado * 100) / 100,
    };
  }

  /**
   * Renovación MANUAL de un cliente: el ÚNICO punto donde se cobra una
   * renovación (mensual o anual según el plan). Extiende desde el vencimiento
   * vigente si aún no pasó, o desde hoy si ya venció, y reactiva al cliente.
   * Con `soloCosto: true` devuelve el precio sin cobrar (preview del botón).
   */
  async renovarCliente(
    resellerId: number,
    empresaId: number,
    opts?: { soloCosto?: boolean },
  ) {
    const empresa = await this.prisma.empresa.findFirst({
      where: { id: empresaId, resellerId },
      select: {
        id: true,
        razonSocial: true,
        usaDemo: true,
        fechaExpiracion: true,
        cicloFacturacion: true,
        plan: { select: { id: true, nombre: true, costo: true } },
      },
    });
    if (!empresa) throw new NotFoundException('Cliente no encontrado');
    if (empresa.usaDemo) {
      throw new BadRequestException(
        'Las cuentas demo no se renuevan: pasa el cliente a producción primero.',
      );
    }
    if (!empresa.plan) {
      throw new BadRequestException('El cliente no tiene un plan asignado.');
    }

    const reseller = await this.prisma.reseller.findUnique({
      where: { id: resellerId },
      select: { id: true, saldo: true, porcentajeDescuento: true },
    });
    if (!reseller) throw new NotFoundException('Distribuidor no encontrado');

    const descuento = Number(reseller.porcentajeDescuento) || 0;
    const clientesActivos = await this.prisma.empresa.count({
      where: { resellerId, estado: 'ACTIVO', usaDemo: false },
    });
    const ciclo = this.derivarCiclo(
      empresa.plan.nombre,
      empresa.cicloFacturacion,
    );
    const costo = this.resolveClientCost(
      empresa.plan.nombre,
      Number(empresa.plan.costo),
      descuento,
      clientesActivos,
      ciclo,
    );

    if (opts?.soloCosto) {
      return {
        costo,
        ciclo,
        saldo: Number(reseller.saldo),
        fechaExpiracion: empresa.fechaExpiracion,
      };
    }

    const now = new Date();
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Cobro atómico condicional: nunca deja saldo negativo.
        const cobrado = await tx.reseller.updateMany({
          where: { id: resellerId, saldo: { gte: costo } },
          data: { saldo: { decrement: costo } },
        });
        if (cobrado.count !== 1) {
          throw new BadRequestException(
            `Saldo insuficiente: la renovación cuesta S/${costo.toFixed(2)} y tienes S/${Number(reseller.saldo).toFixed(2)}. Recarga tu saldo e inténtalo de nuevo.`,
          );
        }

        const base =
          empresa.fechaExpiracion > now
            ? new Date(empresa.fechaExpiracion)
            : new Date(now);
        const nuevaFechaExpiracion = new Date(base);
        nuevaFechaExpiracion.setDate(
          nuevaFechaExpiracion.getDate() + this.getCicloDias(ciclo),
        );

        await tx.empresa.update({
          where: { id: empresa.id },
          data: {
            fechaExpiracion: nuevaFechaExpiracion,
            estado: 'ACTIVO',
            cicloFacturacion: ciclo,
            renovacionAutomatica: true,
          },
        });

        await tx.resellerMovimiento.create({
          data: {
            resellerId,
            empresaId: empresa.id,
            tipo: 'MENSUALIDAD',
            monto: -costo,
            estado: 'APLICADO',
            // Día (Lima) del vencimiento renovado: el unique en BD aborta la
            // transacción entera si este ciclo ya fue renovado (doble clic,
            // doble pestaña), devolviendo el saldo cobrado.
            periodo: empresa.fechaExpiracion.toLocaleDateString('en-CA', {
              timeZone: 'America/Lima',
            }),
            descripcion:
              ciclo === 'ANUAL'
                ? `Renovación anual: ${empresa.razonSocial} - Plan: ${empresa.plan.nombre}`
                : getVolumeTierPrice(empresa.plan.nombre, clientesActivos) !==
                    null
                  ? `Renovación mensual: ${empresa.razonSocial} - Plan: ${empresa.plan.nombre} (Tier ${this.getTierLabel(clientesActivos)})`
                  : `Renovación mensual: ${empresa.razonSocial} - Plan: ${empresa.plan.nombre} (${descuento}% Off)`,
          },
        });

        await this.notifyResellerUsers(tx, resellerId, {
          empresaId: empresa.id,
          tipo: 'INFO',
          titulo: 'Renovación aplicada',
          mensaje: `Renovaste ${empresa.razonSocial} por S/${costo.toFixed(2)} (${ciclo === 'ANUAL' ? 'anual' : 'mensual'}). Nuevo vencimiento: ${nuevaFechaExpiracion.toLocaleDateString('es-PE', { timeZone: 'America/Lima' })}.`,
        });

        return {
          ok: true,
          costo,
          ciclo,
          nuevaFechaExpiracion,
        };
      });
    } catch (e) {
      if (e instanceof PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BadRequestException(
          'Este período ya fue renovado (posible doble clic). Revisa el estado de cuenta.',
        );
      }
      throw e;
    }
  }

  /**
   * Aviso previo al vencimiento: notifica al reseller 7 días y 1 día antes del
   * vencimiento de cada cliente en producción, con el MISMO monto que cobrará
   * el botón "Renovar" (misma fórmula de tier/descuento/ciclo). Corre una
   * vez al día; el match exacto de días evita avisos duplicados.
   */
  async notificarProximasRenovaciones() {
    const clientes = await this.prisma.empresa.findMany({
      where: {
        resellerId: { not: null },
        estado: 'ACTIVO',
        usaDemo: false,
        renovacionAutomatica: true,
      },
      select: {
        id: true,
        razonSocial: true,
        fechaExpiracion: true,
        resellerId: true,
        cicloFacturacion: true,
        plan: { select: { nombre: true, costo: true } },
      },
    });

    const porAvisar = clientes.filter((c) => {
      const dias = getDiasRestantesLima(c.fechaExpiracion);
      return dias === 7 || dias === 1;
    });

    let avisos = 0;
    for (const empresa of porAvisar) {
      if (!empresa.plan || !empresa.resellerId) continue;
      const reseller = await this.prisma.reseller.findUnique({
        where: { id: empresa.resellerId },
        select: { id: true, saldo: true, porcentajeDescuento: true },
      });
      if (!reseller) continue;
      const clientesActivos = await this.prisma.empresa.count({
        where: { resellerId: reseller.id, estado: 'ACTIVO', usaDemo: false },
      });
      const ciclo = this.derivarCiclo(
        empresa.plan.nombre,
        (empresa as any).cicloFacturacion,
      );
      const costo = this.resolveClientCost(
        empresa.plan.nombre,
        Number(empresa.plan.costo),
        Number(reseller.porcentajeDescuento) || 0,
        clientesActivos,
        ciclo,
      );
      const dias = getDiasRestantesLima(empresa.fechaExpiracion);
      const saldo = Number(reseller.saldo);
      const alcanza = saldo >= costo;
      const cuando = dias === 1 ? 'mañana' : `en ${dias} días`;
      await this.notifyResellerUsers(this.prisma, reseller.id, {
        empresaId: empresa.id,
        tipo: alcanza ? 'INFO' : 'WARNING',
        titulo:
          dias === 1
            ? 'Un cliente vence mañana'
            : `Un cliente vence en ${dias} días`,
        mensaje: `El plan de ${empresa.razonSocial} vence ${cuando}. Renuévalo con el botón "Renovar" de tu panel por S/${costo.toFixed(2)} (${ciclo === 'ANUAL' ? 'anual' : 'mensual'}). ${
          alcanza
            ? `Saldo actual: S/${saldo.toFixed(2)}.`
            : `Tu saldo (S/${saldo.toFixed(2)}) NO alcanza: recarga antes de renovar.`
        }`,
      });
      avisos += 1;
    }

    return { avisos };
  }

  /**
   * Conciliación diaria: el saldo de cada reseller debe ser exactamente la suma
   * de sus movimientos APLICADOS (recargas + devoluciones − cobros). Un drift
   * significa cobro sin registro, reembolso perdido o edición directa en BD:
   * se reporta para corregirlo antes de que el reseller lo reclame.
   */
  async conciliarSaldosResellers() {
    const resellers = await this.prisma.reseller.findMany({
      select: { id: true, nombre: true, saldo: true },
    });
    const discrepancias: {
      resellerId: number;
      nombre: string;
      saldo: number;
      ledger: number;
      diferencia: number;
    }[] = [];
    for (const r of resellers) {
      const agg = await this.prisma.resellerMovimiento.aggregate({
        where: { resellerId: r.id, estado: 'APLICADO' },
        _sum: { monto: true },
      });
      const ledger = Number(agg._sum.monto ?? 0);
      const saldo = Number(r.saldo);
      const diferencia = Math.round((saldo - ledger) * 100) / 100;
      if (Math.abs(diferencia) >= 0.01) {
        discrepancias.push({
          resellerId: r.id,
          nombre: r.nombre,
          saldo,
          ledger,
          diferencia,
        });
        console.error(
          `[CONCILIACION] Drift de saldo en reseller ${r.nombre} (id ${r.id}): saldo S/${saldo.toFixed(2)} vs ledger S/${ledger.toFixed(2)} (dif ${diferencia >= 0 ? '+' : ''}${diferencia.toFixed(2)})`,
        );
      }
    }
    return { revisados: resellers.length, discrepancias };
  }

  async getDashboardStats(resellerId: number) {
    const reseller = await this.prisma.reseller.findUnique({
      where: { id: resellerId },
      select: {
        saldo: true,
        preciosPlan: true,
        _count: {
          select: { empresas: true },
        },
      },
    });

    if (!reseller) throw new NotFoundException('Reseller no encontrado');

    // Count suspended vs active clients if needed
    const clientesActivos = await this.prisma.empresa.count({
      where: { resellerId, estado: 'ACTIVO' },
    });

    // Clientes en PRODUCCIÓN (usaDemo:false): base del tier de volumen / descuento.
    // Las cuentas demo NO cuentan para el simulador de precio por cliente.
    const clientesProduccion = await this.prisma.empresa.count({
      where: { resellerId, estado: 'ACTIVO', usaDemo: false },
    });

    const clientesSuspendidos = await this.prisma.empresa.count({
      where: {
        resellerId,
        estado: { in: [EstadoType.INACTIVO, EstadoType.PLACEHOLDER] },
      },
    });

    const totalClientes = await this.prisma.empresa.count({
      where: { resellerId, estado: { not: EstadoType.ELIMINADO } },
    });

    // Resumen de ganancia mensual real (ingreso cobrado − costo plataforma).
    const earnings = await this.buildEarnings(resellerId);

    return {
      saldo: reseller.saldo,
      totalClientes,
      clientesActivos,
      clientesProduccion,
      clientesSuspendidos,
      // Inteligencia de ganancias
      ingresoMensual: earnings.resumen.ingresoMensual,
      costoMensual: earnings.resumen.costoMensual,
      gananciaMensual: earnings.resumen.gananciaMensual,
      margenPct: earnings.resumen.margenPct,
      clientesWhiteLabel: earnings.resumen.clientesWhiteLabel,
      clientesEstandar: earnings.resumen.clientesEstandar,
      preciosPlan: reseller.preciosPlan ?? null,
    };
  }

  /**
   * Guarda el precio de venta que el reseller cobra por plan. Formato:
   * { "Emprendedor": 25, "Negocio": 60, "Corporativo": 120 }. Valores <= 0 o
   * inválidos se descartan.
   */
  async updatePreciosPlan(
    resellerId: number,
    precios: Record<string, unknown>,
  ) {
    const clean: Record<string, number> = {};
    for (const [plan, valor] of Object.entries(precios || {})) {
      const num = Number(valor);
      if (Number.isFinite(num) && num > 0) {
        clean[String(plan).trim()] = Math.round(num * 100) / 100;
      }
    }
    await this.prisma.reseller.update({
      where: { id: resellerId },
      data: { preciosPlan: clean as any },
    });
    return { ok: true, preciosPlan: clean };
  }

  // Núcleo de inteligencia de ganancias del reseller: por cada cliente activo
  // calcula ingreso (precio a cliente, o precio de lista si no se definió),
  // costo (lo que paga a la plataforma) y ganancia. Reutilizado por dashboard
  // y proyección.
  private async buildEarnings(resellerId: number) {
    const reseller = await this.prisma.reseller.findUnique({
      where: { id: resellerId },
      select: {
        porcentajeDescuento: true,
        whiteLabelDesde: true,
        whiteLabelProximoCobro: true,
      },
    });
    if (!reseller) throw new NotFoundException('Reseller no encontrado');

    const descuento = Number(reseller.porcentajeDescuento) || 0;

    const empresas = await this.prisma.empresa.findMany({
      // Solo clientes en PRODUCCIÓN generan ingreso recurrente; los DEMO no pagan
      // y no deben contar en MRR / ingreso / costo / ganancia.
      where: { resellerId, estado: 'ACTIVO', usaDemo: false },
      select: {
        id: true,
        razonSocial: true,
        estado: true,
        fechaExpiracion: true,
        precioClienteFinal: true,
        esWhiteLabel: true,
        logo: true,
        plan: { select: { id: true, nombre: true, costo: true } },
      },
      orderBy: { fechaExpiracion: 'asc' },
    });

    const clientesActivos = empresas.length;

    let ingresoMensual = 0;
    let costoMensual = 0;
    let clientesConPrecio = 0;
    let clientesEstimados = 0;
    let clientesWhiteLabel = 0;

    const clientes = empresas.map((empresa) => {
      const planCosto = Number(empresa.plan.costo);
      const esAnual = esPlanAnual(empresa.plan.nombre);
      // Anual: lo que el reseller pagó por el año (costo del plan con su
      // descuento, igual que la activación) y lo que cobró al cliente, ambos
      // prorrateados a 12 meses para que la proyección mensual sea real.
      const costoPeriodo = esAnual
        ? this.calculatePlanCostWithDiscount(planCosto, descuento)
        : this.resolveClientCost(
            empresa.plan.nombre,
            planCosto,
            descuento,
            clientesActivos,
          );
      const { ingreso: ingresoPeriodo, esEstimado } =
        this.computeIngresoCliente(empresa.precioClienteFinal, planCosto);
      const costo = esAnual ? costoPeriodo / 12 : costoPeriodo;
      const ingreso = esAnual ? ingresoPeriodo / 12 : ingresoPeriodo;
      const ganancia = ingreso - costo;

      ingresoMensual += ingreso;
      costoMensual += costo;
      if (esEstimado) clientesEstimados += 1;
      else clientesConPrecio += 1;
      if (empresa.esWhiteLabel) clientesWhiteLabel += 1;

      return {
        empresaId: empresa.id,
        razonSocial: empresa.razonSocial,
        logo: empresa.logo,
        plan: empresa.plan.nombre,
        esWhiteLabel: empresa.esWhiteLabel,
        fechaExpiracion: empresa.fechaExpiracion,
        precioClienteFinal:
          empresa.precioClienteFinal !== null
            ? Number(empresa.precioClienteFinal)
            : null,
        ingreso: Math.round(ingreso * 100) / 100,
        costo: Math.round(costo * 100) / 100,
        ganancia: Math.round(ganancia * 100) / 100,
        ingresoEsEstimado: esEstimado,
        // Anual prorrateado: el panel lo marca y muestra el total del año.
        esAnual,
        ingresoAnual: esAnual ? Math.round(ingresoPeriodo * 100) / 100 : null,
        costoAnual: esAnual ? Math.round(costoPeriodo * 100) / 100 : null,
      };
    });

    // Cuota mensual de marca blanca: costo del reseller que no cuelga de ningún
    // cliente en particular, por eso va aparte de costoMensual (que sí es la suma
    // de los clientes) pero igual descuenta de la ganancia.
    const costoMarcaBlanca = reseller.whiteLabelDesde
      ? getWhiteLabelFee(clientesActivos)
      : 0;
    // Detalle para el panel del reseller: cuánto, por qué (tramo) y cuándo.
    const tramoActual = WHITE_LABEL_FEE_TIERS.find(
      (t) => clientesActivos < t.menosDe,
    );
    const marcaBlanca = {
      cuota: getWhiteLabelFee(clientesActivos),
      cicloIniciado: Boolean(reseller.whiteLabelDesde),
      desde: reseller.whiteLabelDesde,
      proximoCobro: reseller.whiteLabelProximoCobro,
      clientesProduccion: clientesActivos,
      tramoHasta: tramoActual ? tramoActual.menosDe - 1 : null,
      siguienteCuota: tramoActual
        ? (WHITE_LABEL_FEE_TIERS[WHITE_LABEL_FEE_TIERS.indexOf(tramoActual) + 1]
            ?.monto ?? WHITE_LABEL_FEE_TOPE)
        : null,
    };
    const gananciaMensual = ingresoMensual - costoMensual - costoMarcaBlanca;
    const margenPct =
      ingresoMensual > 0 ? (gananciaMensual / ingresoMensual) * 100 : 0;

    return {
      resumen: {
        clientesActivos,
        ingresoMensual: Math.round(ingresoMensual * 100) / 100,
        costoMensual: Math.round(costoMensual * 100) / 100,
        costoMarcaBlanca,
        marcaBlanca,
        gananciaMensual: Math.round(gananciaMensual * 100) / 100,
        margenPct: Math.round(margenPct * 100) / 100,
        clientesConPrecio,
        clientesEstimados,
        clientesWhiteLabel,
        clientesEstandar: clientesActivos - clientesWhiteLabel,
      },
      clientes,
    };
  }

  // Proyección del próximo mes: ganancia recurrente esperada + renovaciones que
  // vencen en los próximos 30 días (con lo que costará renovar y días restantes).
  async getProyeccion(resellerId: number) {
    const { resumen, clientes } = await this.buildEarnings(resellerId);

    const now = new Date();
    const en30dias = new Date(now);
    en30dias.setDate(en30dias.getDate() + 30);

    const proximasRenovaciones = clientes
      .filter((c) => {
        const fecha = new Date(c.fechaExpiracion);
        return fecha <= en30dias;
      })
      .map((c) => {
        const diasRestantes = getDiasRestantesLima(new Date(c.fechaExpiracion));
        return {
          empresaId: c.empresaId,
          razonSocial: c.razonSocial,
          plan: c.plan,
          esWhiteLabel: c.esWhiteLabel,
          fechaExpiracion: c.fechaExpiracion,
          diasRestantes,
          vencida: diasRestantes < 0,
          costo: c.costo,
          ingreso: c.ingreso,
          ganancia: c.ganancia,
        };
      })
      .sort((a, b) => a.diasRestantes - b.diasRestantes);

    const costoRenovacionesProximas = proximasRenovaciones.reduce(
      (acc, r) => acc + r.costo,
      0,
    );

    return {
      resumen: {
        ...resumen,
        // Proyección del próximo mes = ganancia recurrente actual (asume que la
        // cartera activa se mantiene y renueva).
        ingresoProyectadoProximoMes: resumen.ingresoMensual,
        // Incluye la cuota de marca blanca: es costo recurrente del próximo mes
        // igual que los planes de los clientes (la ganancia ya la descuenta).
        costoProyectadoProximoMes:
          Math.round((resumen.costoMensual + resumen.costoMarcaBlanca) * 100) /
          100,
        gananciaProyectadaProximoMes: resumen.gananciaMensual,
        costoRenovacionesProximas:
          Math.round(costoRenovacionesProximas * 100) / 100,
        clientesPorRenovar: proximasRenovaciones.length,
      },
      clientes,
      proximasRenovaciones,
    };
  }

  async getRenewalMovements(resellerId: number, estado?: string) {
    const where: any = {
      resellerId,
      tipo: 'MENSUALIDAD',
    };

    if (estado && ['APLICADO', 'PENDIENTE', 'RECHAZADO'].includes(estado)) {
      where.estado = estado;
    }

    const movimientos = await this.prisma.resellerMovimiento.findMany({
      where,
      include: {
        empresa: {
          select: {
            id: true,
            razonSocial: true,
            ruc: true,
            fechaExpiracion: true,
            estado: true,
          },
        },
      },
      orderBy: { fecha: 'desc' },
      take: 100,
    });

    const [aplicados, pendientes, rechazados] = await Promise.all([
      this.prisma.resellerMovimiento.count({
        where: { resellerId, tipo: 'MENSUALIDAD', estado: 'APLICADO' },
      }),
      this.prisma.resellerMovimiento.count({
        where: { resellerId, tipo: 'MENSUALIDAD', estado: 'PENDIENTE' },
      }),
      this.prisma.resellerMovimiento.count({
        where: { resellerId, tipo: 'MENSUALIDAD', estado: 'RECHAZADO' },
      }),
    ]);

    return {
      movimientos,
      resumen: {
        aplicados,
        pendientes,
        rechazados,
        total: aplicados + pendientes + rechazados,
      },
    };
  }

  async getEstadoCuenta(
    resellerId: number,
    filtros?: {
      desde?: string;
      hasta?: string;
      tipo?: string;
      estado?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const reseller = await this.prisma.reseller.findUnique({
      where: { id: resellerId },
      select: {
        id: true,
        nombre: true,
        codigo: true,
        saldo: true,
      },
    });

    if (!reseller) throw new NotFoundException('Reseller no encontrado');

    const now = new Date();
    const desdeDate = filtros?.desde
      ? new Date(`${filtros.desde}T00:00:00.000Z`)
      : new Date(now.getFullYear(), now.getMonth(), 1);
    const hastaDate = filtros?.hasta
      ? new Date(`${filtros.hasta}T23:59:59.999Z`)
      : now;
    if (
      Number.isNaN(desdeDate.getTime()) ||
      Number.isNaN(hastaDate.getTime())
    ) {
      throw new BadRequestException('Rango de fechas inválido.');
    }

    const page =
      Number.isFinite(Number(filtros?.page)) && Number(filtros?.page) > 0
        ? Number(filtros?.page)
        : 1;
    const limitRaw =
      Number.isFinite(Number(filtros?.limit)) && Number(filtros?.limit) > 0
        ? Number(filtros?.limit)
        : 50;
    const limit = Math.min(limitRaw, 200);
    const skip = (page - 1) * limit;

    const allowedTypes = new Set([
      'RECARGA',
      'ACTIVACION',
      'MENSUALIDAD',
      'MARCA_BLANCA',
      'DEVOLUCION',
    ]);
    const allowedStatus = new Set(['APLICADO', 'PENDIENTE', 'RECHAZADO']);
    const tipo = String(filtros?.tipo || '').toUpperCase();
    const estado = String(filtros?.estado || '').toUpperCase();

    const whereMov: Prisma.ResellerMovimientoWhereInput = {
      resellerId,
      fecha: {
        gte: desdeDate,
        lte: hastaDate,
      },
    };

    if (tipo && allowedTypes.has(tipo)) whereMov.tipo = tipo;
    if (estado && allowedStatus.has(estado)) whereMov.estado = estado;

    const [movimientos, totalMovimientos, recargas, resumenRaw] =
      await Promise.all([
        this.prisma.resellerMovimiento.findMany({
          where: whereMov,
          include: {
            empresa: {
              select: {
                id: true,
                ruc: true,
                razonSocial: true,
                estado: true,
                plan: {
                  select: {
                    id: true,
                    nombre: true,
                  },
                },
              },
            },
          },
          orderBy: { fecha: 'desc' },
          skip,
          take: limit,
        }),
        this.prisma.resellerMovimiento.count({ where: whereMov }),
        this.prisma.resellerRecarga.findMany({
          where: {
            resellerId,
            fecha: {
              gte: desdeDate,
              lte: hastaDate,
            },
          },
          orderBy: { fecha: 'desc' },
          take: 200,
        }),
        this.prisma.resellerMovimiento.groupBy({
          by: ['tipo', 'estado'],
          where: {
            resellerId,
            fecha: {
              gte: desdeDate,
              lte: hastaDate,
            },
          },
          _sum: {
            monto: true,
          },
          _count: {
            _all: true,
          },
        }),
      ]);

    const resumen = {
      recargas: {
        total: 0,
        cantidad: 0,
      },
      activaciones: {
        cobrado: 0,
        cantidad: 0,
      },
      mensualidades: {
        cobrado: 0,
        aplicadas: 0,
        pendientes: 0,
        rechazadas: 0,
      },
      marcaBlanca: {
        cobrado: 0,
        aplicadas: 0,
        pendientes: 0,
        rechazadas: 0,
      },
      devoluciones: {
        total: 0,
        cantidad: 0,
      },
    };

    for (const row of resumenRaw) {
      const sum = Number(row._sum.monto || 0);
      const count = Number(row._count._all || 0);
      if (row.tipo === 'RECARGA') {
        resumen.recargas.total += sum;
        resumen.recargas.cantidad += count;
      }
      if (row.tipo === 'ACTIVACION') {
        resumen.activaciones.cobrado += Math.abs(sum);
        resumen.activaciones.cantidad += count;
      }
      if (row.tipo === 'MENSUALIDAD') {
        if (row.estado === 'APLICADO') {
          resumen.mensualidades.cobrado += Math.abs(sum);
          resumen.mensualidades.aplicadas += count;
        } else if (row.estado === 'PENDIENTE') {
          resumen.mensualidades.pendientes += count;
        } else if (row.estado === 'RECHAZADO') {
          resumen.mensualidades.rechazadas += count;
        }
      }
      if (row.tipo === 'MARCA_BLANCA') {
        if (row.estado === 'APLICADO') {
          resumen.marcaBlanca.cobrado += Math.abs(sum);
          resumen.marcaBlanca.aplicadas += count;
        } else if (row.estado === 'PENDIENTE') {
          resumen.marcaBlanca.pendientes += count;
        } else if (row.estado === 'RECHAZADO') {
          resumen.marcaBlanca.rechazadas += count;
        }
      }
      if (row.tipo === 'DEVOLUCION') {
        resumen.devoluciones.total += sum;
        resumen.devoluciones.cantidad += count;
      }
    }

    const totalCobrado =
      resumen.activaciones.cobrado +
      resumen.mensualidades.cobrado +
      resumen.marcaBlanca.cobrado;
    const flujoNeto =
      resumen.recargas.total + resumen.devoluciones.total - totalCobrado;

    return {
      reseller: {
        id: reseller.id,
        nombre: reseller.nombre,
        codigo: reseller.codigo,
        saldoActual: Number(reseller.saldo),
      },
      periodo: {
        desde: desdeDate,
        hasta: hastaDate,
      },
      resumen: {
        ...resumen,
        totalCobrado,
        flujoNeto,
      },
      paginacion: {
        page,
        limit,
        total: totalMovimientos,
        totalPages: Math.max(1, Math.ceil(totalMovimientos / limit)),
      },
      movimientos: movimientos.map((mov) => ({
        id: mov.id,
        tipo: mov.tipo,
        estado: mov.estado,
        monto: Number(mov.monto),
        fecha: mov.fecha,
        intento: mov.intento,
        motivo: mov.motivo,
        descripcion: mov.descripcion,
        empresa: mov.empresa,
      })),
      recargas: recargas.map((recarga) => ({
        id: recarga.id,
        fecha: recarga.fecha,
        monto: Number(recarga.monto),
        medioPago: recarga.medioPago,
        referencia: recarga.referencia,
        observacion: recarga.observacion,
      })),
    };
  }

  async getClientDetails(resellerId: number, empresaId: number) {
    // Verify ownership
    const empresa = await this.prisma.empresa.findFirst({
      where: { id: empresaId, resellerId },
      include: {
        plan: true,
        usuarios: {
          where: { rol: 'ADMIN_EMPRESA' },
          take: 1,
        },
      },
    });

    if (!empresa)
      throw new NotFoundException(
        'Cliente no encontrado o no pertenece a este distribuidor',
      );

    return empresa;
  }

  async toggleClientStatus(
    resellerId: number,
    empresaId: number,
    nuevoEstado: 'ACTIVO' | 'INACTIVO',
  ) {
    const empresa = await this.prisma.empresa.findFirst({
      where: { id: empresaId, resellerId },
    });

    if (!empresa) throw new NotFoundException('Cliente no encontrado');

    // No permitir reactivar (→ ACTIVO) un cliente cuya suscripción ya venció:
    // el estado y la fecha de vencimiento deben quedar alineados. Reactivar sin
    // renovar dejaba "vivo" (tienda, dashboards) a un cliente impago sin cobro.
    if (nuevoEstado === 'ACTIVO' && empresa.fechaExpiracion < new Date()) {
      throw new BadRequestException(
        'No puedes reactivar un cliente vencido. Renueva su suscripción primero.',
      );
    }

    return this.prisma.empresa.update({
      where: { id: empresaId },
      data: {
        estado: nuevoEstado as EstadoType,
        // Suspensión manual = el reseller no quiere seguir pagando este cliente:
        // el cron de renovaciones no debe cobrarlo ni reactivarlo. Al reactivar
        // manualmente, vuelve al ciclo normal de renovación.
        renovacionAutomatica: nuevoEstado === 'ACTIVO',
      },
    });
  }

  async deleteDemoClient(resellerId: number, empresaId: number) {
    const empresa = await this.prisma.empresa.findFirst({
      where: { id: empresaId, resellerId },
      select: {
        id: true,
        razonSocial: true,
        usaDemo: true,
        estado: true,
      },
    });

    if (!empresa || empresa.estado === EstadoType.ELIMINADO) {
      throw new NotFoundException('Cliente no encontrado');
    }

    if (!empresa.usaDemo) {
      throw new BadRequestException(
        'Solo puedes eliminar clientes en modo demo. En producción usa inactivar/suspender.',
      );
    }

    return this.prisma.empresa.update({
      where: { id: empresaId },
      data: {
        estado: EstadoType.ELIMINADO,
        usuarios: {
          updateMany: {
            where: {},
            data: { estado: EstadoType.INACTIVO },
          },
        },
      },
      select: {
        id: true,
        razonSocial: true,
        estado: true,
        usaDemo: true,
      },
    });
  }

  async updateClientConfig(
    resellerId: number,
    empresaId: number,
    data: {
      billingProvider?: 'QPSE' | 'APISUNAT' | 'JAMBLE';
      billingApiBaseUrl?: string | null;
      billingApiDemoBaseUrl?: string | null;
      billingApiToken?: string | null;
      billingApiUser?: string | null;
      billingApiPassword?: string | null;
      providerId?: string | null;
      providerToken?: string | null;
      usuarioPse?: string | null;
      contrasenaPse?: string | null;
      adminNombre?: string;
      adminEmail?: string;
      adminCelular?: string;
      adminPassword?: string;
      usaDemo?: boolean;
    },
  ) {
    const empresa = await this.prisma.empresa.findFirst({
      where: { id: empresaId, resellerId },
      include: {
        plan: { select: { nombre: true, costo: true } },
        usuarios: {
          where: { rol: 'ADMIN_EMPRESA' },
          take: 1,
        },
      },
    });

    if (!empresa) {
      throw new NotFoundException(
        'Cliente no encontrado o no pertenece a este distribuidor',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const updateEmpresa: Prisma.EmpresaUpdateInput = {};

      // Cobro al pasar de DEMO a PRODUCCIÓN desde la pantalla de Configuración.
      // Paridad con updateClient/updateClientAmbiente: CUALQUIER ruta que active
      // producción debe cobrar la activación al saldo del reseller. Sin esto, el
      // reseller pasaba clientes a producción real (SUNAT) sin pagar.
      const pasaAProduccion =
        empresa.usaDemo === true && data.usaDemo === false;
      if (pasaAProduccion) {
        if (!empresa.plan)
          throw new BadRequestException('El cliente no tiene un plan válido.');
        await this.cobrarActivacionCliente(tx, resellerId, {
          razonSocial: empresa.razonSocial,
          plan: empresa.plan,
        });
        const cicloEmpresa = this.derivarCiclo(
          empresa.plan.nombre,
          (empresa as any).cicloFacturacion,
        );
        const { fechaActivacion, fechaExpiracion } =
          this.calcularFechasProduccion(cicloEmpresa);
        updateEmpresa.fechaActivacion = fechaActivacion;
        updateEmpresa.fechaExpiracion = fechaExpiracion;
        (updateEmpresa as any).cicloFacturacion = cicloEmpresa;
      }

      if (data.billingProvider !== undefined) {
        const provider = String(data.billingProvider || '').toUpperCase();
        if (!['QPSE', 'APISUNAT', 'JAMBLE'].includes(provider)) {
          throw new BadRequestException('billingProvider inválido.');
        }
        updateEmpresa.billingProvider = provider as any;
        if (provider === 'APISUNAT') {
          updateEmpresa.usaDemo = true;
        }
      }

      if (data.billingApiBaseUrl !== undefined)
        updateEmpresa.billingApiBaseUrl = data.billingApiBaseUrl || null;
      if (data.billingApiDemoBaseUrl !== undefined)
        updateEmpresa.billingApiDemoBaseUrl =
          data.billingApiDemoBaseUrl || null;
      if (data.billingApiToken !== undefined)
        updateEmpresa.billingApiToken = data.billingApiToken || null;
      if (data.billingApiUser !== undefined)
        updateEmpresa.billingApiUser = data.billingApiUser || null;
      if (data.billingApiPassword !== undefined)
        updateEmpresa.billingApiPassword = guardarSecreto(data.billingApiPassword) || null;
      if (data.providerId !== undefined)
        updateEmpresa.providerId = data.providerId || null;
      if (data.providerToken !== undefined)
        updateEmpresa.providerToken = guardarSecreto(data.providerToken) || null;
      if (data.usuarioPse !== undefined)
        updateEmpresa.usuarioPse = data.usuarioPse || null;
      if (data.contrasenaPse !== undefined)
        updateEmpresa.contrasenaPse = guardarSecreto(data.contrasenaPse) || null;
      if (data.usaDemo !== undefined)
        updateEmpresa.usaDemo = Boolean(data.usaDemo);

      const updatedEmpresa = Object.keys(updateEmpresa).length
        ? await tx.empresa.update({
            where: { id: empresaId },
            data: updateEmpresa,
          })
        : empresa;

      const admin = empresa.usuarios?.[0];
      if (
        admin &&
        (data.adminNombre !== undefined ||
          data.adminEmail !== undefined ||
          data.adminCelular !== undefined ||
          data.adminPassword)
      ) {
        const updateAdmin: Prisma.UsuarioUpdateInput = {};
        if (data.adminNombre !== undefined)
          updateAdmin.nombre = data.adminNombre;
        if (data.adminEmail !== undefined) updateAdmin.email = data.adminEmail;
        if (data.adminCelular !== undefined)
          updateAdmin.celular = data.adminCelular;
        if (data.adminPassword) {
          updateAdmin.password = await bcrypt.hash(data.adminPassword, 10);
          // Clave nueva puesta por otro: las sesiones abiertas dejan de valer.
          updateAdmin.sesionVersion = { increment: 1 };
        }

        await tx.usuario.update({
          where: { id: admin.id },
          data: updateAdmin,
        });
      }

      const finalProvider = resolveBillingProvider(updatedEmpresa as any);
      if (
        finalProvider === 'APISUNAT' &&
        (!updatedEmpresa.providerId || !updatedEmpresa.providerToken)
      ) {
        throw new BadRequestException(
          'APISUNAT requiere providerId y providerToken.',
        );
      }
      if (
        finalProvider === 'QPSE' &&
        (!updatedEmpresa.usuarioPse || !updatedEmpresa.contrasenaPse)
      ) {
        throw new BadRequestException(
          'QPSE requiere usuarioPse y contrasenaPse.',
        );
      }
      if (
        finalProvider === 'JAMBLE' &&
        (!(updatedEmpresa.usaDemo
          ? updatedEmpresa.billingApiDemoBaseUrl ||
            updatedEmpresa.billingApiBaseUrl
          : updatedEmpresa.billingApiBaseUrl) ||
          (!updatedEmpresa.billingApiToken &&
            !(
              updatedEmpresa.billingApiUser && updatedEmpresa.billingApiPassword
            )))
      ) {
        throw new BadRequestException(
          'JAMBLE requiere URL API del entorno seleccionado y token o usuario/clave.',
        );
      }

      return tx.empresa.findUnique({
        where: { id: empresaId },
        include: {
          plan: true,
          usuarios: {
            where: { rol: 'ADMIN_EMPRESA' },
            take: 1,
            select: { id: true, nombre: true, email: true, celular: true },
          },
        },
      });
    });
  }

  async updateClient(
    resellerId: number,
    empresaId: number,
    data: {
      planId?: number;
      ruc?: string;
      telefono?: string;
      razonSocial?: string;
      adminEmail?: string;
      adminPassword?: string;
      nombreComercial?: string;
      direccion?: string;
      logo?: string | null;
      departamento?: string;
      provincia?: string;
      distrito?: string;
      ubigeo?: string | string[];
      rubroId?: number | null;
      usaCodigoBarrasManual?: boolean;
      usaDemo?: boolean;
      precioClienteFinal?: number | string | null;
      esWhiteLabel?: boolean;
    },
  ) {
    const empresa = await this.prisma.empresa.findFirst({
      where: { id: empresaId, resellerId },
      include: {
        plan: true,
        usuarios: { where: { rol: 'ADMIN_EMPRESA' }, take: 1 },
      },
    });
    if (!empresa)
      throw new NotFoundException(
        'Cliente no encontrado o no pertenece a este distribuidor',
      );
    await this.exigirLogoDelCliente(
      resellerId,
      data.logo,
      empresa.id,
      empresa.logo,
    );

    return this.prisma.$transaction(async (tx) => {
      const updateEmpresa: Prisma.EmpresaUpdateInput = {};
      // Si hay cambio de plan, guardamos el nuevo (nombre/costo) para cobrar el
      // diferencial prorrateado cuando el cliente ya está en producción (#3).
      let nuevoPlanUpgrade: { nombre: string; costo: Prisma.Decimal } | null =
        null;
      if (data.planId !== undefined) {
        const planId = Number(data.planId);
        if (!Number.isInteger(planId) || planId <= 0)
          throw new BadRequestException('Plan inválido.');
        if (planId !== empresa.planId) {
          const plan = await tx.plan.findUnique({
            where: { id: planId },
            select: { id: true, nombre: true, costo: true },
          });
          if (!plan)
            throw new BadRequestException('El plan seleccionado no existe.');
          (updateEmpresa as any).planId = planId;
          nuevoPlanUpgrade = { nombre: plan.nombre, costo: plan.costo };
        }
      }
      if (data.razonSocial !== undefined)
        updateEmpresa.razonSocial = data.razonSocial;
      if (data.nombreComercial !== undefined)
        updateEmpresa.nombreComercial = data.nombreComercial || null;
      if (data.direccion !== undefined)
        updateEmpresa.direccion = data.direccion || '-';
      if (data.logo !== undefined) updateEmpresa.logo = data.logo || null;
      if (data.departamento !== undefined)
        updateEmpresa.departamento = data.departamento || null;
      if (data.provincia !== undefined)
        updateEmpresa.provincia = data.provincia || null;
      if (data.distrito !== undefined)
        updateEmpresa.distrito = data.distrito || null;
      if (data.ubigeo !== undefined) {
        const inputUbigeo = this.normalizeUbigeo(data.ubigeo);
        updateEmpresa.ubigeo = inputUbigeo;
        if (inputUbigeo) {
          const ubigeo = await tx.ubigeo.findUnique({
            where: { codigo: inputUbigeo },
            select: { codigo: true },
          });
          if (!ubigeo)
            throw new BadRequestException('El ubigeo seleccionado no existe.');
        }
        (updateEmpresa as any).empresaUbigeo = inputUbigeo || null;
      }
      if (data.rubroId !== undefined) {
        const rubroId =
          data.rubroId === null ||
          data.rubroId === undefined ||
          data.rubroId === 0
            ? null
            : Number(data.rubroId);
        if (rubroId !== null && (!Number.isInteger(rubroId) || rubroId <= 0))
          throw new BadRequestException('Rubro inválido.');
        if (rubroId !== null) {
          const rubro = await tx.rubro.findUnique({
            where: { id: rubroId },
            select: { id: true },
          });
          if (!rubro)
            throw new BadRequestException('El rubro seleccionado no existe.');
        }
        (updateEmpresa as any).rubroId = rubroId;
      }
      if (data.usaCodigoBarrasManual !== undefined)
        updateEmpresa.usaCodigoBarrasManual = Boolean(
          data.usaCodigoBarrasManual,
        );
      if (data.usaDemo !== undefined)
        updateEmpresa.usaDemo = Boolean(data.usaDemo);
      if (data.precioClienteFinal !== undefined)
        (updateEmpresa as any).precioClienteFinal =
          this.normalizePrecioClienteFinal(data.precioClienteFinal);
      if (data.esWhiteLabel !== undefined)
        (updateEmpresa as any).esWhiteLabel = Boolean(data.esWhiteLabel);
      if (data.telefono !== undefined)
        updateEmpresa.whatsappTienda = data.telefono;

      // Cambio de RUC (p. ej. el RUC anterior ya estaba registrado en QPSE).
      // Valida 11 dígitos + unicidad y limpia las credenciales QPSE (atadas al
      // RUC anterior) para poder re-aprovisionar con el nuevo RUC.
      if (data.ruc !== undefined) {
        const nuevoRuc = String(data.ruc || '').replace(/\D/g, '');
        if (nuevoRuc && nuevoRuc !== empresa.ruc) {
          if (nuevoRuc.length !== 11)
            throw new BadRequestException('El RUC debe tener 11 dígitos.');
          const dup = await tx.empresa.findFirst({
            where: { ruc: nuevoRuc, id: { not: empresaId } },
            select: { id: true },
          });
          if (dup)
            throw new BadRequestException(
              'Ya existe otra empresa con ese RUC.',
            );
          updateEmpresa.ruc = nuevoRuc;
          (updateEmpresa as any).usuarioPse = null;
          (updateEmpresa as any).contrasenaPse = null;
          (updateEmpresa as any).qpseExternalId = null;
        }
      }

      // Cobro al pasar de DEMO a PRODUCCIÓN desde el modal de edición.
      const pasaAProduccion =
        empresa.usaDemo === true && data.usaDemo === false;
      if (pasaAProduccion) {
        const planEfectivoId = (updateEmpresa as any).planId ?? empresa.planId;
        const planEfectivo = await tx.plan.findUnique({
          where: { id: planEfectivoId },
          select: { nombre: true, costo: true },
        });
        if (!planEfectivo)
          throw new BadRequestException('El cliente no tiene un plan válido.');
        await this.cobrarActivacionCliente(tx, resellerId, {
          razonSocial: empresa.razonSocial,
          plan: planEfectivo,
        });
        const cicloEmpresa = this.derivarCiclo(
          planEfectivo.nombre,
          (empresa as any).cicloFacturacion,
        );
        const { fechaActivacion, fechaExpiracion } =
          this.calcularFechasProduccion(cicloEmpresa);
        updateEmpresa.fechaActivacion = fechaActivacion;
        updateEmpresa.fechaExpiracion = fechaExpiracion;
        (updateEmpresa as any).cicloFacturacion = cicloEmpresa;
      }

      // #3 — Upgrade de plan en un cliente que YA está en producción: cobrar la
      // diferencia prorrateada por los días que quedan del ciclo. Sin esto, subir
      // a un plan más caro salía gratis hasta la siguiente renovación. (El caso
      // demo→producción ya se cobra completo arriba, por eso se excluye.)
      const vaADemo = data.usaDemo === true;
      if (
        nuevoPlanUpgrade &&
        empresa.usaDemo === false &&
        !vaADemo &&
        !pasaAProduccion &&
        empresa.plan
      ) {
        // Ciclo del plan ANTERIOR (para el costo que ya se venía pagando) y del
        // NUEVO (que puede ser distinto — ej. pasar de EMPRENDEDOR a EMPRENDEDOR
        // ANUAL). El prorrateo de días restantes usa el ciclo anterior (es el
        // período en curso); el costo del plan nuevo debe cotizarse con SU
        // propio ciclo, no con el viejo.
        const ciclo = this.derivarCiclo(
          empresa.plan.nombre,
          (empresa as any).cicloFacturacion,
        );
        const cicloNuevo = this.derivarCiclo(nuevoPlanUpgrade.nombre);
        const reseller = await tx.reseller.findUnique({
          where: { id: resellerId },
          select: { saldo: true, porcentajeDescuento: true },
        });
        if (!reseller)
          throw new NotFoundException('Distribuidor no encontrado');
        const descuento = Number(reseller.porcentajeDescuento) || 0;
        const clientesActuales = await tx.empresa.count({
          where: { resellerId, estado: 'ACTIVO', usaDemo: false },
        });
        const costoAnterior = this.resolveClientCost(
          empresa.plan.nombre,
          Number(empresa.plan.costo),
          descuento,
          clientesActuales,
          ciclo,
        );
        const costoNuevo = this.resolveClientCost(
          nuevoPlanUpgrade.nombre,
          Number(nuevoPlanUpgrade.costo),
          descuento,
          clientesActuales,
          cicloNuevo,
        );
        if (cicloNuevo !== ciclo) {
          (updateEmpresa as any).cicloFacturacion = cicloNuevo;
        }
        const diasCiclo = this.getCicloDias(ciclo);
        const diasRestantes = Math.max(
          0,
          Math.ceil(
            (empresa.fechaExpiracion.getTime() - Date.now()) /
              (1000 * 60 * 60 * 24),
          ),
        );
        const delta = costoNuevo - costoAnterior;
        const cargo =
          delta > 0
            ? Math.round(((delta * diasRestantes) / diasCiclo) * 100) / 100
            : 0;
        if (cargo > 0) {
          const cobrado = await tx.reseller.updateMany({
            where: { id: resellerId, saldo: { gte: cargo } },
            data: { saldo: { decrement: cargo } },
          });
          if (cobrado.count !== 1) {
            throw new BadRequestException(
              `Saldo insuficiente para el cambio de plan: la diferencia prorrateada es S/${cargo.toFixed(2)} y tienes S/${Number(reseller.saldo).toFixed(2)}.`,
            );
          }
          await tx.resellerMovimiento.create({
            data: {
              resellerId,
              empresaId,
              tipo: 'UPGRADE',
              monto: -cargo,
              descripcion: `Upgrade de plan: ${empresa.plan.nombre} → ${nuevoPlanUpgrade.nombre} (${empresa.razonSocial}). Prorrateo ${diasRestantes}/${diasCiclo} días.`,
            },
          });
        }
      }

      if (Object.keys(updateEmpresa).length) {
        await tx.empresa.update({
          where: { id: empresaId },
          data: updateEmpresa,
        });
      }

      const admin = empresa.usuarios?.[0];
      if (admin) {
        const updateAdmin: Prisma.UsuarioUpdateInput = {};
        if (data.adminEmail !== undefined) updateAdmin.email = data.adminEmail;
        if (data.telefono !== undefined) updateAdmin.celular = data.telefono;
        if (data.adminPassword) {
          updateAdmin.password = await bcrypt.hash(data.adminPassword, 10);
          // Clave nueva puesta por otro: las sesiones abiertas dejan de valer.
          updateAdmin.sesionVersion = { increment: 1 };
        }
        if (Object.keys(updateAdmin).length) {
          await tx.usuario.update({
            where: { id: admin.id },
            data: updateAdmin,
          });
        }
      }

      return tx.empresa.findUnique({
        where: { id: empresaId },
        include: {
          plan: true,
          rubro: true,
          usuarios: {
            where: { rol: 'ADMIN_EMPRESA' },
            take: 1,
            select: { id: true, nombre: true, email: true, celular: true },
          },
        },
      });
    });
  }

  async updateClientAmbiente(
    resellerId: number,
    empresaId: number,
    usaDemo: boolean,
  ) {
    const empresa = await this.prisma.empresa.findFirst({
      where: { id: empresaId, resellerId },
      include: { plan: true },
    });
    if (!empresa)
      throw new NotFoundException(
        'Cliente no encontrado o no pertenece a este distribuidor',
      );

    // Al pasar de DEMO a PRODUCCIÓN se cobra la activación al saldo del reseller.
    const pasaAProduccion =
      empresa.usaDemo === true && Boolean(usaDemo) === false;

    return this.prisma.$transaction(async (tx) => {
      const updateEmpresa: Prisma.EmpresaUpdateInput = {
        usaDemo: Boolean(usaDemo),
      };
      if (pasaAProduccion) {
        if (!empresa.plan)
          throw new BadRequestException(
            'El cliente no tiene un plan asignado.',
          );
        await this.cobrarActivacionCliente(tx, resellerId, empresa as any);
        const cicloEmpresa = this.derivarCiclo(
          empresa.plan.nombre,
          (empresa as any).cicloFacturacion,
        );
        const { fechaActivacion, fechaExpiracion } =
          this.calcularFechasProduccion(cicloEmpresa);
        updateEmpresa.fechaActivacion = fechaActivacion;
        updateEmpresa.fechaExpiracion = fechaExpiracion;
        (updateEmpresa as any).cicloFacturacion = cicloEmpresa;
      }
      return tx.empresa.update({
        where: { id: empresaId },
        data: updateEmpresa,
        select: { id: true, ruc: true, razonSocial: true, usaDemo: true },
      });
    });
  }

  async getClientSeries(resellerId: number, empresaId: number) {
    const empresa = await this.prisma.empresa.findFirst({
      where: { id: empresaId, resellerId },
      select: { id: true },
    });
    if (!empresa)
      throw new NotFoundException(
        'Cliente no encontrado o no pertenece a este distribuidor',
      );

    return this.prisma.empresaSerie.findMany({
      where: { empresaId },
      orderBy: [{ tipoDoc: 'asc' }, { serie: 'asc' }],
    });
  }

  async upsertClientSeries(
    resellerId: number,
    empresaId: number,
    series: Array<{
      tipoDoc: string;
      serie: string;
      correlativo?: number;
      activo?: boolean;
    }>,
  ) {
    const empresa = await this.prisma.empresa.findFirst({
      where: { id: empresaId, resellerId },
      select: { id: true },
    });
    if (!empresa)
      throw new NotFoundException(
        'Cliente no encontrado o no pertenece a este distribuidor',
      );

    const validTipos = new Set([
      '01',
      '03',
      '07',
      '08',
      'TICKET',
      'NV',
      'RH',
      'CP',
      'NP',
      'OT',
      'COT',
    ]);
    const cleanSeries = series
      .map((item) => ({
        tipoDoc: String(item.tipoDoc || '')
          .trim()
          .toUpperCase(),
        serie: String(item.serie || '')
          .trim()
          .toUpperCase(),
        correlativo: Math.max(1, Number(item.correlativo || 1)),
        activo: item.activo !== false,
      }))
      .filter((item) => validTipos.has(item.tipoDoc) && item.serie.length >= 2);

    if (!cleanSeries.length)
      throw new BadRequestException('Debes enviar al menos una serie válida.');

    await this.prisma.$transaction(async (tx) => {
      await tx.empresaSerie.deleteMany({ where: { empresaId } });
      await tx.empresaSerie.createMany({
        data: cleanSeries.map((s) => ({ empresaId, ...s })),
      });
    });

    return this.getClientSeries(resellerId, empresaId);
  }
}
