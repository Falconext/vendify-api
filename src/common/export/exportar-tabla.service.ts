import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PdfGeneratorService } from '../../comprobante/pdf-generator.service';
import {
  ArchivoExportado,
  EmpresaExport,
  OpcionesExportarTabla,
  exportarTabla,
} from './exportar-tabla';

/**
 * `exportarTabla` con el Chromium compartido ya puesto y el nombre/RUC de la
 * empresa resuelto. Es global (`ExportModule`): cualquier controlador lo
 * inyecta sin tocar su módulo.
 */
@Injectable()
export class ExportarTablaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pdf: PdfGeneratorService,
  ) {}

  async empresa(empresaId: number): Promise<EmpresaExport | null> {
    if (!empresaId) return null;
    const e = await this.prisma.empresa.findUnique({
      where: { id: empresaId },
      select: { razonSocial: true, nombreComercial: true, ruc: true },
    });
    return e ? { nombre: e.nombreComercial || e.razonSocial, ruc: e.ruc } : null;
  }

  /** Nombre de la sede para la cabecera ("Sede: Norte"); null si no se filtra por sede. */
  async nombreSede(empresaId: number, sedeId?: number | null): Promise<string | null> {
    if (!sedeId) return null;
    const s = await this.prisma.sede.findFirst({
      where: { id: sedeId, empresaId },
      select: { nombre: true },
    });
    return s?.nombre ?? null;
  }

  /** Exporta poniendo la empresa del usuario en la cabecera. */
  async exportar(
    empresaId: number,
    opciones: Omit<OpcionesExportarTabla, 'empresa'>,
  ): Promise<ArchivoExportado> {
    return exportarTabla(
      { ...opciones, empresa: await this.empresa(empresaId) },
      this.pdf,
    );
  }
}
