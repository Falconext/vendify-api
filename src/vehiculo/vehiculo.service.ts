import {
  Injectable,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateVehiculoDto } from './dto/create-vehiculo.dto';
import { UpdateVehiculoDto } from './dto/update-vehiculo.dto';
import { CreateActaDto } from './dto/create-acta.dto';
import { exigirDeLaEmpresa } from '../common/utils/pertenece-a-empresa';

@Injectable()
export class VehiculoService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(
    empresaId: number,
    params: {
      search?: string;
      clienteId?: number;
      page?: number;
      limit?: number;
    },
  ) {
    const { search, clienteId, page = 1, limit = 20 } = params;
    const skip = (page - 1) * limit;

    const where: any = { empresaId };
    // La flota de un cliente: para imprimir la hoja de mantenimiento.
    if (clienteId) where.clienteId = clienteId;
    if (search) {
      where.OR = [
        { placa: { contains: search.toUpperCase(), mode: 'insensitive' } },
        { marca: { contains: search, mode: 'insensitive' } },
        { modelo: { contains: search, mode: 'insensitive' } },
        { cliente: { nombre: { contains: search, mode: 'insensitive' } } },
        { gpsSim: { contains: search, mode: 'insensitive' } },
        { gpsImei: { contains: search, mode: 'insensitive' } },
        { gpsUbicacion: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [total, vehiculos] = await Promise.all([
      this.prisma.vehiculo.count({ where }),
      this.prisma.vehiculo.findMany({
        where,
        skip,
        take: limit,
        orderBy: { creadoEn: 'desc' },
        include: {
          cliente: {
            select: {
              id: true,
              nombre: true,
              nroDoc: true,
              telefono: true,
              email: true,
            },
          },
          contratos: {
            where: { estado: { in: ['VIGENTE', 'POR_VENCER'] } },
            orderBy: { fechaFin: 'asc' },
            take: 1,
            include: { producto: { select: { id: true, descripcion: true } } },
          },
          // Contratos donde el vehículo participa como unidad (multi-vehículo).
          contratoItems: {
            where: { contrato: { estado: { in: ['VIGENTE', 'POR_VENCER'] } } },
            orderBy: { contrato: { fechaFin: 'asc' } },
            take: 1,
            include: {
              contrato: {
                include: {
                  producto: { select: { id: true, descripcion: true } },
                },
              },
            },
          },
          actas: {
            orderBy: { creadoEn: 'desc' },
            take: 2,
            select: { id: true, tipo: true, creadoEn: true },
          },
        },
      }),
    ]);

    return {
      data: vehiculos,
      paginacion: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOne(id: number, empresaId: number) {
    const vehiculo = await this.prisma.vehiculo.findFirst({
      where: { id, empresaId },
      include: {
        cliente: {
          select: {
            id: true,
            nombre: true,
            nroDoc: true,
            telefono: true,
            email: true,
          },
        },
        actas: {
          orderBy: { creadoEn: 'desc' },
          include: {
            usuario: { select: { id: true, nombre: true } },
          },
        },
        contratos: {
          orderBy: { fechaFin: 'desc' },
          include: {
            producto: {
              select: { id: true, descripcion: true, precioUnitario: true },
            },
          },
        },
        // Contratos donde el vehículo participa como unidad (multi-vehículo).
        contratoItems: {
          orderBy: { contrato: { fechaFin: 'desc' } },
          include: {
            contrato: {
              include: {
                producto: {
                  select: { id: true, descripcion: true, precioUnitario: true },
                },
              },
            },
          },
        },
      },
    });

    if (!vehiculo) throw new NotFoundException('Vehículo no encontrado');
    return vehiculo;
  }

  async create(empresaId: number, dto: CreateVehiculoDto, sedeId?: number) {
    await exigirDeLaEmpresa(
      this.prisma,
      'cliente',
      [dto.clienteId],
      empresaId,
      'El cliente no existe o no pertenece a la empresa',
    );
    await exigirDeLaEmpresa(
      this.prisma,
      'sede',
      [dto.sedeId],
      empresaId,
      'La sede no pertenece a la empresa',
    );
    const placa = dto.placa.toUpperCase().trim();

    const exists = await this.prisma.vehiculo.findUnique({
      where: { empresaId_placa: { empresaId, placa } },
    });
    if (exists)
      throw new ConflictException(
        `Ya existe un vehículo con la placa ${placa}`,
      );

    return this.prisma.vehiculo.create({
      data: {
        empresaId,
        placa,
        marca: dto.marca,
        modelo: dto.modelo,
        color: dto.color,
        anio: dto.anio,
        kilometraje: dto.kilometraje,
        nivelCombustible: dto.nivelCombustible,
        clienteId: dto.clienteId,
        sedeId: dto.sedeId ?? sedeId,
        observaciones: dto.observaciones,
        gpsUbicacion: dto.gpsUbicacion,
        gpsEquipo: dto.gpsEquipo,
        gpsImei: dto.gpsImei,
        gpsSim: dto.gpsSim,
        gpsOperador: dto.gpsOperador,
        gpsApp: dto.gpsApp,
        gpsUsuario: dto.gpsUsuario,
        gpsClave: dto.gpsClave,
      },
      include: {
        cliente: {
          select: {
            id: true,
            nombre: true,
            nroDoc: true,
            telefono: true,
            email: true,
          },
        },
      },
    });
  }

  async update(id: number, empresaId: number, dto: UpdateVehiculoDto) {
    const vehiculo = await this.prisma.vehiculo.findFirst({
      where: { id, empresaId },
    });
    if (!vehiculo) throw new NotFoundException('Vehículo no encontrado');

    if (dto.placa) {
      const placa = dto.placa.toUpperCase().trim();
      const conflict = await this.prisma.vehiculo.findUnique({
        where: { empresaId_placa: { empresaId, placa } },
      });
      if (conflict && conflict.id !== id) {
        throw new ConflictException(
          `Ya existe un vehículo con la placa ${placa}`,
        );
      }
      dto.placa = placa;
    }

    await exigirDeLaEmpresa(
      this.prisma,
      'cliente',
      [dto.clienteId],
      empresaId,
      'El cliente no existe o no pertenece a la empresa',
    );
    await exigirDeLaEmpresa(
      this.prisma,
      'sede',
      [dto.sedeId],
      empresaId,
      'La sede no pertenece a la empresa',
    );

    return this.prisma.vehiculo.update({
      where: { id },
      data: {
        placa: dto.placa,
        marca: dto.marca,
        modelo: dto.modelo,
        color: dto.color,
        anio: dto.anio,
        kilometraje: dto.kilometraje,
        nivelCombustible: dto.nivelCombustible,
        clienteId: dto.clienteId,
        sedeId: dto.sedeId,
        observaciones: dto.observaciones,
        gpsUbicacion: dto.gpsUbicacion,
        gpsEquipo: dto.gpsEquipo,
        gpsImei: dto.gpsImei,
        gpsSim: dto.gpsSim,
        gpsOperador: dto.gpsOperador,
        gpsApp: dto.gpsApp,
        gpsUsuario: dto.gpsUsuario,
        gpsClave: dto.gpsClave,
      },
      include: {
        cliente: {
          select: {
            id: true,
            nombre: true,
            nroDoc: true,
            telefono: true,
            email: true,
          },
        },
      },
    });
  }

  async remove(id: number, empresaId: number) {
    const vehiculo = await this.prisma.vehiculo.findFirst({
      where: { id, empresaId },
    });
    if (!vehiculo) throw new NotFoundException('Vehículo no encontrado');
    return this.prisma.vehiculo.delete({ where: { id } });
  }

  // ─── Actas de Inspección ───────────────────────────────────────────────────

  async createActa(
    vehiculoId: number,
    empresaId: number,
    usuarioId: number,
    dto: CreateActaDto,
  ) {
    const vehiculo = await this.prisma.vehiculo.findFirst({
      where: { id: vehiculoId, empresaId },
    });
    if (!vehiculo) throw new NotFoundException('Vehículo no encontrado');

    const data: any = {
      vehiculoId,
      tipo: dto.tipo,
      km: dto.km,
      nivelCombustible: dto.nivelCombustible,
      observaciones: dto.observaciones,
      fotos: dto.fotos ?? [],
      usuarioId,
    };
    if (dto.checklist && dto.checklist.length) data.checklist = dto.checklist;

    return this.prisma.actaInspeccion.create({
      data,
      include: {
        usuario: { select: { id: true, nombre: true } },
      },
    });
  }

  async findActas(vehiculoId: number, empresaId: number) {
    const vehiculo = await this.prisma.vehiculo.findFirst({
      where: { id: vehiculoId, empresaId },
    });
    if (!vehiculo) throw new NotFoundException('Vehículo no encontrado');

    return this.prisma.actaInspeccion.findMany({
      where: { vehiculoId },
      orderBy: { creadoEn: 'desc' },
      include: { usuario: { select: { id: true, nombre: true } } },
    });
  }
}
