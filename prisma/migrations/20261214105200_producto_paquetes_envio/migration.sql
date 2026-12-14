-- Paquetes en que viaja una unidad del producto (opcional). Solo una columna
-- nueva y vacía: no cambia nada de lo que ya existe.
ALTER TABLE "Producto" ADD COLUMN IF NOT EXISTS "paquetesEnvio" INTEGER;
