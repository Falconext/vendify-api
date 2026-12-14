-- Guías recibidas: la foto de la guía física que el cliente entrega junto con
-- un equipo que deja para reparar o darle servicio (pedido de un taller que
-- perdía las guías de papel). Va como pestaña "Recibidas" dentro de Guías de
-- remisión, sin entrada propia en el menú. Todo es aditivo: dos tablas nuevas
-- y la característica del plan. Se puede correr dos veces sin romper nada.

CREATE TABLE IF NOT EXISTS "GuiaRecibida" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "sedeId" INTEGER,
    "clienteId" INTEGER,
    "clienteNombre" TEXT,
    "numero" TEXT,
    "fecha" DATE NOT NULL,
    "equipo" TEXT,
    "nota" TEXT,
    "usuarioId" INTEGER,
    "usuarioNombre" TEXT,
    "anuladaEn" TIMESTAMP(3),
    "anuladaPor" TEXT,
    "motivoAnulacion" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GuiaRecibida_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "GuiaRecibida_empresaId_fecha_idx" ON "GuiaRecibida"("empresaId", "fecha");
CREATE INDEX IF NOT EXISTS "GuiaRecibida_empresaId_clienteId_idx" ON "GuiaRecibida"("empresaId", "clienteId");
CREATE INDEX IF NOT EXISTS "GuiaRecibida_empresaId_numero_idx" ON "GuiaRecibida"("empresaId", "numero");

CREATE TABLE IF NOT EXISTS "GuiaRecibidaFoto" (
    "id" SERIAL NOT NULL,
    "guiaId" INTEGER NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "quitadaEn" TIMESTAMP(3),
    "quitadaPor" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GuiaRecibidaFoto_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "GuiaRecibidaFoto_guiaId_idx" ON "GuiaRecibidaFoto"("guiaId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'GuiaRecibida_clienteId_fkey') THEN
    ALTER TABLE "GuiaRecibida"
      ADD CONSTRAINT "GuiaRecibida_clienteId_fkey"
      FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'GuiaRecibidaFoto_guiaId_fkey') THEN
    ALTER TABLE "GuiaRecibidaFoto"
      ADD CONSTRAINT "GuiaRecibidaFoto_guiaId_fkey"
      FOREIGN KEY ("guiaId") REFERENCES "GuiaRecibida"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Característica del plan `tieneGuiasRecibidas` (Sistema → Planes). El backfill
-- la enciende en los planes Corporativo, igual que la Agenda
-- (20261104120200_agenda). El resto se enciende a mano.
-- Secuencia alineada antes de insertar.
SELECT setval(pg_get_serial_sequence('"PlanFeature"', 'id'), COALESCE((SELECT MAX(id) FROM "PlanFeature"), 0) + 1, false);

INSERT INTO "PlanFeature" ("planId", "featureKey", "enabled", "createdAt", "updatedAt")
SELECT p.id, 'tieneGuiasRecibidas', UPPER(p.nombre) LIKE '%CORPORAT%', NOW(), NOW()
FROM "Plan" p
ON CONFLICT ("planId", "featureKey") DO NOTHING;
