-- PUNTO FERRETERO fase 2. Solo columnas nuevas, todas opcionales o con valor
-- por defecto: no cambia nada de lo que ya existe.

-- Medidas del producto, para armar solo el paquete del envío.
ALTER TABLE "Producto" ADD COLUMN IF NOT EXISTS "altoCm" DECIMAL(65,30);
ALTER TABLE "Producto" ADD COLUMN IF NOT EXISTS "anchoCm" DECIMAL(65,30);
ALTER TABLE "Producto" ADD COLUMN IF NOT EXISTS "largoCm" DECIMAL(65,30);

-- Medidas del paquete y datos de la entrega a domicilio.
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "altoCm" DOUBLE PRECISION;
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "anchoCm" DOUBLE PRECISION;
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "largoCm" DOUBLE PRECISION;
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "provincia" TEXT;
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "departamento" TEXT;
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "referencia" TEXT;
ALTER TABLE "Cliente" ADD COLUMN IF NOT EXISTS "referencia" TEXT;

-- Fotos antes del despacho, aparte de la prueba de entrega.
ALTER TABLE "EvidenciaEntrega" ADD COLUMN IF NOT EXISTS "etapa" TEXT NOT NULL DEFAULT 'ENTREGA';

-- N° de operación único por pago (opcional por empresa).
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "nroOperacionUnico" BOOLEAN NOT NULL DEFAULT false;
