-- Tienda → Cupones entra al menú como submódulo (Sistema → Módulos), igual
-- que el resto: se da a todo plan y usuario que ya tiene Tienda Virtual.

-- Secuencias alineadas antes de insertar.
SELECT setval(pg_get_serial_sequence('"SubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "SubModulo"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"PlanSubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "PlanSubModulo"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"UsuarioSubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "UsuarioSubModulo"), 0) + 1, false);

CREATE TEMP TABLE "_submodulos_menu" (modulo TEXT, codigo TEXT, nombre TEXT, ruta TEXT, orden INT);
INSERT INTO "_submodulos_menu" (modulo, codigo, nombre, ruta, orden) VALUES
  ('tienda', 'tienda:cupones', 'Cupones', '/administrador/tienda/cupones', 4);

-- Solo los que todavía no existen: los que ya están quedan como los dejó el admin.
CREATE TEMP TABLE "_submodulos_nuevos" AS
SELECT s.* FROM "_submodulos_menu" s
WHERE NOT EXISTS (SELECT 1 FROM "SubModulo" sm WHERE sm.codigo = s.codigo);

INSERT INTO "SubModulo" (codigo, nombre, ruta, orden, "moduloId")
SELECT n.codigo, n.nombre, n.ruta, n.orden, m.id
FROM "_submodulos_nuevos" n
JOIN "Modulo" m ON m.codigo = n.modulo AND m.producto = 'facturacion'
ON CONFLICT (codigo) DO NOTHING;

-- 1. Planes que ya tienen el módulo padre.
INSERT INTO "PlanSubModulo" ("planId", "subModuloId")
SELECT pm."planId", sm.id
FROM "_submodulos_nuevos" n
JOIN "SubModulo" sm ON sm.codigo = n.codigo
JOIN "PlanModulo" pm ON pm."moduloId" = sm."moduloId"
ON CONFLICT DO NOTHING;

--    También los planes que ya eligieron algún submódulo de ese módulo: con
--    una lista propia, lo que no está en ella deja de verse.
INSERT INTO "PlanSubModulo" ("planId", "subModuloId")
SELECT DISTINCT psm."planId", sm.id
FROM "_submodulos_nuevos" n
JOIN "SubModulo" sm ON sm.codigo = n.codigo
JOIN "SubModulo" hermano ON hermano."moduloId" = sm."moduloId" AND hermano.id <> sm.id
JOIN "PlanSubModulo" psm ON psm."subModuloId" = hermano.id
ON CONFLICT DO NOTHING;

-- 2. Usuarios con lista de submódulos propia y permiso al módulo padre
--    (`permisos` es un arreglo JSON en texto: ["kardex", …] o ["*"]).
INSERT INTO "UsuarioSubModulo" ("usuarioId", "subModuloId")
SELECT DISTINCT u.id, sm.id
FROM "_submodulos_nuevos" n
JOIN "SubModulo" sm ON sm.codigo = n.codigo
JOIN "Modulo" m ON m.id = sm."moduloId"
JOIN "Usuario" u ON EXISTS (SELECT 1 FROM "UsuarioSubModulo" us WHERE us."usuarioId" = u.id)
WHERE u.permisos LIKE '%"*"%' OR u.permisos LIKE '%"' || m.codigo || '"%'
ON CONFLICT DO NOTHING;

DROP TABLE "_submodulos_nuevos";
DROP TABLE "_submodulos_menu";
