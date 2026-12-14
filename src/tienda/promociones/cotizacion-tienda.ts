/**
 * Cotización del carrito: promociones + cupones + envío (sin base de datos).
 *
 * La usan el checkout ("cotizar carrito" y "aplicar cupón") y la creación del
 * pedido, así lo que el comprador ve es lo que después se cobra.
 *
 * Cupones y promociones:
 *  - Hasta dos cupones (MAX_CUPONES_POR_PEDIDO) si los dos se aceptan
 *    (`motivoNoCombinables`): típico, uno de descuento + uno de envío gratis.
 *  - Cada cupón se calcula sobre lo que queda después de las promociones de
 *    línea (una línea con 2x1 ya vale la mitad: el 10 % es sobre esa mitad).
 *    Varios cupones usan la misma base (no se encadenan) y se aplican en orden
 *    fijo —porcentaje, monto fijo, envío gratis— recortados a lo que queda: el
 *    total nunca es negativo.
 *  - Una promo va con los cupones si ella es `combinableConCupon` y todos los
 *    cupones son `combinaConPromociones`. Si todas las promos aplicadas van,
 *    se aplica todo. Si alguna no, se prueban las combinaciones (todas las
 *    promos sin cupón; cada cupón y los dos, con las promos que sí van) y gana
 *    la que más ahorra al cliente; a igual ahorro, la de menos cupones (no
 *    gasta usos). `mensajeCupon` y `cupones[].mensaje` lo explican.
 */
import {
  descuentosEnOrden,
  evaluarCupon,
  MAX_CUPONES_POR_PEDIDO,
  motivoNoCombinables,
  ordenarCupones,
  redondear2,
  type ContextoCupon,
  type CuponParaEvaluar,
  type LineaParaCupon,
  type ResultadoCupon,
} from '../cupones/cupon-tienda';
import {
  evaluarPromociones,
  type LineaPromo,
  type PromocionParaEvaluar,
  type ResultadoPromociones,
  type UsosPromociones,
} from './promocion-tienda';

export interface LineaCotizacion extends LineaPromo, LineaParaCupon {}

export interface CuponDeCotizacion {
  cupon: CuponParaEvaluar | null;
  usos: ContextoCupon['usos'];
  tipoEntrega?: ContextoCupon['tipoEntrega'];
  envioACoordinar?: boolean | null;
  /** Lo que escribió el comprador (para el mensaje si no existe). */
  codigo?: string;
}

export interface EntradaCotizacion {
  lineas: LineaCotizacion[];
  promociones: PromocionParaEvaluar[];
  usosPromociones?: UsosPromociones;
  ahora: Date;
  /** Envío sin descuentos (ya con "envío gratis desde S/ X" aplicado). */
  costoEnvio: number;
  /** Un cupón (compatibilidad). Si viene `cupones`, se ignora. */
  cupon?: CuponDeCotizacion | null;
  /** Hasta MAX_CUPONES_POR_PEDIDO, en el orden en que se escribieron. */
  cupones?: CuponDeCotizacion[] | null;
}

/** Resultado de cada cupón pedido, en el orden en que se escribieron. */
export interface CuponCotizado {
  /** Índice en `cupones` de la entrada. */
  indice: number;
  cuponId?: number;
  codigo?: string;
  resultado: ResultadoCupon;
  aplicado: boolean;
  /** Lo que de verdad descuenta en el pedido (ya recortado). */
  descuento: number;
  envioGratis: boolean;
  /** Por qué un cupón válido quedó fuera. */
  mensaje?: string;
}

export interface Cotizacion {
  subtotal: number;
  promociones: ResultadoPromociones;
  descuentoPromociones: number;
  /** Primer cupón pedido (compatibilidad con un solo cupón). Válido no siempre es aplicado. */
  cupon: ResultadoCupon | null;
  /** ¿Quedó aplicado algún cupón? */
  cuponAplicado: boolean;
  /** Por qué un cupón válido quedó fuera o por qué se quitaron promos. */
  mensajeCupon?: string;
  /** Suma de los cupones aplicados. */
  descuentoCupon: number;
  cupones: CuponCotizado[];
  costoEnvio: number;
  baseProductos: number;
  total: number;
}

const netas = (lineas: LineaCotizacion[], res: ResultadoPromociones): LineaCotizacion[] =>
  lineas.map((l, i) => ({ ...l, subtotal: redondear2(Math.max(0, l.subtotal - (res.descuentoPorLinea[i] ?? 0))) }));

const lista = (nombres: string[]) =>
  nombres.length <= 1 ? `«${nombres[0] ?? ''}»` : `${nombres.slice(0, -1).map((n) => `«${n}»`).join(', ')} y «${nombres[nombres.length - 1]}»`;

interface Candidato {
  promos: ResultadoPromociones;
  /** Índices (en la entrada) de los cupones que aplica. */
  cupones: number[];
}

interface Armado {
  descuentoPromociones: number;
  baseProductos: number;
  costoEnvio: number;
  total: number;
  /** Descuento recortado por índice de cupón aplicado. */
  descuentos: Map<number, number>;
  envioGratis: boolean;
}

/** Totales de un candidato: promos, luego cupones en orden fijo, envío. */
function totales(
  subtotal: number,
  costoEnvio: number,
  c: Candidato,
  resultados: ResultadoCupon[],
  cupones: CuponDeCotizacion[],
): Armado {
  const descuentoPromociones = redondear2(Math.min(c.promos.descuentoTotal, Math.max(subtotal, 0)));
  const despuesPromos = Math.max(0, redondear2(subtotal - descuentoPromociones));
  const orden = ordenarCupones(
    c.cupones.map((i) => ({ i, tipo: cupones[i].cupon!.tipo, codigo: cupones[i].cupon!.codigo })),
  );
  const recortados = descuentosEnOrden(despuesPromos, orden.map((o) => resultados[o.i].descuento));
  const descuentos = new Map(orden.map((o, k) => [o.i, recortados[k]]));
  const descuentoCupon = redondear2(recortados.reduce((s, n) => s + n, 0));
  const envioGratis = c.cupones.some((i) => resultados[i].envioGratis);
  const envio = envioGratis ? 0 : costoEnvio;
  const baseProductos = Math.max(0, redondear2(despuesPromos - descuentoCupon));
  return {
    descuentoPromociones,
    baseProductos,
    costoEnvio: envio,
    total: redondear2(baseProductos + envio),
    descuentos,
    envioGratis,
  };
}

/** Subconjuntos no vacíos de los índices, de más grande a más chico (a lo más 2). */
function subconjuntos(ids: number[]): number[][] {
  if (ids.length <= 1) return ids.length ? [ids] : [];
  return [ids, ...ids.map((i) => [i])];
}

export function cotizarCarrito(e: EntradaCotizacion): Cotizacion {
  const subtotal = redondear2(e.lineas.reduce((s, l) => s + (Number(l.subtotal) || 0), 0));
  const ctx = { ahora: e.ahora, usos: e.usosPromociones };
  const todas = evaluarPromociones(e.promociones, e.lineas, ctx);
  const pedidos = (e.cupones ?? (e.cupon ? [e.cupon] : [])).slice(0, MAX_CUPONES_POR_PEDIDO);

  const evaluar = (c: CuponDeCotizacion, res: ResultadoPromociones) =>
    evaluarCupon(c.cupon, {
      lineas: netas(e.lineas, res),
      ahora: e.ahora,
      usos: c.usos,
      tipoEntrega: c.tipoEntrega,
      envioACoordinar: c.envioACoordinar,
    });

  const conPromos = (ids: number[]) => ids.every((i) => pedidos[i].cupon?.combinaConPromociones !== false);
  /** Promos aplicadas que no pueden ir con esos cupones. */
  const noVan = (ids: number[]) => todas.aplicadas.filter((a) => !a.combinableConCupon || !conPromos(ids));
  const conAvisos = (r: ResultadoPromociones): ResultadoPromociones => ({ ...r, avisos: todas.avisos });
  /** Las promos que quedan si van esos cupones. */
  const promosPara = (ids: number[]): ResultadoPromociones => {
    if (!noVan(ids).length) return todas;
    const permitidas = conPromos(ids) ? e.promociones.filter((p) => p.combinableConCupon === true) : [];
    return conAvisos(evaluarPromociones(permitidas, e.lineas, ctx));
  };

  // 1) Cada cupón por su cuenta: con todas las promos o, si así no vale (p. ej.
  // su mínimo), con las promos que sí van con él. Luego si van juntos: el que
  // no se acepta con uno anterior queda como no válido.
  const resultadosTodas = pedidos.map((c) => evaluar(c, todas));
  const validez = pedidos.map((c, i) =>
    resultadosTodas[i].valido || !c.cupon ? resultadosTodas[i] : evaluar(c, promosPara([i])),
  );
  const validos: number[] = [];
  pedidos.forEach((c, i) => {
    if (!validez[i].valido || !c.cupon) return;
    const choque = validos.map((j) => motivoNoCombinables(pedidos[j].cupon!, c.cupon!)).find(Boolean);
    if (choque) {
      validez[i] = resultadosTodas[i] = {
        valido: false,
        codigoMotivo: 'NO_COMBINABLE',
        motivo: choque,
        descuento: 0,
        subtotalElegible: 0,
        envioGratis: false,
      };
      return;
    }
    validos.push(i);
  });

  const salida = (
    c: Candidato,
    resultados: ResultadoCupon[],
    mensajes: Map<number, string>,
    mensajeCupon?: string,
  ): Cotizacion => {
    const t = totales(subtotal, e.costoEnvio, c, resultados, pedidos);
    const aplicados = new Set(c.cupones);
    const cupones: CuponCotizado[] = pedidos.map((p, i) => {
      // Un cupón que no entró se informa con su mejor resultado posible.
      const resultado = aplicados.has(i) ? resultados[i] : validez[i];
      return {
        indice: i,
        ...(p.cupon ? { cuponId: p.cupon.id, codigo: p.cupon.codigo } : p.codigo ? { codigo: p.codigo } : {}),
        resultado,
        aplicado: aplicados.has(i),
        descuento: aplicados.has(i) ? (t.descuentos.get(i) ?? 0) : 0,
        envioGratis: aplicados.has(i) && resultado.envioGratis,
        ...(mensajes.get(i) ? { mensaje: mensajes.get(i) } : {}),
      };
    });
    const descuentoCupon = redondear2(cupones.reduce((s, x) => s + x.descuento, 0));
    return {
      subtotal,
      promociones: c.promos,
      descuentoPromociones: t.descuentoPromociones,
      cupon: pedidos.length ? cupones[0].resultado : null,
      cuponAplicado: c.cupones.length > 0,
      ...(mensajeCupon ? { mensajeCupon } : {}),
      descuentoCupon,
      cupones,
      costoEnvio: t.costoEnvio,
      baseProductos: t.baseProductos,
      total: t.total,
    };
  };

  if (!validos.length) return salida({ promos: todas, cupones: [] }, validez, new Map());

  // 2) Todas las promos aplicadas van con todos los cupones válidos: se aplica todo.
  if (!noVan(validos).length && validos.every((i) => resultadosTodas[i].valido)) {
    return salida({ promos: todas, cupones: validos }, resultadosTodas, new Map());
  }

  // 3) Hay conflicto: se comparan las combinaciones y gana la que más ahorra.
  type Opcion = { c: Candidato; resultados: ResultadoCupon[]; ahorro: number };
  const ahorroDe = (c: Candidato, resultados: ResultadoCupon[]) =>
    redondear2(subtotal + e.costoEnvio - totales(subtotal, e.costoEnvio, c, resultados, pedidos).total);
  const sinCupones: Candidato = { promos: todas, cupones: [] };
  let ganadora: Opcion = { c: sinCupones, resultados: validez, ahorro: ahorroDe(sinCupones, validez) };
  for (const ids of subconjuntos(validos)) {
    const promos = promosPara(ids);
    const resultados = pedidos.map((c, i) => (ids.includes(i) ? evaluar(c, promos) : validez[i]));
    // Con esas promos un cupón puede no valer (p. ej. su mínimo): la opción no cuenta.
    if (!ids.every((i) => resultados[i].valido)) continue;
    const c: Candidato = { promos, cupones: ids };
    const ahorro = ahorroDe(c, resultados);
    // Mayor ahorro; a igual ahorro, menos cupones (las promos no gastan usos).
    if (ahorro > ganadora.ahorro || (ahorro === ganadora.ahorro && ids.length < ganadora.c.cupones.length)) {
      ganadora = { c, resultados, ahorro };
    }
  }

  const fuera = validos.filter((i) => !ganadora.c.cupones.includes(i));
  const mensajes = new Map<number, string>();
  let mensajeCupon: string | undefined;
  if (fuera.length) {
    for (const i of fuera) {
      const con = lista(noVan([i]).map((a) => a.nombre));
      mensajes.set(i, `Tu cupón ${pedidos[i].cupon!.codigo} no se combina con ${con}: mantuvimos la promoción porque ahorras más.`);
    }
    mensajeCupon =
      fuera.length === validos.length
        ? `Tu cupón no se combina con ${lista(noVan(validos).map((a) => a.nombre))}: mantuvimos la promoción porque ahorras más.`
        : mensajes.get(fuera[0]);
  } else {
    const varios = validos.length > 1;
    mensajeCupon = `Tu cupón no se combina con ${lista(noVan(validos).map((a) => a.nombre))}: aplicamos ${
      varios ? 'los cupones' : 'el cupón'
    } porque ahorras más.`;
  }
  return salida(ganadora.c, ganadora.resultados, mensajes, mensajeCupon);
}
