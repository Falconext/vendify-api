-- Peso y medidas en los envíos: pasa a ser opt-in por empresa.
-- "Datos para envío" del producto y el paquete sugerido salieron para todas
-- (20261128100000_pf_fase2_logistica_pagos); desde aquí solo los ve quien lo
-- enciende. Aditivo, y se puede correr dos veces sin romper nada.

-- Interruptor por empresa.
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "envioPesoMedidas" BOOLEAN NOT NULL DEFAULT false;

-- Quien ya cargó medidas en algún producto lo sigue usando: se le enciende.
-- Solo enciende, nunca apaga. `pesoGramos` no cuenta: existía antes (lo usa la
-- guía de remisión) y hay catálogos que lo traen sin haber usado esta función.
UPDATE "Empresa" SET "envioPesoMedidas" = true
WHERE "envioPesoMedidas" = false
  AND id IN (
    SELECT DISTINCT "empresaId" FROM "Producto"
    WHERE "altoCm" > 0 OR "anchoCm" > 0 OR "largoCm" > 0
  );
