-- AlterTable
ALTER TABLE "GiftCardTienda" ADD COLUMN     "compradorCelular" TEXT,
ADD COLUMN     "compradorNombre" TEXT,
ADD COLUMN     "medioPagoCompra" TEXT,
ADD COLUMN     "origen" TEXT NOT NULL DEFAULT 'PANEL',
ADD COLUMN     "pendientePago" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ConfigVentaGiftCardTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT false,
    "montos" INTEGER[] DEFAULT ARRAY[50, 100, 200]::INTEGER[],
    "montoLibre" BOOLEAN NOT NULL DEFAULT true,
    "montoMin" INTEGER NOT NULL DEFAULT 20,
    "montoMax" INTEGER NOT NULL DEFAULT 1000,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConfigVentaGiftCardTienda_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ConfigVentaGiftCardTienda_empresaId_key" ON "ConfigVentaGiftCardTienda"("empresaId");

-- AddForeignKey
ALTER TABLE "ConfigVentaGiftCardTienda" ADD CONSTRAINT "ConfigVentaGiftCardTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

