import { Module } from '@nestjs/common';
import { ShalomModule } from '../shalom/shalom.module';
import { OlvaModule } from '../olva/olva.module';
import { AvisoCouriersController } from './aviso-couriers.controller';

@Module({
  imports: [ShalomModule, OlvaModule],
  controllers: [AvisoCouriersController],
})
export class CouriersModule {}
