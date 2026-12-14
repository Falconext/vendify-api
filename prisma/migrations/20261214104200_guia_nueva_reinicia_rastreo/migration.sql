-- Guía corregida = rastreo desde cero, la cambie quien la cambie.
--
-- Mathyu vigila el N° de orden con el que se suscribió. Si después corrigen
-- el número o la clave (pegaron mal la guía, la rehicieron en Shalom), la
-- marca mathyuSuscritoEn seguía puesta, la guía nueva nunca se suscribía y el
-- pedido no avanzaba. El snapshot de la guía vieja también confundía al modal.

-- Intentos fallidos de suscribir: al 3.º se avisa al negocio (antes la guía
-- que Shalom no encontraba se reintentaba en silencio y nadie se enteraba).
ALTER TABLE "EnvioDespacho" ADD COLUMN IF NOT EXISTS "mathyuIntentosFallidos" INTEGER NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION reiniciar_rastreo_guia_nueva() RETURNS trigger AS $$
BEGIN
  IF btrim(coalesce(NEW."nroOrden", '')) IS DISTINCT FROM btrim(coalesce(OLD."nroOrden", ''))
     OR btrim(coalesce(NEW."claveOrden", '')) IS DISTINCT FROM btrim(coalesce(OLD."claveOrden", '')) THEN
    NEW."mathyuSuscritoEn" := NULL;
    NEW."mathyuIntentoEn" := NULL;
    NEW."mathyuIntentosFallidos" := 0;
    NEW."shalomSyncAt" := NULL;
    NEW."shalomTrackingJson" := NULL;
    NEW."shalomEstado" := NULL;
    NEW."shalomEntregado" := false;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS envio_despacho_guia_nueva ON "EnvioDespacho";
CREATE TRIGGER envio_despacho_guia_nueva
  BEFORE UPDATE OF "nroOrden", "claveOrden" ON "EnvioDespacho"
  FOR EACH ROW EXECUTE FUNCTION reiniciar_rastreo_guia_nueva();
