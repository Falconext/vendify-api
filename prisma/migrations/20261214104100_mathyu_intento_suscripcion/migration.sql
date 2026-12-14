-- Último intento de suscribir la guía en Mathyu (si Shalom no la encuentra, se reintenta a las 3 h).
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "mathyuIntentoEn" TIMESTAMP(3);
