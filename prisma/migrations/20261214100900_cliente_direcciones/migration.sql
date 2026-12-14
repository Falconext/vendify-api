-- Direcciones adicionales de clientes y proveedores (la fiscal sigue en "Cliente").
CREATE TABLE IF NOT EXISTS "ClienteDireccion" (
    "id" SERIAL NOT NULL,
    "clienteId" INTEGER NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "etiqueta" TEXT,
    "direccion" TEXT NOT NULL,
    "ubigeo" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClienteDireccion_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ClienteDireccion_clienteId_idx" ON "ClienteDireccion"("clienteId");
CREATE INDEX IF NOT EXISTS "ClienteDireccion_empresaId_idx" ON "ClienteDireccion"("empresaId");
DO $$ BEGIN
  ALTER TABLE "ClienteDireccion" ADD CONSTRAINT "ClienteDireccion_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
