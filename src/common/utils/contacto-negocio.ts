/**
 * Contacto que se imprime en la cabecera de los documentos (cotización, nota
 * de venta, comprobantes): SIEMPRE el del negocio, nunca el de quien emite.
 *
 * GONBAQUI 20-11: las cotizaciones de una vendedora salían con su correo y
 * celular personales. El negocio no tiene columnas propias de contacto: el
 * celular es el WhatsApp de la tienda y, si no hay, el del administrador
 * (ADMIN_EMPRESA); el correo, el del administrador. Mismo criterio que el web
 * (auth.service → empresa.contactoPrincipal).
 */
export interface EmpresaContacto {
  whatsappTienda?: string | null;
  celular?: string | null;
  telefono?: string | null;
  email?: string | null;
  /** Administradores de la empresa (ADMIN_EMPRESA), el primero manda. */
  usuarios?: Array<{ celular?: string | null; email?: string | null }> | null;
}

const texto = (v: unknown) => String(v ?? '').trim();

export function contactoNegocio(empresa: EmpresaContacto | null | undefined): { celular: string; email: string } {
  const admin = empresa?.usuarios?.[0];
  return {
    celular: texto(empresa?.whatsappTienda) || texto(empresa?.celular) || texto(empresa?.telefono) || texto(admin?.celular),
    email: texto(empresa?.email) || texto(admin?.email),
  };
}
