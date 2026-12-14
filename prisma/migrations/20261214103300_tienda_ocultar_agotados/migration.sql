-- Tienda online: no listar los productos agotados (ELEGAN, como su tienda Bsale).
ALTER TABLE "Empresa" ADD COLUMN "tiendaOcultarAgotados" BOOLEAN NOT NULL DEFAULT false;
