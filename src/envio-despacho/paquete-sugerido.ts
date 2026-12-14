/**
 * Paquete sugerido a partir de los productos de la venta (PUNTO FERRETERO
 * 28-11): el asesor ya no escribe el peso ni las medidas al coordinar el envío
 * por Shalom; salen de la ficha de cada producto ("Datos para envío").
 *
 * Sin Prisma, para poder probarlo entero.
 *
 * - Peso: suma de `pesoGramos × cantidad`, en kg con 2 decimales.
 * - Caja: una sola caja con los productos apilados. Largo = el mayor largo,
 *   ancho = el mayor ancho, alto = la suma de `alto × cantidad`. Es una cota
 *   simple (no acomoda productos lado a lado): la caja real puede ser menor,
 *   nunca debería ser mayor.
 * - Una variante sin dato propio usa el de su producto padre (`padre`).
 * - El tamaño de Shalom se sugiere cuando TODOS los productos tienen peso: con
 *   medidas completas, por peso y caja; si a alguno le faltan medidas, solo por
 *   peso (PUNTO FERRETERO 03-12). Con un producto sin peso no se adivina.
 * - Si no entra en ningún tamaño (más de 10 kg o más grande que el L), Shalom
 *   lo cobra como "Otra medida": se sugiere OTRA y se avisa (`excedeShalom`).
 * - N° de paquetes: cada unidad de un producto con `paquetesEnvio` va en esos
 *   paquetes propios (una escalera en 2 bultos); los productos sin ese dato
 *   van juntos en UNA caja común. Solo se sugiere si algún producto lo tiene.
 */

export type TamanoShalomKey = 'SOBRE' | 'XXS' | 'XS' | 'S' | 'M' | 'L' | 'OTRA';

type Medida = number | string | { toString(): string } | null | undefined;

export interface MedidasProducto {
  pesoGramos?: Medida;
  altoCm?: Medida;
  anchoCm?: Medida;
  largoCm?: Medida;
  /** Paquetes en que viaja una unidad; vacío = va en la caja común. */
  paquetesEnvio?: Medida;
}

export interface LineaPaquete extends MedidasProducto {
  cantidad: number | string;
  descripcion?: string | null;
  /** Producto padre de una variante: da el dato que la variante no tiene. */
  padre?: MedidasProducto | null;
}

export interface PaqueteSugerido {
  /** Peso total en kg; null si ningún producto tiene peso. */
  pesoKg: number | null;
  /** Medidas de la caja; null (las tres) si ningún producto tiene alto, ancho y largo. */
  altoCm: number | null;
  anchoCm: number | null;
  largoCm: number | null;
  volumenCm3: number | null;
  /** Todos los productos tienen peso y las tres medidas. */
  completos: boolean;
  /** Productos a los que les falta el peso o alguna medida. */
  sinDatos: string[];
  /** Productos sin peso (sin él no se sugiere tamaño). */
  sinPeso: string[];
  /** Tamaño de Shalom sugerido; null si faltan datos o no entra en ninguno. */
  shalomTamano: TamanoShalomKey | null;
  /** Con qué se eligió el tamaño: peso y caja, o solo peso (faltan medidas). */
  tamanoSegun: 'PESO_Y_MEDIDAS' | 'PESO' | null;
  /** Pesa o mide más que el Paquete L: en Shalom va como "Otra medida". */
  excedeShalom: boolean;
  /** N° de paquetes del envío; null si ningún producto dice en cuántos viaja. */
  nroPaquetes: number | null;
}

/**
 * Tope de cada tamaño de Shalom: lados de la caja (cm, en cualquier orden) y
 * peso (kg). Tal como los muestra Shalom Pro en "Registro individual"
 * (pro.shalom.pe/registroindividual, 03-12-2026). Están de menor a mayor: se
 * sugiere el primero en el que entra el paquete. Lo que no entra en el L va
 * como "Otra medida" (con sus medidas), que la creación automática no admite.
 *
 * SOBRE no está: es para documentos y no se sugiere para productos.
 */
export const LIMITES_TAMANO_SHALOM: {
  key: TamanoShalomKey;
  ladosCm: [number, number, number];
  pesoMaxKg: number;
}[] = [
  { key: 'XXS', ladosCm: [15, 10, 10], pesoMaxKg: 0.25 },
  { key: 'XS', ladosCm: [15, 20, 12], pesoMaxKg: 0.5 },
  { key: 'S', ladosCm: [20, 30, 12], pesoMaxKg: 2 },
  { key: 'M', ladosCm: [24, 30, 20], pesoMaxKg: 5 },
  { key: 'L', ladosCm: [42, 30, 23], pesoMaxKg: 10 },
];

const positivo = (v: Medida): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * El tamaño más chico en el que entra la caja (girándola) con ese peso. Sin
 * medidas (`ladosCm` null) se elige solo por peso.
 */
export function tamanoShalomPara(
  pesoKg: number,
  ladosCm: [number, number, number] | null,
): TamanoShalomKey | null {
  const lados = ladosCm ? [...ladosCm].sort((a, b) => b - a) : [0, 0, 0];
  for (const t of LIMITES_TAMANO_SHALOM) {
    const tope = [...t.ladosCm].sort((a, b) => b - a);
    if (pesoKg <= t.pesoMaxKg && lados.every((lado, i) => lado <= tope[i])) return t.key;
  }
  return null;
}

export function paqueteSugerido(lineas: LineaPaquete[]): PaqueteSugerido {
  let gramos = 0;
  let hayPeso = false;
  let alto = 0;
  let ancho = 0;
  let largo = 0;
  let hayMedidas = false;
  let contadas = 0;
  let paquetesPropios = 0;
  let hayPaquetes = false;
  let hayCajaComun = false;
  const sinDatos: string[] = [];
  const sinPeso: string[] = [];

  for (const l of lineas ?? []) {
    const cantidad = Number(l.cantidad);
    if (!Number.isFinite(cantidad) || cantidad <= 0) continue;
    contadas++;
    const peso = positivo(l.pesoGramos) ?? positivo(l.padre?.pesoGramos);
    const altoP = positivo(l.altoCm) ?? positivo(l.padre?.altoCm);
    const anchoP = positivo(l.anchoCm) ?? positivo(l.padre?.anchoCm);
    const largoP = positivo(l.largoCm) ?? positivo(l.padre?.largoCm);
    const conMedidas = altoP !== null && anchoP !== null && largoP !== null;
    const paquetes = positivo(l.paquetesEnvio) ?? positivo(l.padre?.paquetesEnvio);
    if (paquetes !== null) {
      paquetesPropios += Math.round(paquetes) * Math.ceil(cantidad);
      hayPaquetes = true;
    } else {
      hayCajaComun = true;
    }

    if (peso !== null) {
      gramos += peso * cantidad;
      hayPeso = true;
    }
    if (conMedidas) {
      alto += altoP * cantidad;
      ancho = Math.max(ancho, anchoP);
      largo = Math.max(largo, largoP);
      hayMedidas = true;
    }
    if (peso === null || !conMedidas) {
      const nombre = String(l.descripcion ?? '').trim() || 'Producto sin nombre';
      if (!sinDatos.includes(nombre)) sinDatos.push(nombre);
      if (peso === null && !sinPeso.includes(nombre)) sinPeso.push(nombre);
    }
  }

  const completos = contadas > 0 && sinDatos.length === 0;
  const pesoKg = hayPeso ? r2(gramos / 1000) : null;
  const altoCm = hayMedidas ? r2(alto) : null;
  const anchoCm = hayMedidas ? r2(ancho) : null;
  const largoCm = hayMedidas ? r2(largo) : null;
  const conPeso = contadas > 0 && sinPeso.length === 0 && pesoKg !== null;
  const tamanoSegun = !conPeso ? null : completos && hayMedidas ? ('PESO_Y_MEDIDAS' as const) : ('PESO' as const);
  const entraEn = !tamanoSegun
    ? null
    : tamanoShalomPara(gramos / 1000, tamanoSegun === 'PESO_Y_MEDIDAS' ? [largo, ancho, alto] : null);
  // Lo que no entra en el L va como "Otra medida" (Mathyu `custom`, 03-12).
  const shalomTamano: TamanoShalomKey | null = entraEn ?? (tamanoSegun ? 'OTRA' : null);
  return {
    pesoKg,
    altoCm,
    anchoCm,
    largoCm,
    volumenCm3: hayMedidas ? r2(alto * ancho * largo) : null,
    completos,
    sinDatos,
    sinPeso,
    shalomTamano,
    tamanoSegun,
    excedeShalom: tamanoSegun !== null && entraEn === null,
    nroPaquetes: hayPaquetes ? paquetesPropios + (hayCajaComun ? 1 : 0) : null,
  };
}

/**
 * Lo que el paquete sugerido aporta a un despacho al guardarlo: solo los
 * campos que se pudieron calcular y que están vacíos tanto en lo que mandó la
 * pantalla (`dto`) como en lo ya guardado (`guardado`). Nunca pisa un valor.
 * El tamaño de Shalom (`shalomTipoProducto`, id del selector) solo se propone
 * cuando el envío va por Shalom.
 */
export function camposDesdePaquete(
  paquete: PaqueteSugerido,
  dto: Record<string, any>,
  guardado: Record<string, any> | null | undefined,
  opciones: { esShalom: boolean; idDeTamano: (key: TamanoShalomKey) => number | undefined },
): Partial<Record<'pesoKg' | 'altoCm' | 'anchoCm' | 'largoCm' | 'shalomTipoProducto' | 'nroPaquetes', number>> {
  const vacio = (campo: string) => !(Number(dto?.[campo]) > 0) && !(Number(guardado?.[campo]) > 0);
  const campos: Record<string, number> = {};
  // El DTO exige al menos 0.1 kg: un peso menor se sube a ese mínimo.
  if (paquete.pesoKg !== null && vacio('pesoKg')) campos.pesoKg = Math.max(0.1, paquete.pesoKg);
  // Las medidas van juntas: si el usuario o el despacho ya tienen alguna, no
  // se mezclan con las calculadas.
  if (
    paquete.altoCm !== null && paquete.anchoCm !== null && paquete.largoCm !== null &&
    vacio('altoCm') && vacio('anchoCm') && vacio('largoCm')
  ) {
    campos.altoCm = paquete.altoCm;
    campos.anchoCm = paquete.anchoCm;
    campos.largoCm = paquete.largoCm;
  }
  // N° de paquetes: la pantalla ya lo propone y el usuario lo puede bajar a 1,
  // así que solo se completa cuando no vino en el pedido (app, integraciones)
  // y lo guardado sigue en el 1 por defecto.
  const sinPaquetes =
    (dto?.nroPaquetes === undefined || dto?.nroPaquetes === null) && !(Number(guardado?.nroPaquetes) > 1);
  if (paquete.nroPaquetes !== null && paquete.nroPaquetes > 1 && sinPaquetes) {
    campos.nroPaquetes = paquete.nroPaquetes;
  }
  if (opciones.esShalom && paquete.shalomTamano && vacio('shalomTipoProducto')) {
    const id = opciones.idDeTamano(paquete.shalomTamano);
    if (id) campos.shalomTipoProducto = id;
  }
  return campos;
}
