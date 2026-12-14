-- Cupones de descuento de la tienda virtual (src/tienda/cupones).
-- Aditiva: columnas nuevas con default en PedidoTienda y una tabla nueva.
-- Sin cupón, los pedidos quedan idénticos (cuponId NULL, descuentoCupon 0).

-- CreateEnum
CREATE TYPE "TipoCuponTienda" AS ENUM ('PORCENTAJE', 'MONTO_FIJO', 'ENVIO_GRATIS');

-- CreateEnum
CREATE TYPE "AlcanceCuponTienda" AS ENUM ('TODO', 'CATEGORIAS', 'PRODUCTOS');

-- AlterTable
ALTER TABLE "PedidoTienda" ADD COLUMN     "cuponCodigo" TEXT,
ADD COLUMN     "cuponId" INTEGER,
ADD COLUMN     "descuentoCupon" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "CuponTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "codigo" TEXT NOT NULL,
    "descripcion" TEXT,
    "tipo" "TipoCuponTienda" NOT NULL,
    "valor" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "montoMinimo" DECIMAL(10,2),
    "descuentoMaximo" DECIMAL(10,2),
    "fechaInicio" TIMESTAMP(3),
    "fechaFin" TIMESTAMP(3),
    "usosMaximos" INTEGER,
    "usosPorCliente" INTEGER,
    "soloPrimeraCompra" BOOLEAN NOT NULL DEFAULT false,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "alcance" "AlcanceCuponTienda" NOT NULL DEFAULT 'TODO',
    "categoriaIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "productoIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CuponTienda_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CuponTienda_empresaId_activo_idx" ON "CuponTienda"("empresaId", "activo");

-- CreateIndex
CREATE UNIQUE INDEX "CuponTienda_empresaId_codigo_key" ON "CuponTienda"("empresaId", "codigo");

-- CreateIndex
CREATE INDEX "PedidoTienda_cuponId_idx" ON "PedidoTienda"("cuponId");

-- AddForeignKey
ALTER TABLE "PedidoTienda" ADD CONSTRAINT "PedidoTienda_cuponId_fkey" FOREIGN KEY ("cuponId") REFERENCES "CuponTienda"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CuponTienda" ADD CONSTRAINT "CuponTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

