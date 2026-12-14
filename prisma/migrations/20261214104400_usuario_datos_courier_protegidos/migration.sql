-- Protección de datos de Shalom (PUNTO FERRETERO): marca por usuario. Con ella
-- el asesor no ve la clave de retiro ni cambia orden, código o tipo de paquete.
ALTER TABLE "Usuario" ADD COLUMN IF NOT EXISTS "datosCourierProtegidos" BOOLEAN NOT NULL DEFAULT false;
