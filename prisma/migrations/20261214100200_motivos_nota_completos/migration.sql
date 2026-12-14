-- Motivos de nota de crédito (Catálogo 09) y débito (Catálogo 10) que faltaban.
-- El 12 (IVAP) queda fuera: no se emiten operaciones con IVAP.
-- Los ids existentes (1-10) no se tocan: el panel todavía referencia algunos.
-- Sin ON CONFLICT a propósito: no depende de que el índice único exista en la base.
INSERT INTO "MotivoNota" ("tipo", "codigo", "descripcion")
SELECT v.tipo::"TipoNota", v.codigo, v.descripcion
FROM (VALUES
  ('CREDITO', '08', 'Bonificación'),
  ('CREDITO', '09', 'Disminución en el valor'),
  ('CREDITO', '10', 'Otros conceptos'),
  ('CREDITO', '11', 'Ajustes de operaciones de exportación'),
  ('CREDITO', '13', 'Corrección del monto pendiente y/o fechas de pago'),
  ('DEBITO', '11', 'Ajustes de operaciones de exportación')
) AS v(tipo, codigo, descripcion)
WHERE NOT EXISTS (
  SELECT 1 FROM "MotivoNota" m WHERE m."tipo"::text = v.tipo AND m."codigo" = v.codigo
);
