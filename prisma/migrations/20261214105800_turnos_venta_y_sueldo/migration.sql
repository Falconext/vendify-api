-- Turnos de venta propios para el reporte de horarios y sueldo fijo del vendedor.
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "turnosVenta" JSONB;
ALTER TABLE "Usuario" ADD COLUMN IF NOT EXISTS "sueldoFijo" DECIMAL(12,2);
