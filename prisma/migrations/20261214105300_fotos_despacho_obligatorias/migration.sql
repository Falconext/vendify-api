-- PUNTO FERRETERO 10-12: fotos del despacho obligatorias en envíos por agencia,
-- con aviso a la vendedora. Opción por empresa, apagada por defecto.
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "fotosDespachoObligatorias" BOOLEAN NOT NULL DEFAULT false;
