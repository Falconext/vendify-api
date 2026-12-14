-- Cupones y promociones avanzados (src/tienda/cupones, src/tienda/promociones).
-- Aditiva: columnas con default, un valor de enum nuevo, un índice y una FK.
--  - CuponTienda: reglas de combinación y lotes de códigos únicos (fila padre
--    `esLote` + filas hijas con `cuponPadreId`).
--  - PromocionTienda: AUTOMATICO_MONTO_PEDIDO ("S/ 20 en compras desde S/ 150")
--    y si se suma a las promos de línea.
--  - PedidoTienda: hasta dos cupones (`cuponIds`, `cuponesAplicados`).
-- Los pedidos que ya tenían cupón pasan su `cuponId` a `cuponIds` (los usos se
-- cuentan igual que antes).

-- AlterEnum
ALTER TYPE "TipoPromocionTienda" ADD VALUE 'AUTOMATICO_MONTO_PEDIDO';

-- AlterTable
ALTER TABLE "PedidoTienda" ADD COLUMN     "cuponIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
ADD COLUMN     "cuponesAplicados" JSONB;

-- AlterTable
ALTER TABLE "CuponTienda" ADD COLUMN     "combinaConCupones" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "combinaConEnvioGratis" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "combinaConPromociones" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "cuponPadreId" INTEGER,
ADD COLUMN     "esLote" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "loteConfig" JSONB;

-- AlterTable
ALTER TABLE "PromocionTienda" ADD COLUMN     "combinableConPromociones" BOOLEAN NOT NULL DEFAULT true;

-- CreateIndex
CREATE INDEX "PedidoTienda_cuponIds_idx" ON "PedidoTienda" USING GIN ("cuponIds");

-- CreateIndex
CREATE INDEX "CuponTienda_cuponPadreId_idx" ON "CuponTienda"("cuponPadreId");

-- AddForeignKey
ALTER TABLE "CuponTienda" ADD CONSTRAINT "CuponTienda_cuponPadreId_fkey" FOREIGN KEY ("cuponPadreId") REFERENCES "CuponTienda"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: los pedidos con cupón de antes cuentan en `cuponIds`.
UPDATE "PedidoTienda" SET "cuponIds" = ARRAY["cuponId"] WHERE "cuponId" IS NOT NULL AND COALESCE(cardinality("cuponIds"), 0) = 0;
