-- Equipo GPS instalado en el vehículo (ubicación, modelo, chip y operador).
ALTER TABLE "Vehiculo" ADD COLUMN IF NOT EXISTS "gpsUbicacion" TEXT;
ALTER TABLE "Vehiculo" ADD COLUMN IF NOT EXISTS "gpsEquipo" TEXT;
ALTER TABLE "Vehiculo" ADD COLUMN IF NOT EXISTS "gpsSim" TEXT;
ALTER TABLE "Vehiculo" ADD COLUMN IF NOT EXISTS "gpsOperador" TEXT;
