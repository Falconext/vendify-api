-- IMEI del equipo GPS y acceso a la app de rastreo del cliente (TECSI, 15-11). Aditiva.
ALTER TABLE "Vehiculo" ADD COLUMN "gpsImei" TEXT;
ALTER TABLE "Vehiculo" ADD COLUMN "gpsApp" TEXT;
ALTER TABLE "Vehiculo" ADD COLUMN "gpsUsuario" TEXT;
ALTER TABLE "Vehiculo" ADD COLUMN "gpsClave" TEXT;
