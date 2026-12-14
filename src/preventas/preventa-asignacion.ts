/**
 * Preventas en notas de pedido: reparto del stock entre las líneas que esperan.
 *
 * Pedido de PUNTO FERRETERO (fase 4): el asesor vende productos que todavía no
 * están en el almacén, marcados PREVENTA. Cuando la mercadería entra hay que
 * saber a quién le toca, sin entregarle la misma unidad a dos pedidos y sin
 * vendérsela a un tercero por el punto de venta.
 *
 * La regla es una sola y es determinista: las líneas abiertas de un producto en
 * una sede forman una cola por orden de llegada (fecha del pedido, id del
 * pedido, id de la línea) y lo disponible se va repartiendo desde el frente.
 * Se recalcula entera cada vez, no se suma ni se resta: si el stock bajó, las
 * últimas de la cola pierden lo suyo y nunca queda asignado más de lo que hay.
 *
 * Acá vive solo la cuenta. Sin Prisma, para poder probarla entera.
 */

const numero = (valor: unknown): number => {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
};

/** 3 decimales, como el stock (venta por peso). */
const r3 = (n: number): number => Math.round((n + Number.EPSILON) * 1000) / 1000;

export interface LineaEnCola {
  detalleId: number;
  comprobanteId: number;
  /** Fecha del pedido: manda en el orden de la cola. */
  fechaEmision?: Date | string | null;
  /** Cantidad de la línea, en la unidad en que se vendió. */
  cantidad: unknown;
  /** Lo que la línea tiene asignado hoy (antes de recalcular). */
  asignada?: unknown;
  /**
   * Paquete vendido como una línea: unidades reales por cada unidad de la
   * línea. Sin él (o ≤ 1) la línea ya está en unidades de stock.
   */
  unidadesPorPaquete?: unknown;
}

export interface AsignacionDeLinea {
  detalleId: number;
  comprobanteId: number;
  cantidad: number;
  /** Lo que tenía antes del recálculo. */
  antes: number;
  /** Lo que le toca ahora. */
  asignada: number;
  /** Hay que escribirla: cambió respecto de lo guardado. */
  cambia: boolean;
  /** Quedó completa en ESTE recálculo (antes no lo estaba). */
  recienCompleta: boolean;
}

/** Unidades de stock por cada unidad de la línea (1 salvo paquetes). */
export const factorDeLinea = (unidadesPorPaquete: unknown): number => {
  const f = numero(unidadesPorPaquete);
  return f > 1 ? f : 1;
};

const tiempo = (valor: Date | string | null | undefined): number => {
  if (!valor) return 0;
  const t = valor instanceof Date ? valor.getTime() : new Date(valor).getTime();
  return Number.isFinite(t) ? t : 0;
};

/** Orden de llegada: fecha del pedido, id del pedido, id de la línea. */
export const ordenarCola = <T extends LineaEnCola>(cola: T[]): T[] =>
  [...(cola ?? [])].sort(
    (a, b) =>
      tiempo(a.fechaEmision) - tiempo(b.fechaEmision) ||
      a.comprobanteId - b.comprobanteId ||
      a.detalleId - b.detalleId,
  );

/**
 * Reparte `disponible` (unidades de stock) entre la cola, en orden.
 *
 * - Nunca asigna más que la cantidad de la línea ni más de lo que queda.
 * - Un paquete se asigna entero o no se asigna: medio paquete no se entrega.
 * - `disponible` negativo o basura vale 0: nadie recibe nada.
 * - La suma de lo asignado (en unidades de stock) nunca pasa de `disponible`.
 */
export function repartirAsignaciones(
  cola: LineaEnCola[],
  disponible: unknown,
): AsignacionDeLinea[] {
  let quedan = Math.max(0, r3(numero(disponible)));
  return ordenarCola(cola).map((linea) => {
    const cantidad = Math.max(0, r3(numero(linea.cantidad)));
    const antes = Math.max(0, r3(numero(linea.asignada)));
    const factor = factorDeLinea(linea.unidadesPorPaquete);
    const alcanza = factor > 1 ? Math.floor(quedan / factor + 1e-9) : quedan;
    const asignada = r3(Math.min(cantidad, alcanza));
    quedan = Math.max(0, r3(quedan - asignada * factor));
    return {
      detalleId: linea.detalleId,
      comprobanteId: linea.comprobanteId,
      cantidad,
      antes,
      asignada,
      cambia: asignada !== antes,
      recienCompleta: cantidad > 0 && asignada >= cantidad && antes < cantidad,
    };
  });
}

/** Suma de lo asignado, en unidades de stock. */
export const unidadesAsignadas = (
  lineas: { cantidadAsignada?: unknown; asignada?: unknown; unidadesPorPaquete?: unknown }[],
): number =>
  r3(
    (lineas ?? []).reduce(
      (total, l) =>
        total +
        Math.max(0, numero(l.cantidadAsignada ?? l.asignada)) *
          factorDeLinea(l.unidadesPorPaquete),
      0,
    ),
  );

export type EstadoLineaPreventa = 'PENDIENTE' | 'PARCIAL' | 'LISTA';

/** PENDIENTE = no llegó nada · PARCIAL = llegó una parte · LISTA = completa. */
export const estadoDeLinea = (cantidad: unknown, asignada: unknown): EstadoLineaPreventa => {
  const pedido = Math.max(0, numero(cantidad));
  const tiene = Math.max(0, numero(asignada));
  if (pedido > 0 && tiene >= pedido) return 'LISTA';
  return tiene > 0 ? 'PARCIAL' : 'PENDIENTE';
};

/** Lo que falta por llegar de una línea (nunca negativo). */
export const pendienteDeLinea = (cantidad: unknown, asignada: unknown): number =>
  Math.max(0, r3(numero(cantidad) - Math.max(0, numero(asignada))));

/**
 * Resumen de preventa de un pedido para los listados: cuántas líneas son
 * preventa y cuántas siguen esperando mercadería. Null si no tiene ninguna.
 */
export const resumenPreventaDeNota = (
  detalles:
    | { esPreventa?: boolean | null; cantidad?: unknown; cantidadAsignada?: unknown }[]
    | null
    | undefined,
): { lineas: number; pendientes: number } | null => {
  const lineas = (detalles ?? []).filter((d) => d?.esPreventa === true);
  if (lineas.length === 0) return null;
  return {
    lineas: lineas.length,
    pendientes: lineas.filter(
      (d) => estadoDeLinea(d.cantidad, d.cantidadAsignada) !== 'LISTA',
    ).length,
  };
};

/**
 * Lo que se puede vender a OTRO cliente: lo disponible menos lo que ya está
 * apartado para preventas abiertas.
 *
 * `asignadoPropio` es lo apartado para el pedido que se está convirtiendo en
 * venta: esas unidades son suyas y se le devuelven, si no la conversión de un
 * pedido completo se rechazaría contra su propia reserva.
 */
export const disponibleTrasPreventa = (
  disponible: unknown,
  asignadoAbiertas: unknown,
  asignadoPropio: unknown = 0,
): number => {
  const deOtros = Math.max(
    0,
    Math.max(0, numero(asignadoAbiertas)) - Math.max(0, numero(asignadoPropio)),
  );
  return Math.max(0, r3(Math.max(0, numero(disponible)) - deOtros));
};

/**
 * Mensaje al convertir en venta un pedido cuya preventa no llegó completa.
 * Null si alcanza (o si el producto no es de preventa en ese pedido: ahí vale
 * el mensaje de stock de siempre).
 */
export const mensajePreventaIncompleta = (p: {
  esPreventaDelPedido: boolean;
  descripcion: string;
  solicitado: unknown;
  disponible: unknown;
}): string | null => {
  if (!p.esPreventaDelPedido) return null;
  const faltan = r3(numero(p.solicitado) - Math.max(0, numero(p.disponible)));
  if (!(faltan > 0)) return null;
  return (
    `Faltan ${faltan} de "${p.descripcion}" por llegar: es una preventa de este pedido ` +
    'y todavía no se completó. Convierte el pedido cuando ingrese la mercadería.'
  );
};

/**
 * ¿Qué líneas del pedido entran como preventa?
 *
 * Solo las que el punto de venta marcó, de un producto con stock propio: un
 * kit (se vende por sus componentes) o un ítem libre no pueden esperar
 * mercadería. Devuelve los índices aceptados y el motivo del primer rechazo.
 */
export const lineasQuePidenPreventa = (
  detalles: { esPreventa?: unknown; productoId?: unknown; comboId?: unknown; descripcion?: unknown }[],
): { indices: number[]; kitRechazado: string | null } => {
  const indices: number[] = [];
  let kitRechazado: string | null = null;
  (detalles ?? []).forEach((d, i) => {
    if (d?.esPreventa !== true) return;
    if (d.comboId != null) {
      kitRechazado ??= String(d.descripcion ?? 'el kit').trim() || 'el kit';
      return;
    }
    const productoId = Number(d.productoId);
    if (Number.isInteger(productoId) && productoId > 0) indices.push(i);
  });
  return { indices, kitRechazado };
};

/** "NP01-00000012", como se lee en la lista de comprobantes. */
export const referenciaDePedido = (p: { serie?: unknown; correlativo?: unknown }): string =>
  `${String(p?.serie ?? '').trim()}-${String(p?.correlativo ?? '').trim().padStart(8, '0')}`;

/** Texto del aviso interno cuando un pedido queda completo. */
export const avisoPreventaLista = (p: {
  comprobanteId: number;
  referencia: string;
  cliente?: string | null;
}) => ({
  titulo: `Pedido ${p.referencia} listo: llegó la mercadería`,
  mensaje:
    `La preventa del pedido ${p.referencia}` +
    (p.cliente ? ` de ${p.cliente}` : '') +
    ' ya tiene todo su stock apartado. Ya se puede convertir en venta y entregar.',
  metaData: { tipo: 'PREVENTA_LISTA', comprobanteId: p.comprobanteId, referencia: p.referencia },
});
