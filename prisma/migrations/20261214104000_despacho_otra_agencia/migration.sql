-- Envío por otra agencia (Cavassa Cargo, Emtrafesa…): nombre de la empresa de transporte.
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "agenciaTransporte" TEXT;
