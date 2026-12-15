/**
 * Liquidación del mes por vendedor: sueldo fijo + comisiones del mes (pedido
 * de un cliente que vende por lives, 20-11: "sueldo S/ 1,500 + S/ 10 por cada
 * pedido desde el 11").
 */

const r2 = (n: number) => Math.round(n * 100) / 100;

export type UsuarioLiquidacion = { id: number; nombre: string; sueldoFijo: unknown };
export type ComisionLiquidacion = { vendedorId: number; montoComision: unknown; estado: string };

export function armarLiquidacion(usuarios: UsuarioLiquidacion[], comisiones: ComisionLiquidacion[]) {
  const porVendedor = new Map<number, { total: number; pendiente: number; ventas: number }>();
  for (const c of comisiones) {
    const v = porVendedor.get(c.vendedorId) ?? { total: 0, pendiente: 0, ventas: 0 };
    const monto = Number(c.montoComision) || 0;
    v.total += monto;
    if (c.estado !== 'PAGADO') v.pendiente += monto;
    v.ventas += 1;
    porVendedor.set(c.vendedorId, v);
  }

  const filas = usuarios
    .map((u) => {
      const sueldoFijo = r2(Number(u.sueldoFijo) || 0);
      const com = porVendedor.get(u.id);
      return {
        vendedorId: u.id,
        nombre: u.nombre,
        sueldoFijo,
        comisiones: r2(com?.total ?? 0),
        comisionesPendientes: r2(com?.pendiente ?? 0),
        totalAPagar: r2(sueldoFijo + (com?.total ?? 0)),
      };
    })
    .filter((f) => f.sueldoFijo > 0 || f.comisiones > 0)
    .sort((a, b) => b.totalAPagar - a.totalAPagar);

  const enLista = new Set(filas.map((f) => f.vendedorId));
  return {
    filas,
    totales: {
      sueldos: r2(filas.reduce((s, f) => s + f.sueldoFijo, 0)),
      comisiones: r2(filas.reduce((s, f) => s + f.comisiones, 0)),
      totalAPagar: r2(filas.reduce((s, f) => s + f.totalAPagar, 0)),
    },
    /** Usuarios sin sueldo ni comisiones este mes, para asignarles sueldo. */
    otros: usuarios.filter((u) => !enLista.has(u.id)).map((u) => ({ id: u.id, nombre: u.nombre })),
  };
}

/** Sueldo válido: vacío o 0 = sin sueldo (null); hasta 1 millón. */
export function normalizarSueldo(valor: unknown): number | null | 'invalido' {
  if (valor === null || valor === undefined || valor === '') return null;
  const n = Number(valor);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return 'invalido';
  return n === 0 ? null : r2(n);
}
