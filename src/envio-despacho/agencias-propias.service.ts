import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AgenciaPropiaDto } from './dto/agencia-propia.dto';

const esAdmin = (user: any) =>
  user?.rol === 'ADMIN_EMPRESA' || user?.rol === 'ADMIN_SISTEMA';

const texto = (v: unknown) => {
  if (v === undefined) return undefined;
  const t = String(v ?? '').trim();
  return t || null;
};

/** Solo lo que viene en el body: lo que no se manda no se toca. */
function datos(dto: AgenciaPropiaDto) {
  const d: Record<string, unknown> = {};
  for (const k of ['direccion', 'distrito', 'provincia', 'departamento', 'referencia'] as const) {
    const v = texto(dto[k]);
    if (v !== undefined) d[k] = v;
  }
  if (dto.costoFlete !== undefined) d.costoFlete = dto.costoFlete == null ? null : Number(dto.costoFlete);
  if (dto.activo !== undefined) d.activo = Boolean(dto.activo);
  return d;
}

/**
 * Agencias de transporte propias (PF fase 5): las registra el administrador
 * y el asesor las elige al coordinar un envío "Otra agencia".
 */
@Injectable()
export class AgenciasPropiasService {
  constructor(private readonly prisma: PrismaService) {}

  listar(user: any, todas = false) {
    return this.prisma.agenciaTransportePropia.findMany({
      where: { empresaId: user.empresaId, ...(todas && esAdmin(user) ? {} : { activo: true }) },
      orderBy: { nombre: 'asc' },
    });
  }

  async crear(user: any, dto: AgenciaPropiaDto) {
    this.soloAdmin(user);
    const nombre = texto(dto.nombre);
    if (!nombre) throw new BadRequestException('Escribe el nombre de la agencia.');
    await this.nombreLibre(user.empresaId, nombre);
    return this.prisma.agenciaTransportePropia.create({
      data: { ...datos(dto), empresaId: user.empresaId, nombre },
    });
  }

  async actualizar(user: any, id: number, dto: AgenciaPropiaDto) {
    this.soloAdmin(user);
    await this.deLaEmpresa(user.empresaId, id);
    const data = datos(dto);
    if (dto.nombre !== undefined) {
      const nombre = texto(dto.nombre);
      if (!nombre) throw new BadRequestException('Escribe el nombre de la agencia.');
      await this.nombreLibre(user.empresaId, nombre, id);
      data.nombre = nombre;
    }
    return this.prisma.agenciaTransportePropia.update({ where: { id }, data });
  }

  /** Se desactiva, no se borra: los envíos viejos guardan su nombre. */
  async desactivar(user: any, id: number) {
    this.soloAdmin(user);
    await this.deLaEmpresa(user.empresaId, id);
    return this.prisma.agenciaTransportePropia.update({ where: { id }, data: { activo: false } });
  }

  private soloAdmin(user: any) {
    if (!esAdmin(user)) {
      throw new ForbiddenException('Solo un administrador puede cambiar las agencias.');
    }
  }

  private async deLaEmpresa(empresaId: number, id: number) {
    const a = await this.prisma.agenciaTransportePropia.findFirst({
      where: { id, empresaId },
      select: { id: true },
    });
    if (!a) throw new NotFoundException('Agencia no encontrada.');
  }

  private async nombreLibre(empresaId: number, nombre: string, salvoId?: number) {
    const otra = await this.prisma.agenciaTransportePropia.findFirst({
      where: {
        empresaId,
        nombre: { equals: nombre, mode: 'insensitive' },
        ...(salvoId ? { id: { not: salvoId } } : {}),
      },
      select: { id: true },
    });
    if (otra) throw new BadRequestException('Ya existe una agencia con ese nombre.');
  }
}
