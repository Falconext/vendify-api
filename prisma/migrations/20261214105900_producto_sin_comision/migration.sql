-- Producto que no paga comisión al vendedor (delivery, servicios). Apagado por defecto.
ALTER TABLE "Producto" ADD COLUMN IF NOT EXISTS "sinComision" BOOLEAN NOT NULL DEFAULT false;
