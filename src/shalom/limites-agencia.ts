/**
 * Hasta qué tamaño, peso y volumen recibe (o envía) una agencia de Shalom,
 * tal como lo publica Shalom y lo devuelve Mathyu (`receiveLimit` /
 * `sendLimit` en GET /shalom/agencies, 03-12-2026). Algunas agencias solo
 * reciben hasta Paquete M: mandarles un L u "Otra medida" hace rebotar el
 * pedido.
 */
export interface LimiteAgencia {
  /** Texto de Shalom, p. ej. "HASTA PAQUETE M" o "HASTA 75 KG / 1 M3". */
  label: string | null;
  /** Tamaño máximo (xxs…l); null = no limita por tamaño. */
  maxPackage: string | null;
  maxWeightKg: number | null;
  maxVolumeM3: number | null;
}

const ORDEN = ['SOBRE', 'XXS', 'XS', 'S', 'M', 'L', 'OTRA'];

const num = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export function normalizarLimite(raw: any): LimiteAgencia | null {
  if (!raw || typeof raw !== 'object') return null;
  const lim: LimiteAgencia = {
    label: raw.label ? String(raw.label).trim() : null,
    maxPackage: raw.maxPackage ? String(raw.maxPackage).trim().toUpperCase() : null,
    maxWeightKg: num(raw.maxWeightKg),
    maxVolumeM3: num(raw.maxVolumeM3),
  };
  return lim.label || lim.maxPackage || lim.maxWeightKg || lim.maxVolumeM3 ? lim : null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Por qué un envío no entra en el límite de una agencia (texto para el
 * usuario), o null si entra o la agencia no informa límite. `quien` es
 * "recibe" (destino) o "envía" (origen).
 */
export function fueraDeLimite(
  limite: LimiteAgencia | null | undefined,
  envio: { tamano: string; pesoKg?: number | null; ladosCm?: [number, number, number] | null },
  agencia: string,
  quien: 'recibe' | 'envía',
): string | null {
  if (!limite) return null;
  const tamano = String(envio.tamano || '').toUpperCase();
  const texto = limite.label ? ` (${limite.label})` : '';
  if (limite.maxPackage) {
    const max = ORDEN.indexOf(limite.maxPackage);
    const pedido = ORDEN.indexOf(tamano);
    if (max >= 0 && pedido > max) {
      const nombre = tamano === 'OTRA' ? '"Otra medida"' : `Paquete ${tamano}`;
      return `La agencia ${agencia} ${quien} hasta Paquete ${limite.maxPackage}${texto}: no acepta ${nombre}. Elige otra agencia o un tamaño menor.`;
    }
  }
  const peso = Number(envio.pesoKg) || 0;
  if (limite.maxWeightKg && peso > limite.maxWeightKg) {
    return `La agencia ${agencia} ${quien} hasta ${limite.maxWeightKg} kg por bulto${texto} y el paquete pesa ${r2(peso)} kg.`;
  }
  const lados = envio.ladosCm;
  if (limite.maxVolumeM3 && lados && lados.every((l) => l > 0)) {
    const vol = (lados[0] * lados[1] * lados[2]) / 1_000_000;
    if (vol > limite.maxVolumeM3) {
      return `La agencia ${agencia} ${quien} hasta ${limite.maxVolumeM3} m³ por bulto${texto} y el paquete mide ${r2(vol)} m³.`;
    }
  }
  return null;
}

/** Topes de Shalom Pro para "Otra medida" (Mathyu, 03-12): cada lado hasta 150 cm, hasta 500 kg. */
export const TOPE_OTRA_MEDIDA = { ladoCm: 150, pesoKg: 500 };

/** Por qué un bulto no puede ir como "Otra medida", o null si puede. */
export function fueraDeOtraMedida(pesoKg: number, ladosCm: [number, number, number]): string | null {
  const nombres = ['largo', 'ancho', 'alto'];
  const i = ladosCm.findIndex((l) => l > TOPE_OTRA_MEDIDA.ladoCm);
  if (i >= 0) {
    return `Shalom acepta "Otra medida" de hasta ${TOPE_OTRA_MEDIDA.ladoCm} cm por lado y el ${nombres[i]} es ${ladosCm[i]} cm. Divide el envío en bultos más chicos.`;
  }
  if (pesoKg > TOPE_OTRA_MEDIDA.pesoKg) {
    return `Shalom acepta "Otra medida" de hasta ${TOPE_OTRA_MEDIDA.pesoKg} kg por bulto y el paquete pesa ${r2(pesoKg)} kg. Divide el envío en bultos más chicos.`;
  }
  return null;
}
