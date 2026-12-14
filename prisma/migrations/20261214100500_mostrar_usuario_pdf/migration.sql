-- Perfil → Configuración → "Mostrar el usuario al pie del comprobante".
-- Default true: todas las empresas siguen imprimiendo "USUARIO: …" hasta que lo apaguen.
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "mostrarUsuarioPdf" BOOLEAN NOT NULL DEFAULT true;
