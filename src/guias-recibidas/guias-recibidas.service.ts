import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from '../s3/s3.service';
import {
  etiquetaDeUsuario,
  nombreDeUsuario,
} from '../common/utils/nombre-usuario.util';
import { fechaKeyLima } from '../common/utils/egresos-caja.util';
import {
  ActualizarGuiaRecibidaDto,
  CrearGuiaRecibidaDto,
  FiltrosGuiasRecibidasDto,
} from './dto/guia-recibida.dto';

/**
 * Guías recibidas: el archivo de las guías de papel que el cliente entrega
 * con el equipo que deja para reparar o darle servicio.
 *
 * El papel se pierde o nadie se acuerda de fotografiarlo, y es justo la prueba
 * de qué equipo entró y de quién. Aquí se guarda su foto con el cliente, el
 * número y la fecha, para encontrarla cuando haya un reclamo.
 */

/** Más fotos que esto ya no es una guía, es un álbum. */
export const MAX_FOTOS_POR_GUIA = 6;
/** Lado máximo de la foto: una guía tiene letra chica y tiene que leerse. */
const LADO_MAXIMO_FOTO = 2000;
const ROLES_QUE_ANULAN = new Set(['ADMIN_SISTEMA', 'ADMIN_EMPRESA']);

export interface UsuarioQueRegistra {
  id?: number;
  rol?: string;
  sedeId?: number | null;
}

const incluirDetalle = {
  cliente: { select: { id: true, nombre: true, nroDoc: true, telefono: true } },
  fotos: {
    where: { quitadaEn: null },
    orderBy: { id: 'asc' },
    select: { id: true, url: true, creadoEn: true },
  },
} satisfies Prisma.GuiaRecibidaInclude;

/** "t001 - 123" y "T001-123" son la misma guía. */
export function normalizarNumero(numero?: string | null): string | null {
  if (numero == null) return null;
  const limpio = numero
    .trim()
    .toUpperCase()
    .replace(/\s*-\s*/g, '-')
    .replace(/\s+/g, ' ');
  return limpio || null;
}

/** Fecha AAAA-MM-DD a la columna DATE (medianoche UTC, que Postgres guarda tal cual). */
export function fechaDeGuia(fecha?: string): Date {
  const dia = fecha ?? fechaKeyLima(new Date());
  const d = new Date(`${dia}T00:00:00.000Z`);
  // "2026-02-31" pasa el formato pero no existe: Date lo corre al 3 de marzo.
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== dia) {
    throw new BadRequestException('La fecha de la guía no es válida.');
  }
  // Una guía fechada después de hoy (en Lima) no la pudo haber entregado nadie.
  if (dia > fechaKeyLima(new Date())) {
    throw new BadRequestException(
      'La fecha de la guía no puede ser posterior a hoy.',
    );
  }
  return d;
}

@Injectable()
export class GuiasRecibidasService {
  constructor(
    private prisma: PrismaService,
    private s3: S3Service,
  ) {}

  async listar(empresaId: number, f: FiltrosGuiasRecibidasDto) {
    const page = Math.max(1, f.page ?? 1);
    const limit = Math.min(100, Math.max(1, f.limit ?? 20));
    const where: Prisma.GuiaRecibidaWhereInput = { empresaId };

    const estado = f.estado ?? 'VIGENTES';
    if (estado === 'VIGENTES') where.anuladaEn = null;
    if (estado === 'ANULADAS') where.anuladaEn = { not: null };
    if (f.clienteId) where.clienteId = f.clienteId;
    if (f.desde || f.hasta) {
      where.fecha = {
        ...(f.desde ? { gte: new Date(`${f.desde}T00:00:00.000Z`) } : {}),
        ...(f.hasta ? { lte: new Date(`${f.hasta}T00:00:00.000Z`) } : {}),
      };
    }
    if (f.q) {
      const q = f.q.trim();
      const contiene = { contains: q, mode: 'insensitive' as const };
      const numero = normalizarNumero(q);
      where.OR = [
        { numero: contiene },
        ...(numero && numero !== q
          ? [{ numero: { contains: numero, mode: 'insensitive' as const } }]
          : []),
        { clienteNombre: contiene },
        { cliente: { nroDoc: { contains: q } } },
        { equipo: contiene },
        { nota: contiene },
      ];
    }

    const [total, items] = await this.prisma.$transaction([
      this.prisma.guiaRecibida.count({ where }),
      this.prisma.guiaRecibida.findMany({
        where,
        include: incluirDetalle,
        orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return { items, total, page, limit };
  }

  async obtener(id: number, empresaId: number) {
    const guia = await this.prisma.guiaRecibida.findFirst({
      where: { id, empresaId },
      include: incluirDetalle,
    });
    if (!guia) throw new NotFoundException('No se encontró la guía.');
    return guia;
  }

  /**
   * Crea la guía con sus fotos en una sola petición: es lo que pasa en el
   * mostrador, se toma la foto y se guarda. Sin foto no hay guía que archivar.
   */
  async crear(
    empresaId: number,
    usuario: UsuarioQueRegistra,
    dto: CrearGuiaRecibidaDto,
    archivos: Express.Multer.File[],
  ) {
    if (!archivos?.length) {
      throw new BadRequestException('Toma o adjunta al menos una foto de la guía.');
    }
    if (archivos.length > MAX_FOTOS_POR_GUIA) {
      throw new BadRequestException(
        `Una guía puede tener hasta ${MAX_FOTOS_POR_GUIA} fotos.`,
      );
    }
    this.exigirAlmacenamiento();

    const cliente = await this.resolverCliente(
      empresaId,
      dto.clienteId,
      dto.clienteNombre,
    );
    const numero = normalizarNumero(dto.numero);
    const fecha = fechaDeGuia(dto.fecha);
    await this.exigirNoDuplicada(empresaId, numero, cliente);

    const urls = await this.subirFotos(empresaId, archivos);
    const quien = etiquetaDeUsuario(
      await nombreDeUsuario(this.prisma, usuario.id),
      usuario.id,
    );
    return this.prisma.guiaRecibida.create({
      data: {
        empresaId,
        sedeId: usuario.sedeId ?? null,
        clienteId: cliente.clienteId,
        clienteNombre: cliente.clienteNombre,
        numero,
        fecha,
        equipo: dto.equipo ?? null,
        nota: dto.nota ?? null,
        usuarioId: usuario.id ?? null,
        usuarioNombre: quien,
        fotos: { create: urls.map((url) => ({ empresaId, url })) },
      },
      include: incluirDetalle,
    });
  }

  async actualizar(
    id: number,
    empresaId: number,
    dto: ActualizarGuiaRecibidaDto,
  ) {
    const actual = await this.vigente(id, empresaId);
    const data: Prisma.GuiaRecibidaUncheckedUpdateInput = {};

    // El cliente se cambia entero (registrado o escrito a mano), nunca a medias.
    if (dto.clienteId !== undefined || dto.clienteNombre !== undefined) {
      const cliente = await this.resolverCliente(
        empresaId,
        dto.clienteId ?? undefined,
        dto.clienteNombre ?? undefined,
      );
      data.clienteId = cliente.clienteId;
      data.clienteNombre = cliente.clienteNombre;
    }
    if (dto.numero !== undefined) data.numero = normalizarNumero(dto.numero);
    if (dto.fecha !== undefined) data.fecha = fechaDeGuia(dto.fecha);
    if (dto.equipo !== undefined) data.equipo = dto.equipo;
    if (dto.nota !== undefined) data.nota = dto.nota;

    const numeroFinal =
      data.numero !== undefined ? (data.numero as string | null) : actual.numero;
    const clienteFinal = {
      clienteId:
        data.clienteId !== undefined
          ? (data.clienteId as number | null)
          : actual.clienteId,
      clienteNombre:
        data.clienteNombre !== undefined
          ? (data.clienteNombre as string | null)
          : actual.clienteNombre,
    };
    await this.exigirNoDuplicada(empresaId, numeroFinal, clienteFinal, id);

    return this.prisma.guiaRecibida.update({
      where: { id },
      data,
      include: incluirDetalle,
    });
  }

  async agregarFotos(
    id: number,
    empresaId: number,
    archivos: Express.Multer.File[],
  ) {
    if (!archivos?.length) {
      throw new BadRequestException('No se adjuntó ninguna foto.');
    }
    await this.vigente(id, empresaId);
    this.exigirAlmacenamiento();
    const yaTiene = await this.prisma.guiaRecibidaFoto.count({
      where: { guiaId: id, quitadaEn: null },
    });
    if (yaTiene + archivos.length > MAX_FOTOS_POR_GUIA) {
      throw new BadRequestException(
        `Esta guía ya tiene ${yaTiene} foto(s); el máximo es ${MAX_FOTOS_POR_GUIA}.`,
      );
    }
    const urls = await this.subirFotos(empresaId, archivos);
    await this.prisma.guiaRecibidaFoto.createMany({
      data: urls.map((url) => ({ guiaId: id, empresaId, url })),
    });
    return this.obtener(id, empresaId);
  }

  /** Se saca del archivo, pero el objeto en S3 queda: nada desaparece sin rastro. */
  async quitarFoto(
    id: number,
    fotoId: number,
    empresaId: number,
    usuario: UsuarioQueRegistra,
  ) {
    await this.vigente(id, empresaId);
    const foto = await this.prisma.guiaRecibidaFoto.findFirst({
      where: { id: fotoId, guiaId: id, quitadaEn: null },
    });
    if (!foto) throw new NotFoundException('No se encontró la foto.');
    const quedan = await this.prisma.guiaRecibidaFoto.count({
      where: { guiaId: id, quitadaEn: null },
    });
    if (quedan <= 1) {
      throw new BadRequestException(
        'La guía tiene que quedar con al menos una foto. Agrega otra antes de quitar esta.',
      );
    }
    await this.prisma.guiaRecibidaFoto.update({
      where: { id: fotoId },
      data: {
        quitadaEn: new Date(),
        quitadaPor: etiquetaDeUsuario(
          await nombreDeUsuario(this.prisma, usuario.id),
          usuario.id,
        ),
      },
    });
    return this.obtener(id, empresaId);
  }

  async anular(
    id: number,
    empresaId: number,
    usuario: UsuarioQueRegistra,
    motivo: string,
  ) {
    if (!ROLES_QUE_ANULAN.has(String(usuario.rol))) {
      throw new ForbiddenException(
        'Solo un administrador puede anular una guía recibida.',
      );
    }
    await this.vigente(id, empresaId);
    return this.prisma.guiaRecibida.update({
      where: { id },
      data: {
        anuladaEn: new Date(),
        anuladaPor: etiquetaDeUsuario(
          await nombreDeUsuario(this.prisma, usuario.id),
          usuario.id,
        ),
        motivoAnulacion: motivo.trim(),
      },
      include: incluirDetalle,
    });
  }

  // ── internos ──────────────────────────────────────────────────────────────

  private async vigente(id: number, empresaId: number) {
    const guia = await this.prisma.guiaRecibida.findFirst({
      where: { id, empresaId },
    });
    if (!guia) throw new NotFoundException('No se encontró la guía.');
    if (guia.anuladaEn) {
      throw new BadRequestException('La guía está anulada y ya no se puede cambiar.');
    }
    return guia;
  }

  /**
   * El cliente registrado manda sobre el nombre escrito: así la guía aparece
   * con su nombre real aunque en el formulario se haya tipeado otra cosa.
   */
  private async resolverCliente(
    empresaId: number,
    clienteId?: number,
    clienteNombre?: string,
  ): Promise<{ clienteId: number | null; clienteNombre: string | null }> {
    if (clienteId) {
      const cliente = await this.prisma.cliente.findFirst({
        where: { id: clienteId, empresaId },
        select: { id: true, nombre: true },
      });
      if (!cliente) {
        throw new BadRequestException(
          'El cliente no existe o no pertenece a tu empresa.',
        );
      }
      return { clienteId: cliente.id, clienteNombre: cliente.nombre };
    }
    const nombre = clienteNombre?.trim();
    if (!nombre) {
      throw new BadRequestException(
        'Indica de qué cliente es la guía: elígelo o escribe su nombre.',
      );
    }
    return { clienteId: null, clienteNombre: nombre };
  }

  /**
   * La misma guía del mismo cliente dos veces es un doble registro. Distintos
   * clientes sí pueden tener el mismo número: cada uno numera sus guías.
   */
  private async exigirNoDuplicada(
    empresaId: number,
    numero: string | null,
    cliente: { clienteId: number | null; clienteNombre: string | null },
    excluirId?: number,
  ) {
    if (!numero) return;
    const mismoCliente: Prisma.GuiaRecibidaWhereInput = cliente.clienteId
      ? { clienteId: cliente.clienteId }
      : {
          clienteId: null,
          clienteNombre: {
            equals: cliente.clienteNombre ?? '',
            mode: 'insensitive',
          },
        };
    const otra = await this.prisma.guiaRecibida.findFirst({
      where: {
        empresaId,
        anuladaEn: null,
        numero: { equals: numero, mode: 'insensitive' },
        ...mismoCliente,
        ...(excluirId ? { id: { not: excluirId } } : {}),
      },
      select: { id: true, fecha: true },
    });
    if (otra) {
      throw new ConflictException(
        `La guía ${numero} de este cliente ya está registrada (fecha ${otra.fecha
          .toISOString()
          .slice(0, 10)}).`,
      );
    }
  }

  /** Aquí S3 no es best-effort: decir que la foto quedó sin que quede es peor que fallar. */
  private exigirAlmacenamiento() {
    if (!this.s3.isEnabled()) {
      throw new BadRequestException(
        'El almacenamiento de archivos no está configurado: la foto no se puede guardar.',
      );
    }
  }

  private async subirFotos(
    empresaId: number,
    archivos: Express.Multer.File[],
  ): Promise<string[]> {
    const urls: string[] = [];
    for (const archivo of archivos) {
      urls.push(
        await this.s3.uploadImage(
          archivo.buffer,
          this.s3.generateGuiaRecibidaFotoKey(empresaId),
          archivo.mimetype,
          LADO_MAXIMO_FOTO,
        ),
      );
    }
    return urls;
  }
}
