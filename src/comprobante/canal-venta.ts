/**
 * Por qué canal llegó la venta (opcional). Distinto del medio de pago: el
 * dashboard ya tenía "Ventas por Canal", pero ahí canal = cómo pagó.
 *
 * Pedido 16-11: venden por WhatsApp, lives de TikTok, Facebook y la web, y
 * quieren ver cuál vende más para invertir ahí.
 */
export const CANALES_VENTA = [
  'WHATSAPP',
  'TIKTOK',
  'FACEBOOK',
  'INSTAGRAM',
  'WEB',
  'TIENDA_FISICA',
  'LLAMADA',
  'REFERIDO',
  // Cliente que vuelve a comprar (MASCOOTAS, 23-11).
  'RECOMPRA',
  'OTRO',
] as const;

export type CanalVenta = (typeof CANALES_VENTA)[number];

export const ETIQUETA_CANAL: Record<CanalVenta, string> = {
  WHATSAPP: 'WhatsApp',
  TIKTOK: 'TikTok / Live',
  FACEBOOK: 'Facebook',
  INSTAGRAM: 'Instagram',
  WEB: 'Web / Tienda virtual',
  TIENDA_FISICA: 'Tienda física',
  LLAMADA: 'Llamada',
  REFERIDO: 'Recomendación',
  RECOMPRA: 'Recompra',
  OTRO: 'Otro',
};

/** Valor guardable: uno de la lista, o null si viene vacío o desconocido. */
export function normalizarCanalVenta(valor: unknown): CanalVenta | null {
  const v = String(valor ?? '').trim().toUpperCase();
  return (CANALES_VENTA as readonly string[]).includes(v) ? (v as CanalVenta) : null;
}

type FilaCanal = {
  canalVenta: string | null;
  monto: number;
  ventas: number;
};

/**
 * Total y número de ventas por canal, de mayor a menor. Lo que no tiene canal
 * va aparte como "Sin canal" (y al final), para que se vea cuánto falta marcar.
 */
export function resumenPorCanal(filas: FilaCanal[]) {
  const acum = new Map<string, { monto: number; ventas: number }>();
  for (const f of filas) {
    const clave = normalizarCanalVenta(f.canalVenta) ?? 'SIN_CANAL';
    const a = acum.get(clave) ?? { monto: 0, ventas: 0 };
    a.monto += Number(f.monto) || 0;
    a.ventas += Number(f.ventas) || 0;
    acum.set(clave, a);
  }
  const total = [...acum.values()].reduce((s, a) => s + a.monto, 0);
  return [...acum.entries()]
    .map(([canal, a]) => ({
      canal,
      name: canal === 'SIN_CANAL' ? 'Sin canal' : ETIQUETA_CANAL[canal as CanalVenta],
      value: Math.round(a.monto * 100) / 100,
      ventas: a.ventas,
      percentage: total > 0 ? (a.monto / total) * 100 : 0,
    }))
    .sort((x, y) =>
      x.canal === 'SIN_CANAL' ? 1 : y.canal === 'SIN_CANAL' ? -1 : y.value - x.value,
    );
}
