-- Índices que faltaban en Comprobante, Leyenda y MovimientoKardex.
--
-- Medido en producción: Comprobante se recorría entero ~55 veces por minuto
-- (jobs de SUNAT que filtran por estado sin empresa, y el listado, que busca los
-- formales de cada nota por comprobanteOrigenId). Leyenda y MovimientoKardex no
-- tenían índice por comprobanteId, así que cada include los recorría completos.
--
-- Sin CONCURRENTLY: no corre dentro de la transacción de `migrate deploy` y las
-- tablas son chicas (33 MB la mayor), el bloqueo dura menos de un segundo.
CREATE INDEX IF NOT EXISTS "Comprobante_comprobanteOrigenId_idx" ON "Comprobante"("comprobanteOrigenId");
CREATE INDEX IF NOT EXISTS "Comprobante_clienteId_idx" ON "Comprobante"("clienteId");
CREATE INDEX IF NOT EXISTS "Comprobante_estadoEnvioSunat_sunatNextRetryAt_idx" ON "Comprobante"("estadoEnvioSunat", "sunatNextRetryAt");
CREATE INDEX IF NOT EXISTS "Leyenda_comprobanteId_idx" ON "Leyenda"("comprobanteId");
CREATE INDEX IF NOT EXISTS "MovimientoKardex_comprobanteId_idx" ON "MovimientoKardex"("comprobanteId");
