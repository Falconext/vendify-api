-- Aviso automático al cliente que cayó de noche; sale desde las 8 a. m.
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "avisoDiferido" "EstadoDespacho";
