import { BadRequestException } from '@nestjs/common';

type EnvioEmpresa = {
  costoEnvioFijo?: unknown;
  envioGratisDesdeSoles?: unknown;
  envioACoordinar?: boolean | null;
  zonasEnvio?: unknown;
  envioSoloZonas?: boolean | null;
};

/**
 * Tarifa de envío de una zona de la tienda (Empresa.zonasEnvio). Una zona
 * agrupa distritos que cuestan lo mismo: "Lima centro S/ 8", "Lima norte S/ 12",
 * "Callao S/ 15". `gratisDesde` null = usa el "envío gratis desde" general;
 * 0 = en esta zona nunca es gratis.
 */
export interface ZonaEnvio {
  id: string;
  nombre: string;
  costo: number;
  gratisDesde: number | null;
  /** "24 horas", "2 a 3 días": lo ve el comprador al elegir su distrito. */
  tiempo: string | null;
  /** Códigos de ubigeo (6 dígitos) de los distritos de la zona. */
  distritos: string[];
}

export const MAX_ZONAS_ENVIO = 30;

export const MENSAJES_ENVIO = {
  elegirDistrito: 'Elige el distrito de entrega.',
  fueraDeZona: 'Esta tienda no hace delivery a tu distrito. Puedes recoger en tienda o en agencia.',
} as const;

const monto = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
};

/** Lo guardado en Empresa.zonasEnvio, ya limpio. Lo que no se entiende se ignora. */
export function leerZonasEnvio(valor: unknown): ZonaEnvio[] {
  if (!Array.isArray(valor)) return [];
  return valor
    .filter((z): z is Record<string, unknown> => !!z && typeof z === 'object')
    .map((z, i) => ({
      id: String(z.id || `zona-${i + 1}`),
      nombre: String(z.nombre || '').trim(),
      costo: monto(z.costo),
      gratisDesde: z.gratisDesde == null || z.gratisDesde === '' ? null : monto(z.gratisDesde),
      tiempo: String(z.tiempo || '').trim() || null,
      distritos: Array.isArray(z.distritos)
        ? [...new Set(z.distritos.map(String).filter((d) => /^\d{6}$/.test(d)))]
        : [],
    }))
    .filter((z) => z.nombre && z.distritos.length);
}

/**
 * Valida lo que manda el panel antes de guardarlo. Un distrito solo puede
 * estar en una zona: si no, el precio dependería del orden de la lista.
 */
export function validarZonasEnvio(valor: unknown): ZonaEnvio[] {
  if (valor == null) return [];
  if (!Array.isArray(valor)) throw new BadRequestException('Las zonas de envío no tienen el formato esperado.');
  if (valor.length > MAX_ZONAS_ENVIO) {
    throw new BadRequestException(`Puedes tener hasta ${MAX_ZONAS_ENVIO} zonas de envío.`);
  }
  valor.forEach((z, i) => {
    const nombre = String(z?.nombre || '').trim();
    if (!nombre) throw new BadRequestException(`La zona ${i + 1} no tiene nombre.`);
    if (!Array.isArray(z?.distritos) || !z.distritos.length) {
      throw new BadRequestException(`Agrega al menos un distrito a la zona "${nombre}".`);
    }
    if (!(Number(z?.costo) >= 0)) throw new BadRequestException(`El costo de la zona "${nombre}" no es válido.`);
  });
  const zonas = leerZonasEnvio(valor).map((z) => ({ ...z, nombre: z.nombre.slice(0, 60), tiempo: z.tiempo?.slice(0, 40) ?? null }));
  const vistos = new Map<string, string>();
  for (const z of zonas) {
    for (const d of z.distritos) {
      const otra = vistos.get(d);
      if (otra && otra !== z.nombre) {
        throw new BadRequestException(`Un distrito está en dos zonas ("${otra}" y "${z.nombre}"). Déjalo solo en una.`);
      }
      vistos.set(d, z.nombre);
    }
  }
  // Ids estables y únicos: el panel los usa como clave de cada fila.
  const ids = new Set<string>();
  return zonas.map((z, i) => {
    const id = ids.has(z.id) ? `zona-${i + 1}` : z.id;
    ids.add(id);
    return { ...z, id };
  });
}

export function zonaDeUbigeo(zonas: ZonaEnvio[], ubigeo?: string | null): ZonaEnvio | null {
  if (!ubigeo) return null;
  return zonas.find((z) => z.distritos.includes(ubigeo)) ?? null;
}

export interface EnvioCalculado {
  costo: number;
  /** La zona que fijó el precio (null = el costo fijo general). */
  zona: ZonaEnvio | null;
  /** false = la tienda no hace delivery a ese distrito. */
  disponible: boolean;
}

/**
 * Cuánto cuesta el envío a domicilio de un pedido. Sin zonas configuradas,
 * el costo fijo general de siempre. Con zonas, el del distrito; un distrito
 * sin zona paga el costo fijo, o no tiene delivery si la tienda solo envía a
 * sus zonas. Sin distrito todavía (el comprador no lo eligió) se muestra el
 * costo general; el pedido sí lo exige (`exigirDistrito`).
 */
export function calcularEnvio(
  empresa: EnvioEmpresa,
  tipoEntrega: string,
  subtotal: number,
  ubigeo?: string | null,
): EnvioCalculado {
  if (tipoEntrega !== 'ENVIO' || empresa.envioACoordinar) return { costo: 0, zona: null, disponible: true };
  const general = Number(empresa.envioGratisDesdeSoles || 0);
  const gratis = (umbral: number) => umbral > 0 && subtotal >= umbral;
  const zonas = leerZonasEnvio(empresa.zonasEnvio);
  const zona = zonaDeUbigeo(zonas, ubigeo);
  if (zona) {
    const umbral = zona.gratisDesde ?? general;
    return { costo: gratis(umbral) ? 0 : zona.costo, zona, disponible: true };
  }
  const disponible = !(zonas.length && ubigeo && empresa.envioSoloZonas);
  return {
    costo: !disponible || gratis(general) ? 0 : Number(empresa.costoEnvioFijo || 0),
    zona: null,
    disponible,
  };
}

/**
 * Lo que se le cobra por envío a un pedido de la tienda. Si el negocio coordina
 * el envío aparte no se cobra aquí, aunque tenga un costo fijo guardado.
 */
export const costoEnvioDelPedido = (
  empresa: EnvioEmpresa,
  tipoEntrega: string,
  subtotal: number,
  ubigeo?: string | null,
): number => calcularEnvio(empresa, tipoEntrega, subtotal, ubigeo).costo;

/**
 * Al crear el pedido a domicilio: con zonas configuradas el distrito es
 * obligatorio, y si la tienda solo envía a sus zonas, tiene que estar en una.
 */
export function exigirDistrito(empresa: EnvioEmpresa, ubigeo?: string | null): void {
  if (empresa.envioACoordinar) return;
  const zonas = leerZonasEnvio(empresa.zonasEnvio);
  if (!zonas.length) return;
  if (!ubigeo) throw new BadRequestException(MENSAJES_ENVIO.elegirDistrito);
  if (empresa.envioSoloZonas && !zonaDeUbigeo(zonas, ubigeo)) {
    throw new BadRequestException(MENSAJES_ENVIO.fueraDeZona);
  }
}

/**
 * Datos de envío que ve la tienda pública. Sin costo ni umbral, las plantillas
 * dejan de anunciar por su cuenta el costo o el "te falta para envío gratis".
 * Las zonas salen sin la lista de distritos (el checkout los busca aparte) y
 * con `tieneZonas` para que el checkout pida el distrito.
 */
export const envioPublico = <T extends EnvioEmpresa>(
  empresa: T,
): Omit<T, 'zonasEnvio'> & { tieneZonas: boolean; zonasEnvio: Omit<ZonaEnvio, 'distritos'>[] } => {
  const zonas = empresa.envioACoordinar ? [] : leerZonasEnvio(empresa.zonasEnvio);
  const base = empresa.envioACoordinar
    ? { ...empresa, costoEnvioFijo: 0, envioGratisDesdeSoles: 0 }
    : { ...empresa };
  return {
    ...base,
    tieneZonas: zonas.length > 0,
    zonasEnvio: zonas.map(({ distritos: _d, ...z }) => z),
  };
};

/** "Jesús María" → "jesus maria": para buscar sin tildes ni mayúsculas. */
export const normalizarTexto = (t: string): string =>
  String(t || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

export interface DistritoUbigeo {
  codigo: string;
  distrito: string;
  provincia: string;
  departamento: string;
}

export interface DistritoEnvio extends DistritoUbigeo {
  /** Tarifa base del distrito (sin el "gratis desde", que depende del carrito). */
  costo: number;
  zona: string | null;
  tiempo: string | null;
  disponible: boolean;
}

/**
 * Buscador de distritos del checkout. Primero los de las zonas de la tienda
 * (los que el negocio atiende), luego el resto; empieza-por gana a contiene.
 */
export function buscarDistritos(
  empresa: EnvioEmpresa,
  ubigeos: DistritoUbigeo[],
  q: string,
  limite = 20,
): DistritoEnvio[] {
  const texto = normalizarTexto(q);
  if (texto.length < 2) return [];
  const zonas = leerZonasEnvio(empresa.zonasEnvio);
  const puntaje = (u: DistritoUbigeo) => {
    const d = normalizarTexto(u.distrito);
    const base = d.startsWith(texto) ? 0 : d.includes(texto) ? 1 : normalizarTexto(u.provincia).startsWith(texto) ? 2 : -1;
    return base < 0 ? -1 : base + (zonaDeUbigeo(zonas, u.codigo) ? 0 : 3);
  };
  return ubigeos
    .map((u) => ({ u, p: puntaje(u) }))
    .filter((x) => x.p >= 0)
    .sort((a, b) => a.p - b.p || a.u.distrito.localeCompare(b.u.distrito, 'es'))
    .slice(0, limite)
    .map(({ u }) => {
      const zona = zonaDeUbigeo(zonas, u.codigo);
      const disponible = !!zona || !empresa.envioSoloZonas;
      return {
        ...u,
        costo: zona ? zona.costo : disponible ? Number(empresa.costoEnvioFijo || 0) : 0,
        zona: zona?.nombre ?? null,
        tiempo: zona?.tiempo ?? null,
        disponible,
      };
    });
}

/**
 * Lo único que la pantalla de envío puede cambiar en la empresa. Es la misma
 * lista que devuelve `obtenerConfiguracionEnvio`.
 */
export const CAMPOS_CONFIG_ENVIO = [
  'costoEnvioFijo',
  'envioGratisDesdeSoles',
  'envioACoordinar',
  'zonasEnvio',
  'envioSoloZonas',
  'minimoCompra',
  'aceptaRecojo',
  'aceptaEnvio',
  'tiendaVentaSinStock',
  'tiendaOcultarAgotados',
  'direccionRecojo',
  'tiempoPreparacionMin',
  'couriersTienda',
] as const;

/** Del cuerpo de la petición quedan solo los campos de envío; el resto se descarta. */
export function soloCamposDeEnvio(dto: unknown): Record<string, any> {
  const origen = dto && typeof dto === 'object' ? (dto as Record<string, any>) : {};
  const datos: Record<string, any> = {};
  for (const campo of CAMPOS_CONFIG_ENVIO) {
    if (origen[campo] !== undefined) datos[campo] = origen[campo];
  }
  return datos;
}
