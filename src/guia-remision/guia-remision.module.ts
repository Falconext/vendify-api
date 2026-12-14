import { Module } from '@nestjs/common';
import { GuiaRemisionController } from './guia-remision.controller';
import { GuiaRemisionService } from './guia-remision.service';
import { SunatGuiaService } from './sunat-guia.service';
import { PrismaModule } from '../prisma/prisma.module';
import { ComprobanteModule } from '../comprobante/comprobante.module';
import { KardexModule } from '../kardex/kardex.module';
import { ShalomModule } from '../shalom/shalom.module';
import { OlvaModule } from '../olva/olva.module';

@Module({
  imports: [PrismaModule, ComprobanteModule, KardexModule, ShalomModule, OlvaModule],
  controllers: [GuiaRemisionController],
  providers: [GuiaRemisionService, SunatGuiaService],
  exports: [GuiaRemisionService],
})
export class GuiaRemisionModule {}
