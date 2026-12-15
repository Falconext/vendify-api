-- Versión de sesión del usuario: va en los JWT y se compara en cada request.
-- Subirla invalida los tokens anteriores (cambio/reseteo de clave, cerrar sesiones).
-- Los tokens ya emitidos no traen el campo y se leen como versión 0: nadie se desloguea.
ALTER TABLE "Usuario" ADD COLUMN IF NOT EXISTS "sesionVersion" INTEGER NOT NULL DEFAULT 0;
