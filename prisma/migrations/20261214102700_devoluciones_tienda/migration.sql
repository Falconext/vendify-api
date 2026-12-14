-- CreateEnum
CREATE TYPE "EstadoDevolucionTienda" AS ENUM ('SOLICITADA', 'APROBADA', 'RECHAZADA', 'RECIBIDA', 'RESUELTA');

-- CreateEnum
CREATE TYPE "TipoDevolucionTienda" AS ENUM ('DEVOLUCION', 'CAMBIO');

-- CreateEnum
CREATE TYPE "ResolucionDevolucionTienda" AS ENUM ('REEMBOLSO', 'SALDO_A_FAVOR', 'CAMBIO');

-- CreateTable
CREATE TABLE "ConfigDevolucionesTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT false,
    "diasParaPedir" INTEGER NOT NULL DEFAULT 7,
    "permiteCambio" BOOLEAN NOT NULL DEFAULT true,
    "permiteReembolso" BOOLEAN NOT NULL DEFAULT true,
    "permiteSaldo" BOOLEAN NOT NULL DEFAULT true,
    "instrucciones" TEXT,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConfigDevolucionesTienda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DevolucionTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "pedidoId" INTEGER NOT NULL,
    "codigo" TEXT NOT NULL,
    "estado" "EstadoDevolucionTienda" NOT NULL DEFAULT 'SOLICITADA',
    "tipo" "TipoDevolucionTienda" NOT NULL,
    "motivo" TEXT NOT NULL,
    "comentario" TEXT,
    "fotos" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "items" JSONB NOT NULL,
    "montoSugerido" DECIMAL(10,2) NOT NULL,
    "resolucion" "ResolucionDevolucionTienda",
    "montoResuelto" DECIMAL(10,2),
    "respuesta" TEXT,
    "notaInterna" TEXT,
    "stockReingresado" BOOLEAN NOT NULL DEFAULT false,
    "giftCardId" INTEGER,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DevolucionTienda_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ConfigDevolucionesTienda_empresaId_key" ON "ConfigDevolucionesTienda"("empresaId");

-- CreateIndex
CREATE UNIQUE INDEX "DevolucionTienda_codigo_key" ON "DevolucionTienda"("codigo");

-- CreateIndex
CREATE INDEX "DevolucionTienda_empresaId_estado_idx" ON "DevolucionTienda"("empresaId", "estado");

-- CreateIndex
CREATE INDEX "DevolucionTienda_pedidoId_idx" ON "DevolucionTienda"("pedidoId");

-- AddForeignKey
ALTER TABLE "ConfigDevolucionesTienda" ADD CONSTRAINT "ConfigDevolucionesTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DevolucionTienda" ADD CONSTRAINT "DevolucionTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DevolucionTienda" ADD CONSTRAINT "DevolucionTienda_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "PedidoTienda"("id") ON DELETE CASCADE ON UPDATE CASCADE;

