-- Restricciones de asesor por usuario (apagadas por defecto).
ALTER TABLE "Usuario" ADD COLUMN IF NOT EXISTS "ocultarCodigosCourier" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Usuario" ADD COLUMN IF NOT EXISTS "ocultarPedidosConvertidos" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Usuario" ADD COLUMN IF NOT EXISTS "exigirNroOperacion" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Usuario" ADD COLUMN IF NOT EXISTS "sinPanelesDespacho" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Usuario" ADD COLUMN IF NOT EXISTS "sinFechaRetroactiva" BOOLEAN NOT NULL DEFAULT false;
