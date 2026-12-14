-- Hoja de etiquetas por pedido guardada por empresa (antes solo en el navegador).
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "etiquetasConfig" JSONB;
