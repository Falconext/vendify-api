import { faltantesGuiaSunat } from './reglas-sunat-guia';

/**
 * Guía de remisión "a un toque" desde un despacho por Shalom u Olva
 * (TIENDA MINERA 20-11). Todo lo que pide SUNAT ya está en el despacho: quién
 * recibe, la agencia de llegada, el courier como transportista, los productos
 * de la venta y el peso. Aquí solo se arma el borrador; quien lo emite es el
 * mismo `create` + `enviarSunat` de siempre, y el negocio confirma antes.
 */

export type CourierGre = 'SHALOM' | 'OLVA';

/** Transporte público: el courier es el transportista (RUC verificados en SUNAT el 20-11, ACTIVO HABIDO). */
export const TRANSPORTISTA_COURIER: Record<CourierGre, { ruc: string; razonSocial: string }> = {
  SHALOM: { ruc: '20512528458', razonSocial: 'SHALOM EMPRESARIAL S.A.C.' },
  OLVA: { ruc: '20100686814', razonSocial: 'OLVA COURIER S.A.C' },
};

/** Peso que se asume por tamaño de paquete Shalom cuando ni los productos ni el despacho lo dicen. */
export const PESO_POR_TAMANO: Record<string, number> = { SOBRE: 0.5, XXS: 0.5, XS: 1, S: 2, M: 5, L: 10 };

const limpio = (v: unknown) => String(v ?? '').trim();

/** ¿Por qué courier va el despacho? Por la agencia elegida, o por el transportista escrito. */
export function courierDelDespacho(envio: {
  transportista?: string | null;
  shalomAgenciaDestinoId?: string | null;
  olvaAgenciaDestinoCodigo?: string | null;
}): CourierGre | null {
  const t = limpio(envio.transportista).toUpperCase();
  if (limpio(envio.olvaAgenciaDestinoCodigo) || t.includes('OLVA')) return 'OLVA';
  if (limpio(envio.shalomAgenciaDestinoId) || t.includes('SHALOM')) return 'SHALOM';
  return null;
}

/** Documento del destinatario como lo pide la guía: DNI (1) o RUC (6). */
function tipoDocDe(numero: string): '1' | '6' | null {
  if (/^\d{8}$/.test(numero) && !/^(\d)\1{7}$/.test(numero)) return '1';
  if (/^\d{11}$/.test(numero)) return '6';
  return null;
}

/** Fecha de hoy en Lima, YYYY-MM-DD. */
export function hoyLima(ahora = new Date()): string {
  return ahora.toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
}

export interface EntradaGreDespacho {
  comprobanteId: number;
  courier: CourierGre;
  /** Lo que arma getPrefillDesdeComprobante (destinatario, productos, peso, documentos relacionados). */
  prefill: {
    clienteId?: number;
    destinatarioTipoDoc: string;
    destinatarioNumDoc: string;
    destinatarioRazonSocial: string;
    pesoTotal?: number;
    numeroBultos?: number;
    observaciones?: string;
    documentosRelacionados: { tipo: string; numero: string; emisorNumDoc?: string }[];
    detalles: { productoId?: number; codigoProducto: string; descripcion: string; cantidad: number; unidadMedida: string }[];
  };
  envio: {
    nombreDestinatario?: string | null;
    dniDestinatario?: string | null;
    nroPaquetes?: number | null;
    pesoKg?: number | null;
    shalomTamano?: string | null;
    nroOrden?: string | null;
    agenciaDestino?: string | null;
  };
  agencia: { nombre: string; direccion: string; ubigeo: string } | null;
  partida: { direccion: string; ubigeo: string; codigoEstablecimiento: string };
  remitente: { ruc: string; razonSocial: string; direccion: string };
  hoy: string;
}

export function armarGreDesdeDespacho(e: EntradaGreDespacho) {
  // Quién recibe: el que escribió el despacho manda (en una boleta a CLIENTES
  // VARIOS es el único que tiene DNI); si no, el cliente de la venta.
  const docDespacho = limpio(e.envio.dniDestinatario);
  const nombreDespacho = limpio(e.envio.nombreDestinatario);
  const tipoDespacho = tipoDocDe(docDespacho);
  const usarDespacho = Boolean(tipoDespacho && nombreDespacho);
  const destinatarioNumDoc = usarDespacho ? docDespacho : limpio(e.prefill.destinatarioNumDoc);
  const destinatarioTipoDoc = usarDespacho
    ? tipoDespacho!
    : tipoDocDe(destinatarioNumDoc) ?? e.prefill.destinatarioTipoDoc;
  const destinatarioRazonSocial = usarDespacho ? nombreDespacho : limpio(e.prefill.destinatarioRazonSocial);

  const peso =
    (Number(e.prefill.pesoTotal) > 0 && Number(e.prefill.pesoTotal)) ||
    (Number(e.envio.pesoKg) > 0 && Number(e.envio.pesoKg)) ||
    PESO_POR_TAMANO[limpio(e.envio.shalomTamano).toUpperCase()] ||
    1;
  const bultos = Number(e.envio.nroPaquetes) > 0 ? Number(e.envio.nroPaquetes) : Number(e.prefill.numeroBultos) || 1;

  const nombreCourier = e.courier === 'SHALOM' ? 'Shalom' : 'Olva';
  const agenciaTexto = e.agencia?.nombre || limpio(e.envio.agenciaDestino);
  const observaciones = [
    limpio(e.prefill.observaciones),
    `Envío por ${nombreCourier}${agenciaTexto ? ` a la agencia ${agenciaTexto}` : ''}`,
    limpio(e.envio.nroOrden) ? `Orden ${nombreCourier} ${limpio(e.envio.nroOrden)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const t = TRANSPORTISTA_COURIER[e.courier];
  const dto = {
    tipoGuia: 'REMITENTE' as const,
    serie: 'T001',
    fechaEmision: e.hoy,
    fechaInicioTraslado: e.hoy,
    remitenteRuc: e.remitente.ruc,
    remitenteRazonSocial: e.remitente.razonSocial,
    remitenteDireccion: e.remitente.direccion,
    destinatarioTipoDoc,
    destinatarioNumDoc,
    destinatarioRazonSocial,
    ...(e.prefill.clienteId && !usarDespacho ? { clienteId: e.prefill.clienteId } : {}),
    tipoTraslado: '01',
    comprobanteOrigenId: e.comprobanteId,
    modoTransporte: '01',
    pesoTotal: Math.round(peso * 1000) / 1000,
    unidadPeso: 'KGM',
    numeroBultos: bultos,
    transportistaRuc: t.ruc,
    transportistaRazonSocial: t.razonSocial,
    partidaUbigeo: e.partida.ubigeo,
    partidaDireccion: e.partida.direccion,
    partidaCodigoEstablecimiento: e.partida.codigoEstablecimiento,
    llegadaUbigeo: limpio(e.agencia?.ubigeo),
    llegadaDireccion: limpio(e.agencia?.direccion) || agenciaTexto,
    documentosRelacionados: e.prefill.documentosRelacionados ?? [],
    observaciones: observaciones.slice(0, 250),
    detalles: e.prefill.detalles.map((d) => ({
      productoId: d.productoId,
      codigoProducto: d.codigoProducto,
      descripcion: d.descripcion,
      cantidad: d.cantidad,
      unidadMedida: d.unidadMedida,
    })),
  };
  const faltantes = faltantesGuiaSunat(dto as any);
  if (!e.agencia) faltantes.unshift(`la agencia ${nombreCourier} de destino (vuelve a elegirla en el despacho)`);
  return { dto, faltantes: [...new Set(faltantes)] };
}

const normalizar = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Ubigeo por nombres (departamento, provincia, distrito) contra la tabla
 * Ubigeo: la lista de agencias de .lat no trae el código. Sin distrito
 * conocido, la capital de la provincia (código que termina en 01).
 */
export function ubigeoPorNombres(
  tabla: { codigo: string; departamento: string; provincia: string; distrito: string }[],
  departamento?: string | null,
  provincia?: string | null,
  distrito?: string | null,
): string | null {
  const dep = normalizar(departamento);
  const prov = normalizar(provincia);
  const dist = normalizar(distrito);
  if (!dep || !prov) return null;
  const deProv = tabla.filter((u) => normalizar(u.departamento) === dep && normalizar(u.provincia) === prov);
  if (!deProv.length) return null;
  return (
    (dist && deProv.find((u) => normalizar(u.distrito) === dist)?.codigo) ||
    deProv.find((u) => u.codigo.endsWith('01'))?.codigo ||
    null
  );
}
