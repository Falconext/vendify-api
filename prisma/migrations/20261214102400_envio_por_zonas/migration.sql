-- Tarifas de envío por zona/distrito en la tienda virtual.
ALTER TABLE "Empresa" ADD COLUMN "zonasEnvio" JSONB;
ALTER TABLE "Empresa" ADD COLUMN "envioSoloZonas" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PedidoTienda" ADD COLUMN "ubigeoEnvio" TEXT;
ALTER TABLE "PedidoTienda" ADD COLUMN "zonaEnvio" TEXT;
