import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { AlertasModule } from './alertas/alertas.module';
import { AuditoriaModule } from './auditoria/auditoria.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './usuarios/usuarios.module';
import { EmpresaModule } from './empresa/empresa.module';
import { CategoriaModule } from './categoria/categoria.module';
import { ClienteModule } from './cliente/cliente.module';
import { DoctorModule } from './doctor/doctor.module';
import { ProductoModule } from './producto/producto.module';
import { ComprobanteModule } from './comprobante/comprobante.module';
import { ExportModule } from './common/export/export.module';
import { KardexModule } from './kardex/kardex.module';
import { PreventasModule } from './preventas/preventas.module';
import { InventarioDocumentosModule } from './inventario-documentos/inventario-documentos.module';
import { ExtensionesModule } from './extensiones/extensiones.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { ContabilidadModule } from './contabilidad/contabilidad.module';
import { SuscripcionModule } from './suscripcion/suscripcion.module';
import { SchedulerModule } from './scheduler/scheduler.module';
import { MathyuWebhookModule } from './mathyu-webhook/mathyu-webhook.module';
import { PagoModule } from './pago/pago.module';
import { CajaModule } from './caja/caja.module';
import { NotificacionesModule } from './notificaciones/notificaciones.module';
import { WhatsAppModule } from './whatsapp/whatsapp.module';
import { S3Module } from './s3/s3.module';
import { SyncModule } from './sync/sync.module';
import { TiendaModule } from './tienda/tienda.module';
import { MarcaModule } from './marca/marca.module';
import { DisenoRubroModule } from './diseno-rubro/diseno-rubro.module';
import { CombosModule } from './combos/combos.module';
import { ModificadoresModule } from './modificadores/modificadores.module';
import { RubroModule } from './rubro/rubro.module';
import { PlanModule } from './plan/plan.module';
import { BannersModule } from './banners/banners.module';
import { ComprasModule } from './compras/compras.module';
import { ListaPrecioModule } from './lista-precio/lista-precio.module';
import { FinanzasModule } from './finanzas/finanzas.module';
import { GuiaRemisionModule } from './guia-remision/guia-remision.module';
import { ModulosModule } from './modulos/modulos.module';
import { ResellerModule } from './reseller/reseller.module';
import { SedeModule } from './sede/sede.module';
import { StoreCatalogModule } from './store-catalog/store-catalog.module';
import { SistemaFinanzasModule } from './sistema-finanzas/sistema-finanzas.module';
import { ProduccionModule } from './produccion/produccion.module';
import { BrandingModule } from './branding/branding.module';
import { ReservaModule } from './reserva/reserva.module';
import { EnvioDespachoModule } from './envio-despacho/envio-despacho.module';
import { GuiasRecibidasModule } from './guias-recibidas/guias-recibidas.module';
import { EncuestasModule } from './encuestas/encuestas.module';
import { LimpiezaModule } from './limpieza/limpieza.module';
import { DigemidModule } from './digemid/digemid.module';
import { RepartidorModule } from './repartidor/repartidor.module';
import { AnalisisFinancieroModule } from './analisis-financiero/analisis-financiero.module';
import { ComisionesModule } from './comisiones/comisiones.module';
import { CampanasModule } from './campanas/campanas.module';
import { VentasModule } from './ventas/ventas.module';
import { ShalomModule } from './shalom/shalom.module';
import { OlvaModule } from './olva/olva.module';
import { SyncMovilModule } from './sync-movil/sync-movil.module';
import { CouriersModule } from './couriers/couriers.module';
import { VehiculoModule } from './vehiculo/vehiculo.module';
import { ContratoVehicularModule } from './contrato-vehicular/contrato-vehicular.module';
import { TipoCambioModule } from './tipo-cambio/tipo-cambio.module';
import { LibroReclamacionesModule } from './libro-reclamaciones/libro-reclamaciones.module';
import { AgendaModule } from './agenda/agenda.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AlertasModule,
    AuditoriaModule, // Auditoría central (global): @Auditar en las rutas
    AuthModule,
    UsersModule,
    EmpresaModule,
    CategoriaModule,
    ProductoModule,
    ClienteModule,
    DoctorModule,
    ComprobanteModule,
    ExportModule, // Exportes Excel/PDF de los listados (global)
    KardexModule,
    // Preventas en notas de pedido (global: lo avisan el kardex y las ventas).
    PreventasModule,
    InventarioDocumentosModule,
    PagoModule,
    CajaModule,
    ExtensionesModule,
    DashboardModule,
    ContabilidadModule,
    SuscripcionModule,
    SchedulerModule,
    MathyuWebhookModule,
    NotificacionesModule,
    WhatsAppModule,
    S3Module,
    SyncModule,
    TiendaModule,
    MarcaModule,
    DisenoRubroModule,
    CombosModule,
    ModificadoresModule,
    RubroModule,
    PlanModule,
    BannersModule,
    ComprasModule,
    ListaPrecioModule,
    FinanzasModule,
    GuiaRemisionModule,
    ModulosModule,
    ResellerModule,
    SedeModule,
    StoreCatalogModule,
    SistemaFinanzasModule,
    ProduccionModule,
    BrandingModule,
    ReservaModule,
    DigemidModule,
    RepartidorModule,
    EnvioDespachoModule,
    GuiasRecibidasModule,
    EncuestasModule,
    LimpiezaModule,
    AnalisisFinancieroModule,
    ComisionesModule,
    CampanasModule,
    VentasModule,
    ShalomModule,
    OlvaModule,
    SyncMovilModule,
    CouriersModule,
    VehiculoModule,
    ContratoVehicularModule,
    TipoCambioModule,
    LibroReclamacionesModule,
    AgendaModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
