import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { EnvioRetencionService } from './envio-retencion.service';
import { PuntosTiendaService } from '../puntos/puntos-tienda.service';
import { demasiados, Limitador, QUINCE_MIN } from './limitador';
import {
  destinoDe,
  emitirSesion,
  enmascararDestino,
  evaluarCodigo,
  generarCodigo,
  hashCodigo,
  hashIp,
  leerSesion,
  normalizarCelularPe,
  normalizarEmail,
  OTP_INTENTOS,
  OTP_MINUTOS,
  OTP_POR_DESTINO_15MIN,
  OTP_POR_DESTINO_DIA,
  OTP_POR_IP_15MIN,
  type Canal,
} from './retencion.util';
import { tiendaDeSlug, urlTienda, type TiendaRetencion } from './tienda-de-slug';
import { funcionesDeEmpresa } from '../funciones-tienda';
import type { ActualizarPerfilDto, GuardarDireccionDto } from './dto/retencion.dto';

/** Fallo del código: el checkout lo reconoce por `error` (CodigoIncorrecto, CodigoVencido…). */
export class CodigoAccesoException extends BadRequestException {
  constructor(motivo: 'Incorrecto' | 'Vencido' | 'Agotado' | 'SinCodigo', mensaje: string) {
    super(mensaje);
    this.name = `Codigo${motivo}`;
  }
}

/** Fallos de verificación por IP antes de frenarla (todas las tiendas). */
const VERIFICAR_POR_IP_15MIN = 20;
const MAX_DIRECCIONES = 10;

type ClienteFila = Prisma.ClienteTiendaGetPayload<{ include: { direcciones: true } }>;

export interface ClienteAutenticado {
  id: number;
  empresaId: number;
}

/**
 * Cuenta del comprador de UNA tienda, sin contraseña: entra con un código de
 * un solo uso que le llega por el WhatsApp del negocio o por correo.
 *
 * Seguridad:
 *  - El código: 6 dígitos (randomInt), vence en 10 min, 5 intentos, un solo
 *    uso; en la base va su HMAC atado al id de la fila. Pedir uno nuevo
 *    invalida los anteriores del mismo destino.
 *  - Límites: por destino en la base (3 cada 15 min, 8 por día: nadie usa la
 *    tienda para llenarle el WhatsApp a otro) y por IP real en memoria
 *    (10 pedidos y 20 fallos cada 15 min).
 *  - La sesión es un token propio (`ct1.…`), firmado con una clave derivada
 *    distinta de la del personal y con la tienda adentro: no abre nada del
 *    panel ni sirve en otra tienda. `sesionVersion` permite revocarlas.
 *  - Mis pedidos: solo los hechos con la cuenta o con un celular/correo que
 *    la persona VERIFICÓ con un código. El documento no da acceso (nadie lo
 *    verifica: cualquiera podría escribir el DNI de otro).
 */
@Injectable()
export class CuentaClienteService {
  private readonly logger = new Logger(CuentaClienteService.name);
  readonly limitador = new Limitador();

  constructor(
    private readonly prisma: PrismaService,
    private readonly envio: EnvioRetencionService,
  ) {}

  // Puntos de fidelidad (tienda/puntos): perezoso para no tocar la inyección.
  private puntosInstancia?: PuntosTiendaService;
  private get puntos(): PuntosTiendaService {
    this.puntosInstancia ??= new PuntosTiendaService(this.prisma);
    return this.puntosInstancia;
  }

  // ── Público ───────────────────────────────────────────────────────────────

  /** Qué puede ofrecer la tienda: canales del código y si recuerda carritos. */
  async opcionesPublicas(slug: string) {
    const tienda = await tiendaDeSlug(this.prisma, slug);
    const [canales, config] = await Promise.all([
      this.envio.canales(tienda.id),
      this.prisma.configRetencionTienda.findUnique({ where: { empresaId: tienda.id }, select: { carritoActivo: true } }),
    ]);
    const carrito = !!config?.carritoActivo && (canales.whatsapp || canales.email);
    return { cuenta: canales.whatsapp || canales.email, canales, carritoAbandonado: carrito };
  }

  async solicitarCodigo(slug: string, destinoTexto: string, ip: string, ahora = new Date()) {
    const tienda = await tiendaDeSlug(this.prisma, slug);
    const d = destinoDe(destinoTexto);
    if (!d) throw new BadRequestException('Escribe tu celular (9 dígitos) o un correo válido.');
    const canales = await this.envio.canales(tienda.id);
    if (d.canal === 'WHATSAPP' && !canales.whatsapp) {
      throw new BadRequestException(
        canales.email ? 'Esta tienda envía el código por correo. Escribe tu correo.' : 'Esta tienda aún no tiene cuentas de cliente.',
      );
    }
    if (d.canal === 'EMAIL' && !canales.email) {
      throw new BadRequestException(
        canales.whatsapp ? 'Esta tienda envía el código por WhatsApp. Escribe tu celular.' : 'Esta tienda aún no tiene cuentas de cliente.',
      );
    }

    const ipHash = hashIp(ip);
    this.limitador.revisar(`otp-ip:${ipHash}`, OTP_POR_IP_15MIN, 'Pediste varios códigos seguidos. Intenta en unos minutos.');
    const [en15, enDia] = await Promise.all([
      this.prisma.codigoAccesoTienda.count({
        where: { empresaId: tienda.id, destino: d.destino, creadoEn: { gte: new Date(ahora.getTime() - QUINCE_MIN) } },
      }),
      this.prisma.codigoAccesoTienda.count({
        where: { empresaId: tienda.id, destino: d.destino, creadoEn: { gte: new Date(ahora.getTime() - 86400_000) } },
      }),
    ]);
    if (en15 >= OTP_POR_DESTINO_15MIN) throw demasiados('Ya te enviamos varios códigos. Espera 15 minutos o usa el último que recibiste.');
    if (enDia >= OTP_POR_DESTINO_DIA) throw demasiados('Llegaste al máximo de códigos por hoy. Intenta mañana.');
    this.limitador.sumar(`otp-ip:${ipHash}`, QUINCE_MIN);

    // Solo vale el último código: los anteriores se vencen ya.
    await this.prisma.codigoAccesoTienda.updateMany({
      where: { empresaId: tienda.id, destino: d.destino, usadoEn: null, expiraEn: { gt: ahora } },
      data: { expiraEn: ahora },
    });
    const codigo = generarCodigo();
    const fila = await this.prisma.codigoAccesoTienda.create({
      data: {
        empresaId: tienda.id,
        canal: d.canal,
        destino: d.destino,
        codigoHash: 'pendiente',
        expiraEn: new Date(ahora.getTime() + OTP_MINUTOS * 60_000),
        ipHash,
        creadoEn: ahora,
      },
      select: { id: true },
    });
    await this.prisma.codigoAccesoTienda.update({ where: { id: fila.id }, data: { codigoHash: hashCodigo(fila.id, codigo) } });

    const texto =
      `${codigo} es tu código para entrar a tu cuenta de ${tienda.nombre}. Vence en ${OTP_MINUTOS} minutos.\n` +
      'No lo compartas con nadie: la tienda nunca te lo va a pedir.';
    const r = await this.envio.enviar(tienda.id, d.canal, d.destino, {
      texto,
      asunto: `${codigo} es tu código de ${tienda.nombre}`,
      tienda: tienda.nombre,
    });
    if (!r.success) {
      // No llegó: no cuenta para el límite del destino ni se puede usar.
      await this.prisma.codigoAccesoTienda.delete({ where: { id: fila.id } }).catch(() => undefined);
      this.logger.warn(`Código de acceso empresa ${tienda.id} (${d.canal}) no salió: ${r.error}`);
      throw new ServiceUnavailableException('No pudimos enviarte el código. Intenta en unos minutos.');
    }
    return { enviado: true, canal: d.canal, destino: enmascararDestino(d.canal, d.destino), venceEnSeg: OTP_MINUTOS * 60 };
  }

  async verificarCodigo(slug: string, destinoTexto: string, codigo: string, ip: string, ahora = new Date()) {
    const tienda = await tiendaDeSlug(this.prisma, slug);
    const ipHash = hashIp(ip);
    const claveIp = `otp-fallo:${ipHash}`;
    this.limitador.revisar(claveIp, VERIFICAR_POR_IP_15MIN, 'Demasiados intentos. Intenta en unos minutos.');
    const d = destinoDe(destinoTexto);
    if (!d) throw new BadRequestException('Escribe tu celular (9 dígitos) o un correo válido.');

    const fila = await this.prisma.codigoAccesoTienda.findFirst({
      where: { empresaId: tienda.id, destino: d.destino, usadoEn: null },
      orderBy: { id: 'desc' },
      select: { id: true, codigoHash: true, intentos: true, expiraEn: true, usadoEn: true },
    });
    if (!fila) {
      this.limitador.sumar(claveIp, QUINCE_MIN);
      throw new CodigoAccesoException('SinCodigo', 'Pide un código primero.');
    }
    const motivo = evaluarCodigo(fila, codigo, ahora);
    if (motivo === 'VENCIDO') throw new CodigoAccesoException('Vencido', 'El código venció. Pide uno nuevo.');
    if (motivo === 'AGOTADO' || motivo === 'USADO') throw new CodigoAccesoException('Agotado', 'Ese código ya no sirve. Pide uno nuevo.');
    if (motivo === 'INCORRECTO') {
      this.limitador.sumar(claveIp, QUINCE_MIN);
      // Atómico: dos intentos a la vez no se saltan el tope.
      await this.prisma.codigoAccesoTienda.updateMany({
        where: { id: fila.id, intentos: { lt: OTP_INTENTOS } },
        data: { intentos: { increment: 1 } },
      });
      const quedan = Math.max(0, OTP_INTENTOS - fila.intentos - 1);
      if (quedan === 0) throw new CodigoAccesoException('Agotado', 'Código incorrecto. Ya no quedan intentos: pide uno nuevo.');
      throw new CodigoAccesoException('Incorrecto', `Código incorrecto. Te quedan ${quedan} ${quedan === 1 ? 'intento' : 'intentos'}.`);
    }
    // Se gasta antes de abrir la sesión: si dos pestañas lo mandan a la vez, solo una entra.
    const { count } = await this.prisma.codigoAccesoTienda.updateMany({
      where: { id: fila.id, usadoEn: null, intentos: { lt: OTP_INTENTOS }, expiraEn: { gt: ahora } },
      data: { usadoEn: ahora },
    });
    if (count !== 1) throw new CodigoAccesoException('Agotado', 'Ese código ya no sirve. Pide uno nuevo.');

    const cliente = await this.clienteVerificado(tienda.id, d.canal, d.destino, ahora);
    // Puntos de bienvenida del programa de fidelidad (una sola vez por cuenta).
    await this.puntos.darBienvenida(tienda.id, cliente.id).catch(() => undefined);
    return {
      token: emitirSesion(tienda.id, cliente.id, cliente.sesionVersion, ahora),
      cliente: this.perfilPublico(cliente),
    };
  }

  /** Crea la cuenta la primera vez (entrar = registrarse) y marca el dato como verificado. */
  private async clienteVerificado(empresaId: number, canal: Canal, destino: string, ahora: Date) {
    const where =
      canal === 'WHATSAPP'
        ? { empresaId_celular: { empresaId, celular: destino } }
        : { empresaId_email: { empresaId, email: destino } };
    const verificado = canal === 'WHATSAPP' ? { celularVerificadoEn: ahora } : { emailVerificadoEn: ahora };
    try {
      return await this.prisma.clienteTienda.upsert({
        where,
        create: { empresaId, ...(canal === 'WHATSAPP' ? { celular: destino } : { email: destino }), ...verificado, ultimoAccesoEn: ahora },
        update: { ...verificado, ultimoAccesoEn: ahora },
        include: { direcciones: true },
      });
    } catch (e) {
      // Dos verificaciones a la vez del mismo destino: la otra ya la creó.
      if ((e as { code?: string })?.code !== 'P2002') throw e;
      return this.prisma.clienteTienda.update({ where, data: { ...verificado, ultimoAccesoEn: ahora }, include: { direcciones: true } });
    }
  }

  // ── Sesión ────────────────────────────────────────────────────────────────

  /**
   * Comprador de la sesión, solo si el token es de ESTA tienda y sigue
   * vigente (no se cerró en todos ni se borró la cuenta).
   */
  async autenticar(empresaId: number, token: unknown, ahora = new Date()): Promise<ClienteAutenticado | null> {
    const s = leerSesion(token, ahora);
    if (!s || s.e !== empresaId) return null;
    // Sin la función del plan, la sesión no cuenta: el pedido sale como invitado.
    if (!(await funcionesDeEmpresa(this.prisma, empresaId)).retencion) return null;
    const c = await this.prisma.clienteTienda.findFirst({
      where: { id: s.c, empresaId },
      select: { id: true, empresaId: true, sesionVersion: true },
    });
    if (!c || c.sesionVersion !== s.v) return null;
    return { id: c.id, empresaId: c.empresaId };
  }

  async requerir(slug: string, token: unknown): Promise<{ tienda: TiendaRetencion; cliente: ClienteAutenticado }> {
    const tienda = await tiendaDeSlug(this.prisma, slug);
    const cliente = await this.autenticar(tienda.id, token);
    if (!cliente) throw new UnauthorizedException('Tu sesión terminó. Vuelve a entrar.');
    return { tienda, cliente };
  }

  // ── Mi cuenta ─────────────────────────────────────────────────────────────

  perfilPublico(c: ClienteFila) {
    const direcciones = [...(c.direcciones ?? [])].sort(
      (a, b) => Number(b.predeterminada) - Number(a.predeterminada) || a.id - b.id,
    );
    return {
      id: c.id,
      nombre: c.nombre,
      celular: c.celular,
      celularVerificado: !!c.celularVerificadoEn,
      email: c.email,
      emailVerificado: !!c.emailVerificadoEn,
      documento: c.documento,
      avisosCarrito: c.avisosCarrito,
      puntos: c.puntos ?? 0,
      direcciones: direcciones.map((d) => ({
        id: d.id,
        etiqueta: d.etiqueta,
        direccion: d.direccion,
        referencia: d.referencia,
        predeterminada: d.predeterminada,
      })),
    };
  }

  /** Saldo y movimientos de puntos del comprador con sesión. */
  async misPuntos(slug: string, token: unknown) {
    const { tienda, cliente } = await this.requerir(slug, token);
    return this.puntos.deCliente(tienda.id, cliente.id);
  }

  /** Programa de puntos de la tienda (sin sesión); null si no hay. */
  async programaPuntos(slug: string) {
    const tienda = await tiendaDeSlug(this.prisma, slug);
    return { programa: await this.puntos.programaPublico(tienda.id) };
  }

  async perfil(slug: string, token: unknown) {
    const { cliente } = await this.requerir(slug, token);
    const c = await this.prisma.clienteTienda.findUniqueOrThrow({ where: { id: cliente.id }, include: { direcciones: true } });
    return this.perfilPublico(c);
  }

  async actualizarPerfil(slug: string, token: unknown, dto: ActualizarPerfilDto, ahora = new Date()) {
    const { cliente } = await this.requerir(slug, token);
    const actual = await this.prisma.clienteTienda.findUniqueOrThrow({ where: { id: cliente.id } });
    const data: Prisma.ClienteTiendaUpdateInput = {};
    if (dto.nombre !== undefined) data.nombre = dto.nombre?.trim().slice(0, 120) || null;
    if (dto.documento !== undefined) {
      const doc = String(dto.documento ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
      if (doc && (doc.length < 8 || doc.length > 12)) throw new BadRequestException('El documento debe tener entre 8 y 12 caracteres.');
      data.documento = doc || null;
    }
    if (dto.celular !== undefined) {
      const cel = dto.celular ? normalizarCelularPe(dto.celular) : null;
      if (dto.celular && !cel) throw new BadRequestException('El celular debe tener 9 dígitos y empezar con 9.');
      if (cel !== actual.celular) {
        // Otro celular: hay que volver a verificarlo para que abra pedidos.
        data.celular = cel;
        data.celularVerificadoEn = null;
      }
    }
    if (dto.email !== undefined) {
      const email = dto.email ? normalizarEmail(dto.email) : null;
      if (dto.email && !email) throw new BadRequestException('El correo no es válido.');
      if (email !== actual.email) {
        data.email = email;
        data.emailVerificadoEn = null;
      }
    }
    // La cuenta necesita al menos un dato verificado para poder volver a entrar.
    const quedaCelular = data.celular !== undefined ? data.celular : actual.celular;
    const quedaEmail = data.email !== undefined ? data.email : actual.email;
    const celVerif = data.celularVerificadoEn === null ? null : actual.celularVerificadoEn;
    const mailVerif = data.emailVerificadoEn === null ? null : actual.emailVerificadoEn;
    if (!(quedaCelular && celVerif) && !(quedaEmail && mailVerif)) {
      throw new BadRequestException('No puedes cambiar a la vez el celular y el correo con el que entras.');
    }
    if (dto.avisosCarrito !== undefined && dto.avisosCarrito !== actual.avisosCarrito) {
      data.avisosCarrito = dto.avisosCarrito;
      data.avisosCarritoEn = ahora;
      // Retirar el consentimiento borra los carritos guardados (no queda nada que recordar).
      if (!dto.avisosCarrito) {
        await this.prisma.carritoAbandonadoTienda.deleteMany({
          where: { clienteTiendaId: cliente.id, estado: { in: ['PENDIENTE', 'RECORDADO'] } },
        });
      }
    }
    try {
      const c = await this.prisma.clienteTienda.update({ where: { id: cliente.id }, data, include: { direcciones: true } });
      return this.perfilPublico(c);
    } catch (e) {
      if ((e as { code?: string })?.code === 'P2002') {
        throw new BadRequestException('Ese celular o correo ya está en otra cuenta de esta tienda. Entra con él.');
      }
      throw e;
    }
  }

  async guardarDireccion(slug: string, token: unknown, dto: GuardarDireccionDto, id?: number) {
    const { cliente } = await this.requerir(slug, token);
    const direccion = dto.direccion?.trim();
    if (!direccion || direccion.length < 5) throw new BadRequestException('Escribe la dirección completa.');
    const datos = {
      etiqueta: dto.etiqueta?.trim().slice(0, 40) || null,
      direccion: direccion.slice(0, 300),
      referencia: dto.referencia?.trim().slice(0, 300) || null,
    };
    await this.prisma.$transaction(async (tx) => {
      const total = await tx.direccionClienteTienda.count({ where: { clienteTiendaId: cliente.id } });
      if (id == null && total >= MAX_DIRECCIONES) throw new BadRequestException(`Puedes guardar hasta ${MAX_DIRECCIONES} direcciones.`);
      const predeterminada = dto.predeterminada === true || total === 0;
      if (predeterminada) {
        await tx.direccionClienteTienda.updateMany({ where: { clienteTiendaId: cliente.id }, data: { predeterminada: false } });
      }
      if (id == null) {
        await tx.direccionClienteTienda.create({ data: { ...datos, predeterminada, clienteTiendaId: cliente.id } });
      } else {
        // `clienteTiendaId` en el filtro: nadie edita la dirección de otro.
        const { count } = await tx.direccionClienteTienda.updateMany({
          where: { id, clienteTiendaId: cliente.id },
          data: { ...datos, ...(predeterminada ? { predeterminada: true } : {}) },
        });
        if (!count) throw new NotFoundException('Dirección no encontrada');
      }
    });
    return this.perfil(slug, token);
  }

  async borrarDireccion(slug: string, token: unknown, id: number) {
    const { cliente } = await this.requerir(slug, token);
    const fila = await this.prisma.direccionClienteTienda.findFirst({ where: { id, clienteTiendaId: cliente.id } });
    if (!fila) throw new NotFoundException('Dirección no encontrada');
    await this.prisma.direccionClienteTienda.delete({ where: { id } });
    if (fila.predeterminada) {
      const otra = await this.prisma.direccionClienteTienda.findFirst({ where: { clienteTiendaId: cliente.id }, orderBy: { id: 'asc' } });
      if (otra) await this.prisma.direccionClienteTienda.update({ where: { id: otra.id }, data: { predeterminada: true } });
    }
    return this.perfil(slug, token);
  }

  /**
   * Pedidos de la cuenta: los hechos con ella y los de su celular o correo
   * verificados (pedidos de antes de tener cuenta). Solo lo que el comprador
   * necesita ver: nada de notas internas, vendedor ni pagos.
   */
  async misPedidos(slug: string, token: unknown) {
    const { tienda, cliente } = await this.requerir(slug, token);
    const c = await this.prisma.clienteTienda.findUniqueOrThrow({ where: { id: cliente.id } });
    const ids = await this.idsPedidosDeCliente(tienda.id, c);
    if (!ids.length) return [];
    const pedidos = await this.prisma.pedidoTienda.findMany({
      where: { id: { in: ids }, empresaId: tienda.id },
      orderBy: { creadoEn: 'desc' },
      select: {
        codigoSeguimiento: true,
        creadoEn: true,
        estado: true,
        estadoEntrega: true,
        total: true,
        tipoEntrega: true,
        items: { select: { cantidad: true, producto: { select: { descripcion: true } } }, take: 4 },
        _count: { select: { items: true } },
      },
    });
    return pedidos.map((p) => ({
      codigoSeguimiento: p.codigoSeguimiento,
      creadoEn: p.creadoEn,
      estado: p.estado,
      estadoEntrega: p.estadoEntrega,
      total: Number(p.total),
      tipoEntrega: p.tipoEntrega,
      productos: p.items.map((i) => ({ descripcion: i.producto?.descripcion ?? 'Producto', cantidad: i.cantidad })),
      totalLineas: p._count.items,
      seguimientoUrl: urlTienda(tienda.slug, `/seguimiento?codigo=${encodeURIComponent(p.codigoSeguimiento)}`),
    }));
  }

  /** Ids de los pedidos que la cuenta puede ver (máx. 50, los más recientes). */
  async idsPedidosDeCliente(
    empresaId: number,
    c: { id: number; celular: string | null; celularVerificadoEn: Date | null; email: string | null; emailVerificadoEn: Date | null },
  ): Promise<number[]> {
    const porCelular =
      c.celular && c.celularVerificadoEn
        ? Prisma.sql`RIGHT(regexp_replace("clienteTelefono", '[^0-9]', '', 'g'), 9) = ${c.celular}`
        : Prisma.sql`FALSE`;
    const porEmail =
      c.email && c.emailVerificadoEn ? Prisma.sql`lower(trim(COALESCE("clienteEmail", ''))) = ${c.email}` : Prisma.sql`FALSE`;
    const filas = await this.prisma.$queryRaw<Array<{ id: number }>>`
      SELECT id FROM "PedidoTienda"
      WHERE "empresaId" = ${empresaId}
        AND ("clienteTiendaId" = ${c.id} OR ${porCelular} OR ${porEmail})
      ORDER BY "creadoEn" DESC
      LIMIT 50`;
    return filas.map((f) => Number(f.id));
  }

  /** Cerrar sesión en todos los dispositivos. */
  async cerrarSesiones(slug: string, token: unknown) {
    const { cliente } = await this.requerir(slug, token);
    await this.prisma.clienteTienda.update({ where: { id: cliente.id }, data: { sesionVersion: { increment: 1 } } });
    return { cerrado: true };
  }

  /**
   * Ley 29733 (derecho de cancelación): se borran la cuenta, sus direcciones,
   * sus carritos guardados y su suscripción. Los pedidos se conservan (son
   * registros de venta que la tienda debe guardar) pero quedan sin cuenta.
   * No se guarda su contacto en una lista de baja: sin cuenta, carrito ni
   * suscripción ya no hay consentimiento con el que escribirle.
   */
  async eliminarCuenta(slug: string, token: unknown) {
    const { tienda, cliente } = await this.requerir(slug, token);
    const c = await this.prisma.clienteTienda.findUniqueOrThrow({ where: { id: cliente.id } });
    await this.prisma.$transaction(async (tx) => {
      await tx.carritoAbandonadoTienda.deleteMany({
        where: {
          empresaId: tienda.id,
          OR: [
            { clienteTiendaId: c.id },
            ...(c.celular ? [{ celular: c.celular }] : []),
            ...(c.email ? [{ email: c.email }] : []),
          ],
        },
      });
      await tx.suscriptorTienda.deleteMany({
        where: {
          empresaId: tienda.id,
          OR: [...(c.celular ? [{ celular: c.celular }] : []), ...(c.email ? [{ email: c.email }] : []), { id: -1 }],
        },
      });
      await tx.codigoAccesoTienda.deleteMany({
        where: { empresaId: tienda.id, destino: { in: [c.celular, c.email].filter((v): v is string => !!v) } },
      });
      // Los pedidos quedan (clienteTiendaId → NULL por la FK).
      await tx.clienteTienda.delete({ where: { id: c.id } });
    });
    return { eliminada: true };
  }
}
