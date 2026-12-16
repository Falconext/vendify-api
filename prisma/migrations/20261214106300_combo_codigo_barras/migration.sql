-- Código de barras propio del combo / pack: se imprime en su etiqueta y al
-- escanearlo en el POS entra el combo entero (con su precio y el descuento de
-- stock de cada producto). Nullable: los combos que ya existen quedan sin código.
ALTER TABLE "combos" ADD COLUMN IF NOT EXISTS "codigoBarras" TEXT;

-- Único por empresa entre combos (varios NULL conviven sin problema).
CREATE UNIQUE INDEX IF NOT EXISTS "combos_empresaId_codigoBarras_key" ON "combos"("empresaId", "codigoBarras");
