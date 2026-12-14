import { Global, Module, forwardRef } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { ComprobanteModule } from '../../comprobante/comprobante.module';
import { ExportarTablaService } from './exportar-tabla.service';

/**
 * Exportes Excel/PDF de los listados. Global para que cada controlador inyecte
 * `ExportarTablaService` sin importar nada; el PDF usa el `PdfGeneratorService`
 * de ComprobanteModule (un solo Chromium para todo el backend).
 */
@Global()
@Module({
  imports: [PrismaModule, forwardRef(() => ComprobanteModule)],
  providers: [ExportarTablaService],
  exports: [ExportarTablaService],
})
export class ExportModule {}
