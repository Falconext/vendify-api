import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { LimpiezaService } from './limpieza.service';

/** Limpieza diaria de tablas que solo crecían (ver limpieza.service.ts). */
@Module({
  imports: [PrismaModule],
  providers: [LimpiezaService],
})
export class LimpiezaModule {}
