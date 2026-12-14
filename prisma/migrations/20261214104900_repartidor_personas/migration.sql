-- Personas de un repartidor (INDRIVER → Pepe, Juan) y quién lleva cada despacho.
ALTER TABLE "Repartidor" ADD COLUMN "personas" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "EnvioDespacho" ADD COLUMN "repartidorPersona" TEXT;
