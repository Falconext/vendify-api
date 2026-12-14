import { Module, forwardRef } from '@nestjs/common';
import { TiendaService } from './tienda.service';
import { TiendaController } from './tienda.controller';
import { TiendaPublicController } from './tienda-public.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { DisenoRubroModule } from '../diseno-rubro/diseno-rubro.module';
import { S3Module } from 'src/s3/s3.module';
import { ModificadoresModule } from '../modificadores/modificadores.module';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { NotificacionesModule } from '../notificaciones/notificaciones.module';
import { ShalomModule } from '../shalom/shalom.module';
import { OlvaModule } from '../olva/olva.module';
import { RolesGuard } from '../common/guards/roles.guard';
import { ComprobanteModule } from '../comprobante/comprobante.module';
import { EnvioDespachoModule } from '../envio-despacho/envio-despacho.module';
import { PedidoNotaVentaService } from './pedido-nota-venta.service';
import { CuponesTiendaController } from './cupones/cupones-tienda.controller';
import { CuponesTiendaService } from './cupones/cupones-tienda.service';
import { GiftCardsPublicController, GiftCardsTiendaController } from './gift-cards/gift-cards-tienda.controller';
import { GiftCardsTiendaService } from './gift-cards/gift-cards-tienda.service';
import { PuntosTiendaController } from './puntos/puntos-tienda.controller';
import { PuntosTiendaService } from './puntos/puntos-tienda.service';
import { DevolucionesTiendaController } from './devoluciones/devoluciones-tienda.controller';
import { DevolucionesPublicController } from './devoluciones/devoluciones-public.controller';
import { DevolucionesTiendaService } from './devoluciones/devoluciones-tienda.service';
import { PreventaTiendaController } from './preventa/preventa-tienda.controller';
import { PreventaPublicController } from './preventa/preventa-public.controller';
import { PreventaTiendaService } from './preventa/preventa-tienda.service';
import { AnaliticaMuestraController, AnaliticaPublicController, AnaliticaTiendaController } from './analitica/analitica-tienda.controller';
import { AnaliticaTiendaService } from './analitica/analitica-tienda.service';
import { RecurrentesTiendaController } from './recurrentes/recurrentes-tienda.controller';
import { RecurrentesPublicController } from './recurrentes/recurrentes-public.controller';
import { RecurrentesTiendaService } from './recurrentes/recurrentes-tienda.service';
import { KardexModule } from '../kardex/kardex.module';
import { PromocionesTiendaController } from './promociones/promociones-tienda.controller';
import { PromocionesTiendaService } from './promociones/promociones-tienda.service';
import { RetencionPublicController } from './retencion/retencion-public.controller';
import { CarritosAbandonadosController } from './retencion/carritos-abandonados.controller';
import { CuentaClienteService } from './retencion/cuenta-cliente.service';
import { CarritosAbandonadosService } from './retencion/carritos-abandonados.service';
import { SuscripcionService } from './retencion/suscripcion.service';
import { EnvioRetencionService } from './retencion/envio-retencion.service';

@Module({
  imports: [
    PrismaModule,
    S3Module,
    DisenoRubroModule,
    ModificadoresModule,
    WhatsAppModule,
    NotificacionesModule,
    // Agencias de Shalom y Olva para el checkout (envio-agencia.ts).
    ShalomModule,
    OlvaModule,
    // Pedido → nota de venta con despacho en un clic (pedido-nota-venta.service).
    ComprobanteModule,
    EnvioDespachoModule,
    // Reingreso de stock de las devoluciones (forwardRef: kardex ↔ comprobante).
    forwardRef(() => KardexModule),
  ],
  controllers: [
    TiendaController,
    TiendaPublicController,
    CuponesTiendaController,
    PromocionesTiendaController,
    GiftCardsTiendaController,
    GiftCardsPublicController,
    PuntosTiendaController,
    DevolucionesTiendaController,
    DevolucionesPublicController,
    PreventaTiendaController,
    PreventaPublicController,
    AnaliticaTiendaController,
    AnaliticaMuestraController,
    AnaliticaPublicController,
    RecurrentesTiendaController,
    RecurrentesPublicController,
    // Retención (tienda/retencion): cuenta del comprador, carritos abandonados, popup.
    RetencionPublicController,
    CarritosAbandonadosController,
  ],
  providers: [
    TiendaService,
    PedidoNotaVentaService,
    CuponesTiendaService,
    PromocionesTiendaService,
    GiftCardsTiendaService,
    PuntosTiendaService,
    DevolucionesTiendaService,
    PreventaTiendaService,
    AnaliticaTiendaService,
    RecurrentesTiendaService,
    RolesGuard,
    EnvioRetencionService,
    CuentaClienteService,
    CarritosAbandonadosService,
    SuscripcionService,
  ],
  exports: [TiendaService],
})
export class TiendaModule {}
