-- Montos de cobro siempre al céntimo, los escriba quien los escriba.
--
-- Las columnas son double precision y el saldo se calcula restando con
-- decimales en varios lugares: quedaban restos como 499.9999999999999 y
-- cobrar los S/ 500.00 que se ven "excedía el saldo" (IRBA, NV01-64,
-- 26-11). Redondear en cada servicio no alcanza: cualquier cálculo nuevo
-- vuelve a dejar el resto. Esto lo corta al guardar.

CREATE OR REPLACE FUNCTION redondear_montos_comprobante() RETURNS trigger AS $$
BEGIN
  IF NEW."saldo" IS NOT NULL THEN
    NEW."saldo" := round(NEW."saldo"::numeric, 2)::double precision;
  END IF;
  IF NEW."adelanto" IS NOT NULL THEN
    NEW."adelanto" := round(NEW."adelanto"::numeric, 2)::double precision;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS comprobante_montos_al_centimo ON "Comprobante";
CREATE TRIGGER comprobante_montos_al_centimo
  BEFORE INSERT OR UPDATE OF "saldo", "adelanto" ON "Comprobante"
  FOR EACH ROW EXECUTE FUNCTION redondear_montos_comprobante();

CREATE OR REPLACE FUNCTION redondear_monto_pago() RETURNS trigger AS $$
BEGIN
  IF NEW."monto" IS NOT NULL THEN
    NEW."monto" := round(NEW."monto"::numeric, 2)::double precision;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS pago_monto_al_centimo ON "Pago";
CREATE TRIGGER pago_monto_al_centimo
  BEFORE INSERT OR UPDATE OF "monto" ON "Pago"
  FOR EACH ROW EXECUTE FUNCTION redondear_monto_pago();

-- Los que ya quedaron con resto (solo esas filas).
UPDATE "Comprobante"
   SET "saldo" = round("saldo"::numeric, 2)::double precision
 WHERE "saldo" IS NOT NULL AND "saldo"::numeric <> round("saldo"::numeric, 2);
UPDATE "Comprobante"
   SET "adelanto" = round("adelanto"::numeric, 2)::double precision
 WHERE "adelanto" IS NOT NULL AND "adelanto"::numeric <> round("adelanto"::numeric, 2);
UPDATE "Pago"
   SET "monto" = round("monto"::numeric, 2)::double precision
 WHERE "monto"::numeric <> round("monto"::numeric, 2);
