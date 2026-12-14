-- CreateEnum
CREATE TYPE "TipoEventoTienda" AS ENUM ('VISITA', 'VER_PRODUCTO', 'AGREGAR_CARRITO', 'INICIAR_CHECKOUT');

-- AlterTable
ALTER TABLE "PedidoTienda" ADD COLUMN     "origenVisita" TEXT,
ADD COLUMN     "visitanteId" TEXT;

-- CreateTable
CREATE TABLE "EventoTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "tipo" "TipoEventoTienda" NOT NULL,
    "visitanteId" TEXT NOT NULL,
    "sesionId" TEXT NOT NULL,
    "productoId" INTEGER,
    "origen" TEXT NOT NULL,
    "dispositivo" TEXT NOT NULL,
    "clave" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventoTienda_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EventoTienda_empresaId_creadoEn_idx" ON "EventoTienda"("empresaId", "creadoEn");

-- CreateIndex
CREATE INDEX "EventoTienda_empresaId_tipo_creadoEn_idx" ON "EventoTienda"("empresaId", "tipo", "creadoEn");

-- CreateIndex
CREATE UNIQUE INDEX "EventoTienda_empresaId_clave_key" ON "EventoTienda"("empresaId", "clave");

-- AddForeignKey
ALTER TABLE "EventoTienda" ADD CONSTRAINT "EventoTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

