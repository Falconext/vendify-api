-- Usuario principal (dueño) de la cuenta: con él marcado los permisos también limitan a los demás administradores.
ALTER TABLE "Empresa" ADD COLUMN "usuarioPrincipalId" INTEGER;
