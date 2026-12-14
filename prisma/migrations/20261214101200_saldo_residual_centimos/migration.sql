-- Comprobantes pagados enteros que quedaron "Parcial" por un resto de coma
-- flotante en el saldo (8.9e-15, 0.000999…). Menos de medio céntimo es 0.
UPDATE "Comprobante"
SET "saldo" = 0, "estadoPago" = 'COMPLETADO'
WHERE "saldo" > 0
  AND "saldo" < 0.005
  AND "estadoPago" IN ('PAGO_PARCIAL', 'PENDIENTE_PAGO')
  AND "estadoEnvioSunat" IS DISTINCT FROM 'ANULADO';
