-- CreateEnum
CREATE TYPE "FrecuenciaRecurrenteTienda" AS ENUM ('CADA_SEMANA', 'CADA_2_SEMANAS', 'CADA_4_SEMANAS', 'CADA_MES');

-- CreateEnum
CREATE TYPE "EstadoCompraRecurrenteTienda" AS ENUM ('ACTIVA', 'PAUSADA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "EstadoCicloRecurrenteTienda" AS ENUM ('PROCESANDO', 'GENERADO', 'SIN_STOCK', 'FALLIDO', 'OMITIDO');

-- AlterTable
ALTER TABLE "PedidoTienda" ADD COLUMN     "compraRecurrenteId" INTEGER,
ADD COLUMN     "descuentoRecurrente" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "PlanRecurrenteProducto" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "productoId" INTEGER NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "frecuencias" "FrecuenciaRecurrenteTienda"[],
    "descuentoPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlanRecurrenteProducto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompraRecurrenteTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "clienteTiendaId" INTEGER NOT NULL,
    "productoId" INTEGER NOT NULL,
    "varianteId" INTEGER,
    "cantidad" INTEGER NOT NULL,
    "frecuencia" "FrecuenciaRecurrenteTienda" NOT NULL,
    "estado" "EstadoCompraRecurrenteTienda" NOT NULL DEFAULT 'ACTIVA',
    "proximaFecha" DATE NOT NULL,
    "diaMes" INTEGER NOT NULL,
    "tipoEntrega" "TipoEntrega" NOT NULL DEFAULT 'RECOJO',
    "direccion" TEXT,
    "referencia" TEXT,
    "ubigeoEnvio" TEXT,
    "medioPago" "MedioPagoTienda" NOT NULL,
    "sedeId" INTEGER,
    "pedidosGenerados" INTEGER NOT NULL DEFAULT 0,
    "ultimoPedidoId" INTEGER,
    "ultimoAviso" TEXT,
    "pausadaEn" TIMESTAMP(3),
    "canceladaEn" TIMESTAMP(3),
    "canceladaPor" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompraRecurrenteTienda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CicloCompraRecurrenteTienda" (
    "id" SERIAL NOT NULL,
    "compraRecurrenteId" INTEGER NOT NULL,
    "fechaCiclo" DATE NOT NULL,
    "estado" "EstadoCicloRecurrenteTienda" NOT NULL DEFAULT 'PROCESANDO',
    "intentos" INTEGER NOT NULL DEFAULT 0,
    "pedidoId" INTEGER,
    "motivo" TEXT,
    "reintentarEn" TIMESTAMP(3),
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CicloCompraRecurrenteTienda_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlanRecurrenteProducto_productoId_key" ON "PlanRecurrenteProducto"("productoId");

-- CreateIndex
CREATE INDEX "PlanRecurrenteProducto_empresaId_activo_idx" ON "PlanRecurrenteProducto"("empresaId", "activo");

-- CreateIndex
CREATE INDEX "CompraRecurrenteTienda_estado_proximaFecha_idx" ON "CompraRecurrenteTienda"("estado", "proximaFecha");

-- CreateIndex
CREATE INDEX "CompraRecurrenteTienda_empresaId_estado_idx" ON "CompraRecurrenteTienda"("empresaId", "estado");

-- CreateIndex
CREATE INDEX "CompraRecurrenteTienda_clienteTiendaId_idx" ON "CompraRecurrenteTienda"("clienteTiendaId");

-- CreateIndex
CREATE UNIQUE INDEX "CicloCompraRecurrenteTienda_compraRecurrenteId_fechaCiclo_key" ON "CicloCompraRecurrenteTienda"("compraRecurrenteId", "fechaCiclo");

-- CreateIndex
CREATE INDEX "PedidoTienda_compraRecurrenteId_idx" ON "PedidoTienda"("compraRecurrenteId");

-- AddForeignKey
ALTER TABLE "PedidoTienda" ADD CONSTRAINT "PedidoTienda_compraRecurrenteId_fkey" FOREIGN KEY ("compraRecurrenteId") REFERENCES "CompraRecurrenteTienda"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanRecurrenteProducto" ADD CONSTRAINT "PlanRecurrenteProducto_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanRecurrenteProducto" ADD CONSTRAINT "PlanRecurrenteProducto_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "Producto"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompraRecurrenteTienda" ADD CONSTRAINT "CompraRecurrenteTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompraRecurrenteTienda" ADD CONSTRAINT "CompraRecurrenteTienda_clienteTiendaId_fkey" FOREIGN KEY ("clienteTiendaId") REFERENCES "ClienteTienda"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompraRecurrenteTienda" ADD CONSTRAINT "CompraRecurrenteTienda_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "Producto"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CicloCompraRecurrenteTienda" ADD CONSTRAINT "CicloCompraRecurrenteTienda_compraRecurrenteId_fkey" FOREIGN KEY ("compraRecurrenteId") REFERENCES "CompraRecurrenteTienda"("id") ON DELETE CASCADE ON UPDATE CASCADE;

