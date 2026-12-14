-- Por qué el servidor rechazó una venta sin conexión (PRECIO_BLOQUEADO |
-- DESCUENTO_BLOQUEADO | SEDE_SIN_VENTA). Aditiva y nullable: las filas que ya
-- existen quedan en NULL y nada cambia para ellas.
ALTER TABLE "OperacionSync" ADD COLUMN IF NOT EXISTS "motivo" TEXT;
