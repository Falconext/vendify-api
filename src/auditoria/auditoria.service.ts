import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  etiquetaDeUsuario,
  nombreDeUsuario,
} from '../common/utils/nombre-usuario.util';
import { foto } from './auditoria.util';

export const MODULOS_AUDITORIA = [
  'COMPROBANTES',
  'PRODUCTOS',
  'INVENTARIO',
  'CAJA',
  'USUARIOS',
  'CONFIGURACION',
  'CLIENTES',
  'PROVEEDORES',
] as const;
export type ModuloAuditoria = (typeof MODULOS_AUDITORIA)[number];

export type EntradaAuditoria = {
  empresaId: number;
  sedeId?: number | null;
  usuarioId?: number | null;
  usuarioNombre?: string | null;
  modulo: ModuloAuditoria;
  accion: string;
  entidad?: string | null;
  entidadId?: string | number | null;
  descripcion: string;
  antes?: Record<string, unknown> | null;
  despues?: Record<string, unknown> | null;
  ip?: string | null;
};

export type FiltrosAuditoria = {
  modulo?: string;
  accion?: string;
  usuarioId?: number;
  fechaInicio?: string;
  fechaFin?: string;
  search?: string;
  page?: number;
  limit?: number;
};

const inicioDelDia = (s: string) =>
  /T/.test(s) ? new Date(s) : new Date(`${s}T00:00:00.000-05:00`);
const finDelDia = (s: string) =>
  /T/.test(s) ? new Date(s) : new Date(`${s}T23:59:59.999-05:00`);

@Injectable()
export class AuditoriaService {
  private readonly logger = new Logger(AuditoriaService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Anota un movimiento. Nunca lanza: la auditoría no puede tumbar la
   * operación que está registrando. Si no se pudo escribir, queda en el log.
   */
  async registrar(e: EntradaAuditoria): Promise<void> {
    try {
      if (!e.empresaId) return;
      const nombre =
        e.usuarioNombre ?? (await nombreDeUsuario(this.prisma, e.usuarioId));
      await this.prisma.auditoria.create({
        data: {
          empresaId: e.empresaId,
          sedeId: e.sedeId ?? null,
          usuarioId: e.usuarioId ?? null,
          usuarioNombre: etiquetaDeUsuario(nombre, e.usuarioId),
          modulo: e.modulo,
          accion: e.accion,
          entidad: e.entidad ?? null,
          entidadId: e.entidadId == null ? null : String(e.entidadId),
          descripcion: e.descripcion.slice(0, 500),
          antes: (foto(e.antes) ?? Prisma.DbNull) as Prisma.InputJsonValue,
          despues: (foto(e.despues) ?? Prisma.DbNull) as Prisma.InputJsonValue,
          ip: e.ip ?? null,
        },
      });
    } catch (error: any) {
      this.logger.warn(
        `No se pudo registrar la auditoría (${e.modulo}/${e.accion}, empresa ${e.empresaId}): ${error?.message}`,
      );
    }
  }

  async listar(empresaId: number, filtros: FiltrosAuditoria = {}) {
    const page = Math.max(1, Number(filtros.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(filtros.limit) || 20));

    const where: Prisma.AuditoriaWhereInput = { empresaId };
    if (filtros.modulo) where.modulo = filtros.modulo;
    if (filtros.accion) where.accion = filtros.accion;
    if (filtros.usuarioId) where.usuarioId = Number(filtros.usuarioId);
    if (filtros.fechaInicio || filtros.fechaFin) {
      where.creadoEn = {};
      if (filtros.fechaInicio)
        where.creadoEn.gte = inicioDelDia(filtros.fechaInicio);
      if (filtros.fechaFin) where.creadoEn.lte = finDelDia(filtros.fechaFin);
    }
    const search = filtros.search?.trim();
    if (search) {
      where.OR = [
        { descripcion: { contains: search, mode: 'insensitive' } },
        { usuarioNombre: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [registros, total] = await Promise.all([
      this.prisma.auditoria.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.auditoria.count({ where }),
    ]);

    return {
      registros,
      paginacion: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  /** Lo que llena los filtros de la pantalla: módulos y usuarios con movimientos. */
  async filtros(empresaId: number) {
    const usuarios = await this.prisma.auditoria.groupBy({
      by: ['usuarioId', 'usuarioNombre'],
      where: { empresaId, usuarioId: { not: null } },
      orderBy: { usuarioNombre: 'asc' },
    });
    // Un usuario renombrado deja dos nombres con el mismo id: queda el último.
    const porId = new Map<number, string>();
    for (const u of usuarios) porId.set(u.usuarioId as number, u.usuarioNombre);
    return {
      modulos: MODULOS_AUDITORIA,
      usuarios: [...porId].map(([id, nombre]) => ({ id, nombre })),
    };
  }
}
