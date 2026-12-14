-- PUNTO FERRETERO 04-12: marca por usuario. Con ella la vendedora no cambia el
-- estado del despacho (lo cambia el administrador o el encargado).
ALTER TABLE "Usuario" ADD COLUMN IF NOT EXISTS "bloquearEstadoDespacho" BOOLEAN NOT NULL DEFAULT false;
