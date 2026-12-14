-- Perfil → Configuración → "Mis precios son sin IGV".
-- Default false: todas las empresas siguen con precios que ya incluyen IGV.
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "preciosSinIgv" BOOLEAN NOT NULL DEFAULT false;
