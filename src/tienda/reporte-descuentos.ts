/**
 * Reportes de ventas por cupón y por promoción (sin base de datos).
 *
 * Los servicios agregan en SQL (un GROUP BY por cupón/promo, otro por día y
 * otro por canal) y aquí se arma la respuesta: rango en hora de Lima, días
 * sin ventas en 0, ratios y CSV. Definiciones (las mismas en el panel web y
 * en la app):
 *  - pedidos: no cancelados, creados en el rango (hora de Lima);
 *  - ventas brutas: subtotal de productos antes de descuentos;
 *  - descuento: lo que ESE cupón/promo descontó (un pedido con dos cupones
 *    reparte su descuento en dos filas, no lo duplica);
 *  - ventas netas: productos después de todos los descuentos (total − envío);
 *  - ticket promedio: ventas netas / pedidos;
 *  - tasa de uso: pedidos con ese cupón/promo / pedidos del rango.
 * Canal = tipo de entrega del pedido (ENVIO = delivery, RECOJO = en tienda).
 */
import { campoCsv, fechaLima, finDelDiaLima, inicioDelDiaLima, redondear2 } from './cupones/cupon-tienda';

export const CANALES_REPORTE = ['ENVIO', 'RECOJO'] as const;
export type CanalReporte = (typeof CANALES_REPORTE)[number];

export const MAX_DIAS_REPORTE = 366;
const DIA_MS = 86_400_000;

export interface RangoReporte {
  desde: string;
  hasta: string;
  inicio: Date;
  fin: Date;
  dias: number;
}

/**
 * Rango en fechas calendario de Lima. Sin fechas: los últimos 30 días hasta
 * hoy. Lanza Error con el mensaje para el usuario si no es válido.
 */
export function rangoReporte(desde?: string | null, hasta?: string | null, ahora = new Date()): RangoReporte {
  const h = hasta || fechaLima(ahora);
  const d = desde || fechaLima(new Date(inicioDelDiaLima(h).getTime() - 29 * DIA_MS));
  const inicio = inicioDelDiaLima(d);
  const fin = finDelDiaLima(h);
  if (fin < inicio) throw new Error('La fecha "hasta" no puede ser anterior a "desde"');
  const dias = Math.round((inicioDelDiaLima(h).getTime() - inicio.getTime()) / DIA_MS) + 1;
  if (dias > MAX_DIAS_REPORTE) throw new Error(`El rango puede tener hasta ${MAX_DIAS_REPORTE} días`);
  return { desde: d, hasta: h, inicio, fin, dias };
}

/** Todos los días del rango (YYYY-MM-DD), para que el gráfico no salte días sin ventas. */
export function diasDelRango(r: Pick<RangoReporte, 'desde' | 'dias'>): string[] {
  const base = inicioDelDiaLima(r.desde).getTime();
  // Mediodía: lejos de los bordes del día, sin sorpresas de zona horaria.
  return Array.from({ length: r.dias }, (_, i) => fechaLima(new Date(base + i * DIA_MS + 12 * 3_600_000)));
}

const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const ratio = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 10000) / 10000 : 0);

/** Fila agregada que devuelve el SQL (los numeric de Postgres llegan como Decimal o string). */
export interface FilaAgregada {
  id: number;
  pedidos: unknown;
  unidades: unknown;
  brutas: unknown;
  descuento: unknown;
  netas: unknown;
}

export interface MetricasReporte {
  pedidos: number;
  unidades: number;
  ventasBrutas: number;
  descuento: number;
  ventasNetas: number;
  ticketPromedio: number;
  tasaUso: number;
}

export function metricas(f: Omit<FilaAgregada, 'id'> | undefined, pedidosDelRango: number): MetricasReporte {
  const pedidos = num(f?.pedidos);
  const ventasNetas = redondear2(num(f?.netas));
  return {
    pedidos,
    unidades: num(f?.unidades),
    ventasBrutas: redondear2(num(f?.brutas)),
    descuento: redondear2(num(f?.descuento)),
    ventasNetas,
    ticketPromedio: pedidos > 0 ? redondear2(ventasNetas / pedidos) : 0,
    tasaUso: ratio(pedidos, pedidosDelRango),
  };
}

export interface PuntoSerie {
  fecha: string;
  pedidos: number;
  descuento: number;
  ventasNetas: number;
}

/** Serie diaria completa: los días que el SQL no trajo van en 0. */
export function serieCompleta(
  rango: Pick<RangoReporte, 'desde' | 'dias'>,
  filas: Array<{ dia: string | Date; pedidos: unknown; descuento: unknown; netas: unknown }>,
): PuntoSerie[] {
  const porDia = new Map(
    filas.map((f) => [typeof f.dia === 'string' ? f.dia.slice(0, 10) : f.dia.toISOString().slice(0, 10), f]),
  );
  return diasDelRango(rango).map((fecha) => {
    const f = porDia.get(fecha);
    return {
      fecha,
      pedidos: num(f?.pedidos),
      descuento: redondear2(num(f?.descuento)),
      ventasNetas: redondear2(num(f?.netas)),
    };
  });
}

export interface FilaReporte extends MetricasReporte {
  id: number;
  nombre: string;
}

const COLUMNAS_CSV = [
  'Pedidos',
  'Unidades',
  'Ventas brutas',
  'Descuento',
  'Ventas netas',
  'Ticket promedio',
  'Tasa de uso (%)',
] as const;

/** CSV (separado por comas, UTF-8 con BOM para que Excel lea las tildes). */
export function csvReporte(
  titulo: string,
  rango: Pick<RangoReporte, 'desde' | 'hasta'>,
  filas: Array<FilaReporte & { extra?: Record<string, unknown> }>,
  columnasExtra: string[] = [],
): string {
  const n = (v: number) => v.toFixed(2);
  const lineas = [
    [titulo, ...columnasExtra, ...COLUMNAS_CSV].map(campoCsv).join(','),
    ...filas.map((f) =>
      [
        campoCsv(f.nombre),
        ...columnasExtra.map((c) => campoCsv(f.extra?.[c] ?? '')),
        String(f.pedidos),
        String(f.unidades),
        n(f.ventasBrutas),
        n(f.descuento),
        n(f.ventasNetas),
        n(f.ticketPromedio),
        (f.tasaUso * 100).toFixed(2),
      ].join(','),
    ),
    '',
    `${campoCsv('Rango (hora de Lima)')},${rango.desde},${rango.hasta}`,
  ];
  return `﻿${lineas.join('\r\n')}\r\n`;
}
