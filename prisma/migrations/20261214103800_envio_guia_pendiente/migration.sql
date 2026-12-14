-- Guía Shalom/Olva pendiente cuando el courier no responde; se reintenta sola.
ALTER TABLE "EnvioDespacho" ADD COLUMN "guiaPendiente" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "EnvioDespacho" ADD COLUMN "guiaPendienteCourier" TEXT;
ALTER TABLE "EnvioDespacho" ADD COLUMN "guiaPendienteDatos" JSONB;
ALTER TABLE "EnvioDespacho" ADD COLUMN "guiaIntentos" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "EnvioDespacho" ADD COLUMN "guiaProximoIntento" TIMESTAMP(3);
ALTER TABLE "EnvioDespacho" ADD COLUMN "guiaUltimoError" TEXT;
CREATE INDEX "EnvioDespacho_guiaPendiente_guiaProximoIntento_idx" ON "EnvioDespacho"("guiaPendiente", "guiaProximoIntento");
