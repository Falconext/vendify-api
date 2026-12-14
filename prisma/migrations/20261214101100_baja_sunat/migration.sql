-- Baja de boletas y facturas en SUNAT sin nota de crédito (comunicación de baja / resumen diario).
CREATE TABLE "BajaSunat" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "comprobanteId" INTEGER NOT NULL,
    "tipo" TEXT NOT NULL,
    "identificador" TEXT NOT NULL,
    "fechaGeneracion" TEXT NOT NULL,
    "correlativo" INTEGER NOT NULL,
    "motivo" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'ENVIANDO',
    "ticket" TEXT,
    "mensaje" TEXT,
    "respuesta" JSONB,
    "usuarioId" INTEGER,
    "usuarioNombre" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BajaSunat_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BajaSunat_empresaId_tipo_fechaGeneracion_correlativo_key" ON "BajaSunat"("empresaId", "tipo", "fechaGeneracion", "correlativo");
CREATE INDEX "BajaSunat_comprobanteId_idx" ON "BajaSunat"("comprobanteId");
CREATE INDEX "BajaSunat_estado_idx" ON "BajaSunat"("estado");
ALTER TABLE "BajaSunat" ADD CONSTRAINT "BajaSunat_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BajaSunat" ADD CONSTRAINT "BajaSunat_comprobanteId_fkey" FOREIGN KEY ("comprobanteId") REFERENCES "Comprobante"("id") ON DELETE CASCADE ON UPDATE CASCADE;
