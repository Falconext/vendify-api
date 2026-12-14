-- GRE-T: transporte subcontratado y pagador del flete
ALTER TABLE "GuiaRemision" ADD COLUMN "transporteSubcontratado" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "GuiaRemision" ADD COLUMN "subcontratadorNumDoc" TEXT;
ALTER TABLE "GuiaRemision" ADD COLUMN "subcontratadorRazonSocial" TEXT;
ALTER TABLE "GuiaRemision" ADD COLUMN "pagadorFlete" TEXT;
