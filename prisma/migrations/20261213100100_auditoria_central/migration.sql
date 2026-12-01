-- Auditoría central: quién hizo qué, cuándo, y el antes/después.
CREATE TABLE IF NOT EXISTS "Auditoria" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "sedeId" INTEGER,
    "usuarioId" INTEGER,
    "usuarioNombre" TEXT NOT NULL,
    "modulo" TEXT NOT NULL,
    "accion" TEXT NOT NULL,
    "entidad" TEXT,
    "entidadId" TEXT,
    "descripcion" TEXT NOT NULL,
    "antes" JSONB,
    "despues" JSONB,
    "ip" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Auditoria_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Auditoria_empresaId_creadoEn_idx" ON "Auditoria"("empresaId", "creadoEn");
CREATE INDEX IF NOT EXISTS "Auditoria_empresaId_modulo_creadoEn_idx" ON "Auditoria"("empresaId", "modulo", "creadoEn");
CREATE INDEX IF NOT EXISTS "Auditoria_empresaId_usuarioId_creadoEn_idx" ON "Auditoria"("empresaId", "usuarioId", "creadoEn");
CREATE INDEX IF NOT EXISTS "Auditoria_empresaId_entidad_entidadId_idx" ON "Auditoria"("empresaId", "entidad", "entidadId");

DO $$ BEGIN
  ALTER TABLE "Auditoria" ADD CONSTRAINT "Auditoria_empresaId_fkey"
    FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
