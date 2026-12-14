import { Global, Module } from '@nestjs/common';
import { PreventasController } from './preventas.controller';
import { PreventasService } from './preventas.service';

/**
 * Global a propósito: el kardex y las ventas avisan a este servicio después de
 * cada movimiento, y colgarlo de sus módulos crearía un ciclo. El servicio solo
 * depende de Prisma; las notificaciones las pide perezosamente por ModuleRef.
 */
@Global()
@Module({
  controllers: [PreventasController],
  providers: [PreventasService],
  exports: [PreventasService],
})
export class PreventasModule {}
