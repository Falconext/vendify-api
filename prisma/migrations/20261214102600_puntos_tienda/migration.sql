-- CreateEnum
CREATE TYPE "TipoMovimientoPuntos" AS ENUM ('GANADOS', 'CANJE', 'DEVOLUCION', 'AJUSTE', 'BIENVENIDA');

-- AlterTable
ALTER TABLE "ClienteTienda" ADD COLUMN     "puntos" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "PedidoTienda" ADD COLUMN     "descuentoPuntos" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "puntosCanjeados" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "puntosGanados" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ProgramaPuntosTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT false,
    "puntosPorSol" DECIMAL(10,2) NOT NULL DEFAULT 1,
    "valorPunto" DECIMAL(10,4) NOT NULL DEFAULT 0.05,
    "minimoCanje" INTEGER NOT NULL DEFAULT 100,
    "maxPorcentaje" INTEGER NOT NULL DEFAULT 50,
    "puntosBienvenida" INTEGER NOT NULL DEFAULT 0,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProgramaPuntosTienda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MovimientoPuntosTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "clienteTiendaId" INTEGER NOT NULL,
    "tipo" "TipoMovimientoPuntos" NOT NULL,
    "puntos" INTEGER NOT NULL,
    "saldoDespues" INTEGER NOT NULL,
    "pedidoId" INTEGER,
    "usuarioId" INTEGER,
    "nota" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MovimientoPuntosTienda_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProgramaPuntosTienda_empresaId_key" ON "ProgramaPuntosTienda"("empresaId");

-- CreateIndex
CREATE INDEX "MovimientoPuntosTienda_clienteTiendaId_idx" ON "MovimientoPuntosTienda"("clienteTiendaId");

-- CreateIndex
CREATE INDEX "MovimientoPuntosTienda_pedidoId_idx" ON "MovimientoPuntosTienda"("pedidoId");

-- CreateIndex
CREATE INDEX "MovimientoPuntosTienda_empresaId_creadoEn_idx" ON "MovimientoPuntosTienda"("empresaId", "creadoEn");

-- AddForeignKey
ALTER TABLE "ProgramaPuntosTienda" ADD CONSTRAINT "ProgramaPuntosTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoPuntosTienda" ADD CONSTRAINT "MovimientoPuntosTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimientoPuntosTienda" ADD CONSTRAINT "MovimientoPuntosTienda_clienteTiendaId_fkey" FOREIGN KEY ("clienteTiendaId") REFERENCES "ClienteTienda"("id") ON DELETE CASCADE ON UPDATE CASCADE;

