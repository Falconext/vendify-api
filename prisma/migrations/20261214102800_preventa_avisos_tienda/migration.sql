-- AlterTable
ALTER TABLE "ItemPedidoTienda" ADD COLUMN     "esPreventa" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Producto" ADD COLUMN     "preventaActiva" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "preventaFechaLlegada" TIMESTAMP(3),
ADD COLUMN     "preventaNota" TEXT;

-- CreateTable
CREATE TABLE "AvisoStockTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "productoId" INTEGER NOT NULL,
    "celular" TEXT NOT NULL,
    "nombre" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "avisadoEn" TIMESTAMP(3),

    CONSTRAINT "AvisoStockTienda_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AvisoStockTienda_empresaId_avisadoEn_idx" ON "AvisoStockTienda"("empresaId", "avisadoEn");

-- CreateIndex
CREATE UNIQUE INDEX "AvisoStockTienda_productoId_celular_key" ON "AvisoStockTienda"("productoId", "celular");

-- AddForeignKey
ALTER TABLE "AvisoStockTienda" ADD CONSTRAINT "AvisoStockTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AvisoStockTienda" ADD CONSTRAINT "AvisoStockTienda_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "Producto"("id") ON DELETE CASCADE ON UPDATE CASCADE;

