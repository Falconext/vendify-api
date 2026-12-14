-- Guías Shalom vigiladas por Mathyu: los cambios de estado llegan por webhook.
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "mathyuSuscritoEn" TIMESTAMP(3);
