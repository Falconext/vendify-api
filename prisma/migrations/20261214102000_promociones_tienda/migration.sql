-- Promociones automáticas de la tienda virtual (src/tienda/promociones).
-- Aditiva: tabla nueva y columnas con default en PedidoTienda e ItemPedidoTienda.
-- Sin promociones, los pedidos quedan idénticos (descuentos en 0, sin desglose).

-- CreateEnum
CREATE TYPE "TipoPromocionTienda" AS ENUM ('AUTOMATICO_PORCENTAJE', 'AUTOMATICO_MONTO', 'COMPRA_X_LLEVA_Y');

-- CreateEnum
CREATE TYPE "BeneficioPromocionTienda" AS ENUM ('GRATIS', 'PORCENTAJE', 'PRECIO_FIJO');

-- CreateEnum
CREATE TYPE "AlcancePromocionTienda" AS ENUM ('TODO', 'CATEGORIAS', 'PRODUCTOS');

-- AlterTable
ALTER TABLE "PedidoTienda" ADD COLUMN     "descuentoPromociones" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "promocionIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
ADD COLUMN     "promocionesAplicadas" JSONB;

-- AlterTable
ALTER TABLE "ItemPedidoTienda" ADD COLUMN     "descuentoPromocion" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "PromocionTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "nombre" TEXT NOT NULL,
    "descripcion" TEXT,
    "tipo" "TipoPromocionTienda" NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "prioridad" INTEGER NOT NULL DEFAULT 0,
    "fechaInicio" TIMESTAMP(3),
    "fechaFin" TIMESTAMP(3),
    "valor" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "montoMinimo" DECIMAL(10,2),
    "usosMaximos" INTEGER,
    "combinableConCupon" BOOLEAN NOT NULL DEFAULT false,
    "alcance" "AlcancePromocionTienda" NOT NULL DEFAULT 'TODO',
    "categoriaIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "productoIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "cantidadCompra" INTEGER NOT NULL DEFAULT 1,
    "cantidadLleva" INTEGER NOT NULL DEFAULT 1,
    "llevaIgualCompra" BOOLEAN NOT NULL DEFAULT true,
    "llevaAlcance" "AlcancePromocionTienda" NOT NULL DEFAULT 'TODO',
    "llevaCategoriaIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "llevaProductoIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "beneficio" "BeneficioPromocionTienda" NOT NULL DEFAULT 'GRATIS',
    "maxAplicaciones" INTEGER,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PromocionTienda_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PromocionTienda_empresaId_activo_idx" ON "PromocionTienda"("empresaId", "activo");

-- CreateIndex
CREATE INDEX "PedidoTienda_promocionIds_idx" ON "PedidoTienda" USING GIN ("promocionIds");

-- AddForeignKey
ALTER TABLE "PromocionTienda" ADD CONSTRAINT "PromocionTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

