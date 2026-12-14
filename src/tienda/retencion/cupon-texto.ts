/** Cupón vigente y activo para regalar (recordatorio o popup). */
export interface CuponRegalable {
  id: number;
  codigo: string;
  tipo: 'PORCENTAJE' | 'MONTO_FIJO' | 'ENVIO_GRATIS' | string;
  valor: unknown;
  montoMinimo?: unknown;
  activo: boolean;
  fechaInicio: Date | null;
  fechaFin: Date | null;
}

const n = (v: unknown) => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};
const soles = (v: number) => `S/ ${Number.isInteger(v) ? v : v.toFixed(2)}`;

export function cuponVigente(c: CuponRegalable | null | undefined, ahora = new Date()): boolean {
  if (!c?.activo) return false;
  if (c.fechaInicio && c.fechaInicio.getTime() > ahora.getTime()) return false;
  if (c.fechaFin && c.fechaFin.getTime() < ahora.getTime()) return false;
  return true;
}

/** "10% de descuento en compras desde S/ 50" — lo que se le dice al comprador. */
export function textoCupon(c: Pick<CuponRegalable, 'tipo' | 'valor' | 'montoMinimo'>): string {
  const base =
    c.tipo === 'PORCENTAJE'
      ? `${n(c.valor)}% de descuento`
      : c.tipo === 'MONTO_FIJO'
        ? `${soles(n(c.valor))} de descuento`
        : 'envío gratis';
  const minimo = n(c.montoMinimo);
  return minimo > 0 ? `${base} en compras desde ${soles(minimo)}` : base;
}
