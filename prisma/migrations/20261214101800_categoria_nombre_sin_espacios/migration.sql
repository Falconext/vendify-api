-- Nombres de categoría con espacios al inicio o al final: la tienda filtra por
-- nombre exacto y la URL llega recortada, así que esas categorías salían vacías.
-- Se salta una si al recortarla chocaría con otra del mismo nivel.
UPDATE "Categoria" c
SET "nombre" = btrim(c."nombre")
WHERE c."nombre" <> btrim(c."nombre")
  AND NOT EXISTS (
    SELECT 1 FROM "Categoria" o
    WHERE o."empresaId" IS NOT DISTINCT FROM c."empresaId"
      AND o.id <> c.id
      AND lower(o."nombre") = lower(btrim(c."nombre"))
      AND o."padreId" IS NOT DISTINCT FROM c."padreId"
  );
