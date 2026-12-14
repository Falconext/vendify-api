-- Característica del plan `tieneGastosEnvio` (Sistema → Planes): "Pago del
-- flete" al registrar el pago final o confirmar el cobro del motorizado, y los
-- gastos de envío (motorizados y agencias) en Finanzas → Rentabilidad.
--
-- Sin cambios de tablas: el monto vive en `EnvioDespacho.costoCourier`, que ya
-- existe. El backfill la enciende en los planes Corporativo, mismo criterio
-- que las guías recibidas; el resto, a mano.
-- Idempotente: si la fila ya existe (o el admin ya la movió), no se toca.
SELECT setval(pg_get_serial_sequence('"PlanFeature"', 'id'), COALESCE((SELECT MAX(id) FROM "PlanFeature"), 0) + 1, false);

INSERT INTO "PlanFeature" ("planId", "featureKey", "enabled", "createdAt", "updatedAt")
SELECT p.id, 'tieneGastosEnvio', UPPER(p.nombre) LIKE '%CORPORAT%', NOW(), NOW()
FROM "Plan" p
ON CONFLICT ("planId", "featureKey") DO NOTHING;
