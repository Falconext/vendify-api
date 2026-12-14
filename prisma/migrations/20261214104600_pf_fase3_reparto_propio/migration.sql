-- PUNTO FERRETERO fase 3: reparto propio (sin GPS).
-- Todo es opt-in y aditivo: columnas nuevas con default, sin tocar el enum
-- "EstadoDespacho". Se puede correr dos veces sin romper nada.

-- Usuario: jefe de reparto y vínculo con su repartidor (motorizado con cuenta).
ALTER TABLE "Usuario" ADD COLUMN IF NOT EXISTS "jefeReparto" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Usuario" ADD COLUMN IF NOT EXISTS "repartidorId" INTEGER;

-- Un repartidor tiene a lo más un usuario.
CREATE UNIQUE INDEX IF NOT EXISTS "Usuario_repartidorId_key" ON "Usuario"("repartidorId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Usuario_repartidorId_fkey'
  ) THEN
    ALTER TABLE "Usuario"
      ADD CONSTRAINT "Usuario_repartidorId_fkey"
      FOREIGN KEY ("repartidorId") REFERENCES "Repartidor"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Despacho: intento fallido de entrega.
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "noEntregadoEn" TIMESTAMP(3);
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "noEntregadoMotivo" TEXT;
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "intentosEntrega" INTEGER NOT NULL DEFAULT 0;

-- Despacho: cobro contraentrega declarado por el motorizado y confirmado por el jefe.
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "cobroDeclaradoMonto" DOUBLE PRECISION;
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "cobroDeclaradoMedio" TEXT;
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "cobroDeclaradoReferencia" TEXT;
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "cobroDeclaradoEn" TIMESTAMP(3);
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "cobroDeclaradoPor" TEXT;
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "cobroConfirmadoEn" TIMESTAMP(3);
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "cobroConfirmadoPor" TEXT;

-- Entrada del menú "Reparto propio" bajo Ventas (mismo patrón que
-- 20261220000000_submodulos_del_menu). El panel la muestra solo al
-- administrador y a quien sea jefe de reparto (SUBMODULE_META).
SELECT setval(pg_get_serial_sequence('"SubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "SubModulo"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"PlanSubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "PlanSubModulo"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"UsuarioSubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "UsuarioSubModulo"), 0) + 1, false);

INSERT INTO "SubModulo" (codigo, nombre, ruta, orden, "moduloId")
SELECT 'ventas:reparto', 'Reparto propio', '/administrador/reparto', 5, m.id
FROM "Modulo" m WHERE m.codigo = 'ventas' AND m.producto = 'facturacion'
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO "PlanSubModulo" ("planId", "subModuloId")
SELECT pm."planId", sm.id FROM "SubModulo" sm
JOIN "PlanModulo" pm ON pm."moduloId" = sm."moduloId"
WHERE sm.codigo = 'ventas:reparto' ON CONFLICT DO NOTHING;

INSERT INTO "UsuarioSubModulo" ("usuarioId", "subModuloId")
SELECT DISTINCT u.id, sm.id FROM "SubModulo" sm
JOIN "Usuario" u ON EXISTS (SELECT 1 FROM "UsuarioSubModulo" us WHERE us."usuarioId" = u.id)
WHERE sm.codigo = 'ventas:reparto' AND (u.permisos LIKE '%"*"%' OR u.permisos LIKE '%"ventas"%')
ON CONFLICT DO NOTHING;
