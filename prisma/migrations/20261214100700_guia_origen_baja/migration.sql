-- Guía de remisión: documento de origen, stock descontado por la guía y baja con motivo.
ALTER TABLE "GuiaRemision" ADD COLUMN "comprobanteOrigenId" INTEGER;
ALTER TABLE "GuiaRemision" ADD COLUMN "stockDescontado" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "GuiaRemision" ADD COLUMN "bajaEn" TIMESTAMP(3);
ALTER TABLE "GuiaRemision" ADD COLUMN "bajaMotivo" TEXT;
ALTER TABLE "GuiaRemision" ADD COLUMN "bajaUsuarioId" INTEGER;
CREATE INDEX "GuiaRemision_comprobanteOrigenId_idx" ON "GuiaRemision"("comprobanteOrigenId");
