-- PUNTO FERRETERO 10-12: nota de pedido / nota de venta al crédito sin fecha
-- de vencimiento. Opción por empresa, apagada por defecto.
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "creditoNotasSinVencimiento" BOOLEAN NOT NULL DEFAULT false;
