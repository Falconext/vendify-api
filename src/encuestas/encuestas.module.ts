import { Module, forwardRef } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificacionesModule } from '../notificaciones/notificaciones.module';
import { S3Module } from '../s3/s3.module';
import { ComprobanteModule } from '../comprobante/comprobante.module';
import { RolesGuard } from '../common/guards/roles.guard';
import { EncuestasService } from './encuestas.service';
import { EncuestasController } from './encuestas.controller';
import { EncuestaPublicaController } from './encuesta-publica.controller';

@Module({
  imports: [
    PrismaModule,
    NotificacionesModule,
    S3Module,
    // PdfGeneratorService compartido (un solo Chromium para todo el backend).
    forwardRef(() => ComprobanteModule),
  ],
  // `EncuestaPublicaController` va SIN guard a propósito: el cliente no tiene
  // cuenta y el token del enlace es su credencial. Ver `encuesta-venta.ts`.
  controllers: [EncuestasController, EncuestaPublicaController],
  providers: [EncuestasService, RolesGuard],
  exports: [EncuestasService],
})
export class EncuestasModule {}
