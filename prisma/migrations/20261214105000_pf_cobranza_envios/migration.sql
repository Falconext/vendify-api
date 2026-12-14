-- PF fase 5: opciones por empresa (apagadas por defecto) y agencias propias.
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "notaCobranzaDetalle" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "adelantoConVoucher" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "agenciasPropiasActivo" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "productoDatosLogisticosPos" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "whatsappBotonesNota" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "filtrosFechaRapidos" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "urlResenaNegocio" TEXT;
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "mensajeResena" TEXT;
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "mensajePedidoRecibido" TEXT;
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "mensajePedidoEnviado" TEXT;

CREATE TABLE IF NOT EXISTS "AgenciaTransportePropia" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "nombre" TEXT NOT NULL,
    "direccion" TEXT,
    "distrito" TEXT,
    "provincia" TEXT,
    "departamento" TEXT,
    "referencia" TEXT,
    "costoFlete" DOUBLE PRECISION,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AgenciaTransportePropia_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "AgenciaTransportePropia_empresaId_nombre_key" ON "AgenciaTransportePropia"("empresaId", "nombre");
CREATE INDEX IF NOT EXISTS "AgenciaTransportePropia_empresaId_activo_idx" ON "AgenciaTransportePropia"("empresaId", "activo");
DO $$ BEGIN
  ALTER TABLE "AgenciaTransportePropia" ADD CONSTRAINT "AgenciaTransportePropia_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
