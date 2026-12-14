-- Retención de la tienda virtual (src/tienda/retencion): cuenta del comprador
-- sin contraseña, carritos abandonados con consentimiento, suscriptores del
-- popup de bienvenida y su configuración. ADITIVA: tablas nuevas y una
-- columna nullable en PedidoTienda (los pedidos existentes quedan como invitado).

-- CreateEnum
CREATE TYPE "CanalRetencionTienda" AS ENUM ('WHATSAPP', 'EMAIL');

-- CreateEnum
CREATE TYPE "EstadoCarritoAbandonado" AS ENUM ('PENDIENTE', 'RECORDADO', 'RECUPERADO', 'COMPRADO', 'BAJA', 'VENCIDO');

-- AlterTable
ALTER TABLE "PedidoTienda" ADD COLUMN     "clienteTiendaId" INTEGER;

-- CreateTable
CREATE TABLE "ClienteTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "nombre" TEXT,
    "celular" TEXT,
    "celularVerificadoEn" TIMESTAMP(3),
    "email" TEXT,
    "emailVerificadoEn" TIMESTAMP(3),
    "documento" TEXT,
    "avisosCarrito" BOOLEAN NOT NULL DEFAULT false,
    "avisosCarritoEn" TIMESTAMP(3),
    "sesionVersion" INTEGER NOT NULL DEFAULT 0,
    "ultimoAccesoEn" TIMESTAMP(3),
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClienteTienda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DireccionClienteTienda" (
    "id" SERIAL NOT NULL,
    "clienteTiendaId" INTEGER NOT NULL,
    "etiqueta" TEXT,
    "direccion" TEXT NOT NULL,
    "referencia" TEXT,
    "predeterminada" BOOLEAN NOT NULL DEFAULT false,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DireccionClienteTienda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CodigoAccesoTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "canal" "CanalRetencionTienda" NOT NULL,
    "destino" TEXT NOT NULL,
    "codigoHash" TEXT NOT NULL,
    "intentos" INTEGER NOT NULL DEFAULT 0,
    "expiraEn" TIMESTAMP(3) NOT NULL,
    "usadoEn" TIMESTAMP(3),
    "ipHash" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CodigoAccesoTienda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CarritoAbandonadoTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "clienteTiendaId" INTEGER,
    "canal" "CanalRetencionTienda" NOT NULL,
    "nombre" TEXT,
    "celular" TEXT,
    "email" TEXT,
    "items" JSONB NOT NULL,
    "unidades" INTEGER NOT NULL DEFAULT 0,
    "subtotal" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "estado" "EstadoCarritoAbandonado" NOT NULL DEFAULT 'PENDIENTE',
    "consentimientoEn" TIMESTAMP(3) NOT NULL,
    "consentimientoTexto" TEXT NOT NULL,
    "recordatorios" INTEGER NOT NULL DEFAULT 0,
    "ultimoRecordatorioEn" TIMESTAMP(3),
    "ultimoError" TEXT,
    "abiertoEn" TIMESTAMP(3),
    "recuperadoEn" TIMESTAMP(3),
    "pedidoId" INTEGER,
    "actividadEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CarritoAbandonadoTienda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SuscriptorTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "email" TEXT,
    "celular" TEXT,
    "nombre" TEXT,
    "origen" TEXT NOT NULL DEFAULT 'POPUP',
    "consentimientoEn" TIMESTAMP(3) NOT NULL,
    "consentimientoTexto" TEXT NOT NULL,
    "cuponId" INTEGER,
    "cuponCodigo" TEXT,
    "bajaEn" TIMESTAMP(3),
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SuscriptorTienda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BajaMensajesTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "destino" TEXT NOT NULL,
    "motivo" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BajaMensajesTienda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConfigRetencionTienda" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "carritoActivo" BOOLEAN NOT NULL DEFAULT false,
    "carritoHoras" INTEGER NOT NULL DEFAULT 2,
    "carritoSegundo" BOOLEAN NOT NULL DEFAULT false,
    "carritoCuponId" INTEGER,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConfigRetencionTienda_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClienteTienda_empresaId_celular_key" ON "ClienteTienda"("empresaId", "celular");

-- CreateIndex
CREATE UNIQUE INDEX "ClienteTienda_empresaId_email_key" ON "ClienteTienda"("empresaId", "email");

-- CreateIndex
CREATE INDEX "DireccionClienteTienda_clienteTiendaId_idx" ON "DireccionClienteTienda"("clienteTiendaId");

-- CreateIndex
CREATE INDEX "CodigoAccesoTienda_empresaId_destino_creadoEn_idx" ON "CodigoAccesoTienda"("empresaId", "destino", "creadoEn");

-- CreateIndex
CREATE INDEX "CodigoAccesoTienda_ipHash_creadoEn_idx" ON "CodigoAccesoTienda"("ipHash", "creadoEn");

-- CreateIndex
CREATE INDEX "CodigoAccesoTienda_creadoEn_idx" ON "CodigoAccesoTienda"("creadoEn");

-- CreateIndex
CREATE UNIQUE INDEX "CarritoAbandonadoTienda_tokenHash_key" ON "CarritoAbandonadoTienda"("tokenHash");

-- CreateIndex
CREATE INDEX "CarritoAbandonadoTienda_empresaId_estado_idx" ON "CarritoAbandonadoTienda"("empresaId", "estado");

-- CreateIndex
CREATE INDEX "CarritoAbandonadoTienda_estado_actividadEn_idx" ON "CarritoAbandonadoTienda"("estado", "actividadEn");

-- CreateIndex
CREATE INDEX "CarritoAbandonadoTienda_empresaId_celular_idx" ON "CarritoAbandonadoTienda"("empresaId", "celular");

-- CreateIndex
CREATE INDEX "CarritoAbandonadoTienda_empresaId_email_idx" ON "CarritoAbandonadoTienda"("empresaId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "SuscriptorTienda_empresaId_email_key" ON "SuscriptorTienda"("empresaId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "SuscriptorTienda_empresaId_celular_key" ON "SuscriptorTienda"("empresaId", "celular");

-- CreateIndex
CREATE UNIQUE INDEX "BajaMensajesTienda_empresaId_destino_key" ON "BajaMensajesTienda"("empresaId", "destino");

-- CreateIndex
CREATE UNIQUE INDEX "ConfigRetencionTienda_empresaId_key" ON "ConfigRetencionTienda"("empresaId");

-- CreateIndex
CREATE INDEX "PedidoTienda_clienteTiendaId_idx" ON "PedidoTienda"("clienteTiendaId");

-- AddForeignKey
ALTER TABLE "PedidoTienda" ADD CONSTRAINT "PedidoTienda_clienteTiendaId_fkey" FOREIGN KEY ("clienteTiendaId") REFERENCES "ClienteTienda"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClienteTienda" ADD CONSTRAINT "ClienteTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DireccionClienteTienda" ADD CONSTRAINT "DireccionClienteTienda_clienteTiendaId_fkey" FOREIGN KEY ("clienteTiendaId") REFERENCES "ClienteTienda"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CodigoAccesoTienda" ADD CONSTRAINT "CodigoAccesoTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CarritoAbandonadoTienda" ADD CONSTRAINT "CarritoAbandonadoTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CarritoAbandonadoTienda" ADD CONSTRAINT "CarritoAbandonadoTienda_clienteTiendaId_fkey" FOREIGN KEY ("clienteTiendaId") REFERENCES "ClienteTienda"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuscriptorTienda" ADD CONSTRAINT "SuscriptorTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BajaMensajesTienda" ADD CONSTRAINT "BajaMensajesTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfigRetencionTienda" ADD CONSTRAINT "ConfigRetencionTienda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

