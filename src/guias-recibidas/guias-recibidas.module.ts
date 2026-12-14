import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { S3Module } from '../s3/s3.module';
import { GuiasRecibidasController } from './guias-recibidas.controller';
import { GuiasRecibidasService } from './guias-recibidas.service';
import { GuiasRecibidasPlanGuard } from './guias-recibidas-plan.guard';

@Module({
  imports: [PrismaModule, S3Module],
  controllers: [GuiasRecibidasController],
  providers: [GuiasRecibidasService, GuiasRecibidasPlanGuard],
})
export class GuiasRecibidasModule {}
