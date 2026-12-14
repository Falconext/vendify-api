import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { S3Module } from '../s3/s3.module';
import { GuiasRecibidasController } from './guias-recibidas.controller';
import { GuiasRecibidasService } from './guias-recibidas.service';

@Module({
  imports: [PrismaModule, S3Module],
  controllers: [GuiasRecibidasController],
  providers: [GuiasRecibidasService],
})
export class GuiasRecibidasModule {}
