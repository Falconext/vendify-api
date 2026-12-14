-- Vendedora: solo notas de pedido e inventario de solo lectura (PUNTO FERRETERO).
ALTER TABLE "Usuario" ADD COLUMN "soloNotasPedido" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Usuario" ADD COLUMN "inventarioSoloLectura" BOOLEAN NOT NULL DEFAULT false;
