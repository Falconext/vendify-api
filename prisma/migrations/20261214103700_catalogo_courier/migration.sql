-- Respaldo de la lista de agencias de Shalom/Olva para cuando el intermediario está caído.
CREATE TABLE "CatalogoCourier" (
    "courier" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "total" INTEGER NOT NULL DEFAULT 0,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CatalogoCourier_pkey" PRIMARY KEY ("courier")
);
