-- Guías recibidas: la foto de la guía física que el cliente entrega junto con
-- un equipo que deja para reparar o darle servicio (pedido de un taller que
-- perdía las guías de papel). Todo es aditivo: dos tablas nuevas y una entrada
-- del menú. Se puede correr dos veces sin romper nada.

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

-- Entrada del menú "Guías recibidas" bajo Comprobantes, justo debajo de
-- "Guías de remisión" (mismo patrón que 20261227120000_submodulo_leads_contactos):
-- se da a los planes que ya tienen el módulo y a los usuarios con lista propia
-- que ya tienen permiso a comprobantes.
SELECT setval(pg_get_serial_sequence('"SubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "SubModulo"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"PlanSubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "PlanSubModulo"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"UsuarioSubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "UsuarioSubModulo"), 0) + 1, false);

-- Lo que está debajo de Guías de remisión baja un lugar (solo la primera vez).
UPDATE "SubModulo" s SET orden = s.orden + 1
FROM "Modulo" m, "SubModulo" g
WHERE s."moduloId" = m.id AND m.codigo = 'comprobantes' AND m.producto = 'facturacion'
  AND g.codigo = 'comprobantes:guias'
  AND s.orden > g.orden
  AND NOT EXISTS (SELECT 1 FROM "SubModulo" WHERE codigo = 'comprobantes:guias-recibidas');

INSERT INTO "SubModulo" (codigo, nombre, ruta, orden, "moduloId")
SELECT 'comprobantes:guias-recibidas', 'Guías recibidas', '/administrador/facturacion/guias-recibidas',
       COALESCE((SELECT orden FROM "SubModulo" WHERE codigo = 'comprobantes:guias'), 4) + 1, m.id
FROM "Modulo" m
WHERE m.codigo = 'comprobantes' AND m.producto = 'facturacion'
  AND NOT EXISTS (SELECT 1 FROM "SubModulo" WHERE codigo = 'comprobantes:guias-recibidas')
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO "PlanSubModulo" ("planId", "subModuloId")
SELECT pm."planId", sm.id
FROM "SubModulo" sm
JOIN "PlanModulo" pm ON pm."moduloId" = sm."moduloId"
WHERE sm.codigo = 'comprobantes:guias-recibidas'
ON CONFLICT DO NOTHING;

INSERT INTO "UsuarioSubModulo" ("usuarioId", "subModuloId")
SELECT DISTINCT u.id, sm.id
FROM "SubModulo" sm
JOIN "Usuario" u ON EXISTS (SELECT 1 FROM "UsuarioSubModulo" us WHERE us."usuarioId" = u.id)
WHERE sm.codigo = 'comprobantes:guias-recibidas'
  AND (u.permisos LIKE '%"*"%' OR u.permisos LIKE '%"comprobantes"%')
ON CONFLICT DO NOTHING;
