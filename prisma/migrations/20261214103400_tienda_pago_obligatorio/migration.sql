-- Tienda web: exigir pago (total o adelanto) con captura del voucher.
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "tiendaExigePago" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "tiendaAdelantoMinimoPct" INTEGER;
ALTER TABLE "PedidoTienda" ADD COLUMN IF NOT EXISTS "voucherPagoUrl" TEXT;
ALTER TABLE "PedidoTienda" ADD COLUMN IF NOT EXISTS "nroOperacionPago" TEXT;
