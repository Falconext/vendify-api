-- Submódulos del menú que estaban escritos en duro en el panel (sidebarMeta
-- `extraItems`) y no existían en la tabla: no se podían quitar ni dar por plan
-- ni por usuario desde Sistema → Módulos / Planes. Se crean con su ruta y su
-- orden actual en el menú, y para que nadie pierda una entrada que hoy ve:
--   1. se asignan a todo plan que ya tiene el módulo padre;
--   2. a los usuarios con submódulos elegidos (ahí la lista manda) se les suman
--      los del módulo al que ya tienen permiso.
-- Las condiciones de rubro, rol y características del plan siguen en el panel
-- (SUBMODULE_META), igual que antes.

-- Secuencias alineadas antes de insertar.
SELECT setval(pg_get_serial_sequence('"SubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "SubModulo"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"PlanSubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "PlanSubModulo"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"UsuarioSubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "UsuarioSubModulo"), 0) + 1, false);

CREATE TEMP TABLE "_submodulos_menu" (modulo TEXT, codigo TEXT, nombre TEXT, ruta TEXT, orden INT);
INSERT INTO "_submodulos_menu" (modulo, codigo, nombre, ruta, orden) VALUES
  ('kardex', 'kardex:lotes', 'Lotes', '/administrador/kardex/lotes', 7),
  ('kardex', 'kardex:libro-control', 'Libro Control', '/administrador/kardex/libro-control', 8),
  ('kardex', 'kardex:entradas-salidas', 'Entradas y salidas', '/administrador/kardex/entradas-salidas', 9),
  ('kardex', 'kardex:mermas', 'Mermas', '/administrador/kardex/mermas', 10),
  ('kardex', 'kardex:inventario-valorizado', 'Inventario valorizado', '/administrador/kardex/inventario-valorizado', 11),
  ('kardex', 'kardex:listas-precio', 'Listas de Precio', '/administrador/kardex/listas-precio', 12),
  ('kardex', 'kardex:reprecio-masivo', 'Reprecio Masivo', '/administrador/kardex/listas-precio/reprecio', 13),

  ('mi-negocio', 'mi-negocio:agenda', 'Agenda', '/administrador/mi-negocio/agenda', 4),

  ('ventas', 'ventas:couriers', 'Couriers Shalom / Olva', '/administrador/ventas/couriers', 4),

  ('clientes', 'clientes:medicos', 'Médicos', '/administrador/medicos', 5),

  ('tienda', 'tienda:libro-reclamaciones', 'Libro de Reclamaciones', '/administrador/tienda/libro-reclamaciones', 16),
  ('tienda', 'tienda:reviews', 'Comentarios y rating', '/administrador/tienda/reviews', 17),
  ('tienda', 'tienda:blog', 'Blog', '/administrador/tienda/blog', 18),
  ('tienda', 'tienda:template', 'Diseño y template', '/administrador/tienda/template', 19),

  ('vehiculos', 'vehiculos:lista', 'Vehículos registrados', '/administrador/vehiculos', 1),
  ('vehiculos', 'vehiculos:contratos', 'Contratos / Suscripciones', '/administrador/vehiculos/contratos', 2);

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
