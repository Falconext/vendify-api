-- PUNTO FERRETERO fase 4: encuestas de satisfacción.
-- Todo es opt-in y aditivo: columnas nuevas con default y una tabla nueva.
-- Se puede correr dos veces sin romper nada.

-- Empresa: interruptor, desde cuándo (se sella al activar: nunca se encuestan
-- ventas anteriores) y el texto propio del WhatsApp.
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "encuestaActiva" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "encuestaDesde" TIMESTAMP(3);
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "encuestaMensaje" TEXT;

-- Una encuesta por venta: el único de "comprobanteId" es lo que impide mandarla dos veces.
CREATE TABLE IF NOT EXISTS "EncuestaVenta" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "comprobanteId" INTEGER NOT NULL,
    "clienteId" INTEGER,
    "clienteNombre" TEXT,
    "vendedorId" INTEGER,
    "vendedorNombre" TEXT,
    "sedeId" INTEGER,
    "token" TEXT NOT NULL,
    "telefono" TEXT,
    "envioEstado" TEXT NOT NULL DEFAULT 'PENDIENTE',
    "envioError" TEXT,
    "enviadaEn" TIMESTAMP(3),
    "notaAsesor" INTEGER,
    "notaExperiencia" INTEGER,
    "comentario" TEXT,
    "respondidaEn" TIMESTAMP(3),
    "expiraEn" TIMESTAMP(3) NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EncuestaVenta_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "EncuestaVenta_comprobanteId_key" ON "EncuestaVenta"("comprobanteId");
CREATE UNIQUE INDEX IF NOT EXISTS "EncuestaVenta_token_key" ON "EncuestaVenta"("token");
CREATE INDEX IF NOT EXISTS "EncuestaVenta_empresaId_creadoEn_idx" ON "EncuestaVenta"("empresaId", "creadoEn");
CREATE INDEX IF NOT EXISTS "EncuestaVenta_empresaId_vendedorId_idx" ON "EncuestaVenta"("empresaId", "vendedorId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'EncuestaVenta_comprobanteId_fkey'
  ) THEN
    ALTER TABLE "EncuestaVenta"
      ADD CONSTRAINT "EncuestaVenta_comprobanteId_fkey"
      FOREIGN KEY ("comprobanteId") REFERENCES "Comprobante"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Entrada del menú "Encuestas" bajo Ventas (mismo patrón que
-- 20261228100000_pf_fase3_reparto_propio). El panel la muestra solo al
-- administrador (SUBMODULE_META).
SELECT setval(pg_get_serial_sequence('"SubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "SubModulo"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"PlanSubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "PlanSubModulo"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"UsuarioSubModulo"', 'id'), COALESCE((SELECT MAX(id) FROM "UsuarioSubModulo"), 0) + 1, false);

INSERT INTO "SubModulo" (codigo, nombre, ruta, orden, "moduloId")
SELECT 'ventas:encuestas', 'Encuestas', '/administrador/ventas/encuestas', 7, m.id
FROM "Modulo" m WHERE m.codigo = 'ventas' AND m.producto = 'facturacion'
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO "PlanSubModulo" ("planId", "subModuloId")
SELECT pm."planId", sm.id FROM "SubModulo" sm
JOIN "PlanModulo" pm ON pm."moduloId" = sm."moduloId"
WHERE sm.codigo = 'ventas:encuestas' ON CONFLICT DO NOTHING;

INSERT INTO "UsuarioSubModulo" ("usuarioId", "subModuloId")
SELECT DISTINCT u.id, sm.id FROM "SubModulo" sm
JOIN "Usuario" u ON EXISTS (SELECT 1 FROM "UsuarioSubModulo" us WHERE us."usuarioId" = u.id)
WHERE sm.codigo = 'ventas:encuestas' AND (u.permisos LIKE '%"*"%' OR u.permisos LIKE '%"ventas"%')
ON CONFLICT DO NOTHING;
