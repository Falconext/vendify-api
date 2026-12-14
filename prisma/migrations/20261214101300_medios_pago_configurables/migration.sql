ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "mediosPagoExtra" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "CuentaBancaria" ADD COLUMN IF NOT EXISTS "mediosPagoVinculados" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Lo que ya estaba vinculado (Yape o Plin) pasa a la lista nueva.
UPDATE "CuentaBancaria"
SET "mediosPagoVinculados" = ARRAY["medioPagoVinculado"]
WHERE "medioPagoVinculado" IS NOT NULL
  AND cardinality("mediosPagoVinculados") = 0;
