-- Gift cards de la tienda: saldo usable como medio de pago en el checkout.
ALTER TYPE "MedioPagoTienda" ADD VALUE IF NOT EXISTS 'GIFT_CARD';

CREATE TYPE "TipoMovimientoGiftCard" AS ENUM ('EMISION', 'CANJE', 'DEVOLUCION', 'AJUSTE');

ALTER TABLE "PedidoTienda" ADD COLUMN "montoGiftCard" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "PedidoTienda" ADD COLUMN "giftCardsAplicadas" JSONB;

CREATE TABLE "GiftCardTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "codigo" TEXT NOT NULL,
    "montoInicial" DECIMAL(10,2) NOT NULL,
    "saldo" DECIMAL(10,2) NOT NULL,
    "fechaVence" TIMESTAMP(3),
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "destinatarioNombre" TEXT,
    "destinatarioCelular" TEXT,
    "destinatarioEmail" TEXT,
    "mensaje" TEXT,
    "notaInterna" TEXT,
    "creadoPorId" INTEGER,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GiftCardTienda_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MovimientoGiftCard" (
    "id" SERIAL NOT NULL,
    "giftCardId" INTEGER NOT NULL,
    "tipo" "TipoMovimientoGiftCard" NOT NULL,
    "monto" DECIMAL(10,2) NOT NULL,
    "saldoDespues" DECIMAL(10,2) NOT NULL,
    "pedidoId" INTEGER,
    "usuarioId" INTEGER,
    "nota" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MovimientoGiftCard_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GiftCardTienda_empresaId_codigo_key" ON "GiftCardTienda"("empresaId", "codigo");
CREATE INDEX "GiftCardTienda_empresaId_activo_idx" ON "GiftCardTienda"("empresaId", "activo");
CREATE INDEX "MovimientoGiftCard_giftCardId_idx" ON "MovimientoGiftCard"("giftCardId");
CREATE INDEX "MovimientoGiftCard_pedidoId_idx" ON "MovimientoGiftCard"("pedidoId");

ALTER TABLE "GiftCardTienda" ADD CONSTRAINT "GiftCardTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MovimientoGiftCard" ADD CONSTRAINT "MovimientoGiftCard_giftCardId_fkey" FOREIGN KEY ("giftCardId") REFERENCES "GiftCardTienda"("id") ON DELETE CASCADE ON UPDATE CASCADE;
