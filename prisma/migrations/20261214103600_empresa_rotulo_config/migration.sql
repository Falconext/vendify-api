-- Rótulo de envío con el diseño de la empresa.
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "rotuloConfig" JSONB;
