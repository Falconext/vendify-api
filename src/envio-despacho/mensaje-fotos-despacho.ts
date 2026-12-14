/**
 * "Así sale tu pedido": el mensaje con las fotos del paquete ANTES de
 * despacharlo (PUNTO FERRETERO, 28-11).
 *
 * Se le manda al cliente para que vea cómo salió su pedido y queda como
 * constancia si después reclama que llegó incompleto o golpeado. Puro, para
 * probarlo sin base: es un texto que lee un cliente real.
 */

/** Las etapas de una foto del envío. */
export const ETAPA_DESPACHO = 'DESPACHO';
export const ETAPA_ENTREGA = 'ENTREGA';
export type EtapaEvidencia = typeof ETAPA_DESPACHO | typeof ETAPA_ENTREGA;

/** Lo que no viene, o viene con otro valor, es prueba de entrega: lo de siempre. */
export function etapaDeEvidencia(valor: unknown): EtapaEvidencia {
  return String(valor ?? '').trim().toUpperCase() === ETAPA_DESPACHO
    ? ETAPA_DESPACHO
    : ETAPA_ENTREGA;
}

export interface DatosFotosDespacho {
  /** Serie-correlativo del documento: "NP01-00000015". */
  documento: string;
  cliente?: string | null;
  transportista?: string | null;
  /** Con OTRA_AGENCIA: el nombre de la empresa de transporte. */
  agenciaTransporte?: string | null;
  urls: string[];
}

const COURIERS: Record<string, string> = {
  OLVA: 'Olva Courier',
  URBANO: 'Urbano Express',
  CRUZ_SUR: 'Cruz del Sur',
};

/**
 * Cómo se le nombra el courier al cliente. `null` = no hay nada que decir
 * ("Otro", sin courier): la línea no sale.
 */
export function courierParaCliente(
  transportista?: string | null,
  agenciaTransporte?: string | null,
): { nombre: string; propio: boolean } | null {
  const t = String(transportista ?? '').trim();
  const clave = t.toUpperCase();
  if (!clave || clave === 'OTRO') return null;
  if (clave === 'PROPIOS') return { nombre: 'nuestro reparto', propio: true };
  if (clave === 'OTRA_AGENCIA') {
    const agencia = String(agenciaTransporte ?? '').replace(/\s+/g, ' ').trim();
    return agencia ? { nombre: agencia, propio: false } : null;
  }
  // Shalom PRO / Shalom COD son planes del negocio: al cliente le basta "Shalom".
  if (clave.includes('SHALOM')) return { nombre: 'Shalom', propio: false };
  return { nombre: COURIERS[clave] ?? t, propio: false };
}

/** "WSP 9…" y "CLIENTES VARIOS" no son nombres: no se saluda con ellos. */
function nombreParaSaludo(cliente?: string | null): string {
  const n = String(cliente ?? '').replace(/\s+/g, ' ').trim();
  if (!n || /^WSP\s/i.test(n) || /^CLIENTES?\s+VARIOS$/i.test(n)) return '';
  return n;
}

/**
 * El texto. Con `conEnlaces` van los links de las fotos (cuando sale como
 * mensaje de texto o por wa.me); sin ellos es el pie de la primera imagen.
 */
export function mensajeFotosDespacho(
  d: DatosFotosDespacho,
  conEnlaces = true,
): string {
  const nombre = nombreParaSaludo(d.cliente);
  const lineas = [
    `Hola${nombre ? ` ${nombre}` : ''}, así sale tu pedido ${d.documento}.`,
  ];
  const courier = courierParaCliente(d.transportista, d.agenciaTransporte);
  if (courier) {
    lineas.push(
      courier.propio
        ? `Te lo llevamos con ${courier.nombre}.`
        : `Lo enviamos por ${courier.nombre}.`,
    );
  }
  const urls = d.urls.filter(Boolean);
  if (conEnlaces && urls.length) {
    lineas.push(
      '',
      urls.length === 1
        ? 'Foto de tu pedido antes del despacho:'
        : 'Fotos de tu pedido antes del despacho:',
      ...urls,
    );
  }
  lineas.push(
    '',
    'Guárdalas: son la constancia de cómo salió tu paquete.',
  );
  return lineas.join('\n');
}
