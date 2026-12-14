-- PUNTO FERRETERO fase 4 (A): preventas en notas de pedido.
-- Todo es opt-in y aditivo: columnas nuevas con default, sin tocar datos
-- existentes. Se puede correr dos veces sin romper nada.

-- Interruptor por empresa.
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "preventaEnPedidos" BOOLEAN NOT NULL DEFAULT false;

-- Línea vendida en preventa y unidades ya apartadas del stock para ella.
ALTER TABLE "DetalleComprobante" ADD COLUMN IF NOT EXISTS "esPreventa" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "DetalleComprobante" ADD COLUMN IF NOT EXISTS "cantidadAsignada" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- Índice parcial: solo las líneas de preventa (muy pocas frente al total).
-- Lo usan la cola de asignación y la resta de lo apartado al validar stock;
-- las empresas que no usan preventas no lo tocan ni lo engordan.
CREATE INDEX IF NOT EXISTS "DetalleComprobante_preventa_idx"
  ON "DetalleComprobante"("productoId") WHERE "esPreventa";

-- Entrada del menú "Preventas" bajo Ventas (mismo patrón que
-- 20261228100000_pf_fase3_reparto_propio). El panel la muestra solo si la
-- empresa activó "Preventas en notas de pedido" (SUBMODULE_META).
SELECT setval(pg_get_serial_sequence('"SubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "SubModulo"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"PlanSubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "PlanSubModulo"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"UsuarioSubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "UsuarioSubModulo"), 0) + 1, false);

INSERT INTO "SubModulo" (codigo, nombre, ruta, orden, "moduloId")
SELECT 'ventas:preventas', 'Preventas', '/administrador/ventas/preventas', 6, m.id
FROM "Modulo" m WHERE m.codigo = 'ventas' AND m.producto = 'facturacion'
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO "PlanSubModulo" ("planId", "subModuloId")
SELECT pm."planId", sm.id FROM "SubModulo" sm
JOIN "PlanModulo" pm ON pm."moduloId" = sm."moduloId"
WHERE sm.codigo = 'ventas:preventas' ON CONFLICT DO NOTHING;

INSERT INTO "UsuarioSubModulo" ("usuarioId", "subModuloId")
SELECT DISTINCT u.id, sm.id FROM "SubModulo" sm
JOIN "Usuario" u ON EXISTS (SELECT 1 FROM "UsuarioSubModulo" us WHERE us."usuarioId" = u.id)
WHERE sm.codigo = 'ventas:preventas' AND (u.permisos LIKE '%"*"%' OR u.permisos LIKE '%"ventas"%')
ON CONFLICT DO NOTHING;
