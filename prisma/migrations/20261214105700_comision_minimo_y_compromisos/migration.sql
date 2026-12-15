-- Comisión desde el pedido N° del día y compromisos mensuales (préstamo, alquiler).
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "comisionDesdePedido" INTEGER;

CREATE TABLE IF NOT EXISTS "CompromisoMensual" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "nombre" TEXT NOT NULL,
    "monto" DECIMAL(12,2) NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompromisoMensual_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "CompromisoMensual_empresaId_activo_idx" ON "CompromisoMensual"("empresaId", "activo");

DO $$ BEGIN
  ALTER TABLE "CompromisoMensual" ADD CONSTRAINT "CompromisoMensual_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
