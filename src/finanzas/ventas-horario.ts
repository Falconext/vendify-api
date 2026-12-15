import { ETIQUETA_CANAL, normalizarCanalVenta, type CanalVenta } from '../comprobante/canal-venta';
import { fechaEnPeru } from '../comisiones/pedido-del-dia';

/**
 * ¿A qué hora se vende más, quién vende y por qué canal?
 *
 * Pedido de un cliente que vende por lives (20-11): sus vendedoras trabajan en
 * horarios cambiantes (5:30–8, 14–16:30, 20–23) y quiere ver en qué horas
 * entran más pedidos para "explotar" esos horarios. La hora es la de registro
 * del pedido, en hora de Perú.
 */

export type FilaVentaHorario = {
  creadoEn: Date;
  vendedorId: number | null;
  vendedorNombre: string | null;
  canalVenta: string | null;
  /** En soles. */
  monto: number;
};

/** Un turno de venta: horas "HH:MM" en Perú; si `hasta` ≤ `desde` cruza la medianoche. */
export type Turno = { id: string; nombre: string; desde: string; hasta: string };

/** Sin turnos propios: las cuatro partes del día de siempre. */
export const FRANJAS: Turno[] = [
  { id: 'madrugada', nombre: 'Madrugada', desde: '00:00', hasta: '06:00' },
  { id: 'manana', nombre: 'Mañana', desde: '06:00', hasta: '12:00' },
  { id: 'tarde', nombre: 'Tarde', desde: '12:00', hasta: '18:00' },
  { id: 'noche', nombre: 'Noche', desde: '18:00', hasta: '24:00' },
];

/** Pedidos que no caen en ningún turno propio. */
export const FUERA_DE_TURNO = 'fuera';

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const minutosDe = (hhmm: string) =>
  hhmm === '24:00' ? 1440 : Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

const enTurno = (minuto: number, t: Turno) => {
  const desde = minutosDe(t.desde);
  const hasta = minutosDe(t.hasta);
  return desde < hasta ? minuto >= desde && minuto < hasta : minuto >= desde || minuto < hasta;
};

/** Minutos que cubre un turno, contando el que cruza la medianoche. */
const duracion = (t: Turno) => (minutosDe(t.hasta) - minutosDe(t.desde) + 1440) % 1440 || 1440;

/**
 * Valida y normaliza los turnos que configura el dueño. Devuelve el mensaje de
 * error como `string` para que el servicio lo convierta en un 400.
 */
export function normalizarTurnos(entrada: unknown): Turno[] | string {
  if (!Array.isArray(entrada)) return 'Los turnos deben ser una lista.';
  if (entrada.length > 8) return 'Puedes tener hasta 8 turnos.';
  const turnos: Turno[] = [];
  for (const [i, t] of entrada.entries()) {
    const nombre = String((t as any)?.nombre ?? '').trim();
    const desde = String((t as any)?.desde ?? '');
    const hasta = String((t as any)?.hasta ?? '');
    if (!nombre || nombre.length > 40) return `Ponle un nombre al turno ${i + 1} (hasta 40 letras).`;
    if (!HHMM.test(desde) || !HHMM.test(hasta)) return `Revisa las horas de "${nombre}" (formato 05:30).`;
    if (desde === hasta) return `"${nombre}" empieza y termina a la misma hora.`;
    turnos.push({ id: `t${i + 1}`, nombre, desde, hasta });
  }
  // Cada pedido debe caer en un solo turno: se prueba minuto a minuto.
  for (let m = 0; m < 1440; m++) {
    const cubren = turnos.filter((t) => enTurno(m, t));
    if (cubren.length > 1) {
      return `"${cubren[0].nombre}" y "${cubren[1].nombre}" se cruzan. Ajusta las horas para que no se pisen.`;
    }
  }
  return turnos;
}

/** Turnos guardados en la empresa, o null si no hay (o están mal). */
export const turnosGuardados = (valor: unknown): Turno[] | null => {
  if (valor == null) return null;
  const t = normalizarTurnos(valor);
  return typeof t === 'string' || !t.length ? null : t;
};

const partesPeru = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Lima',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  weekday: 'short',
});
const DIAS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Hora (0–23), minuto y día de la semana (0 = domingo) en Perú. */
export const horaYDiaEnPeru = (fecha: Date) => {
  const partes = partesPeru.formatToParts(fecha);
  const hora = Number(partes.find((p) => p.type === 'hour')?.value) % 24;
  const minuto = Number(partes.find((p) => p.type === 'minute')?.value) || 0;
  const dia = DIAS.indexOf(partes.find((p) => p.type === 'weekday')?.value ?? '');
  return { hora, minuto, dia };
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function resumirVentasPorHorario(
  filas: FilaVentaHorario[],
  desdePedido: number | null = null,
  turnosPropios: Turno[] | null = null,
) {
  const turnos = turnosPropios?.length ? turnosPropios : FRANJAS;
  const turnoDe = (minuto: number) => turnos.find((t) => enTurno(minuto, t))?.id ?? FUERA_DE_TURNO;
  const idsTurno = [...turnos.map((t) => t.id), ...(turnosPropios?.length ? [FUERA_DE_TURNO] : [])];
  const porTurno = new Map(idsTurno.map((id) => [id, { pedidos: 0, monto: 0, dias: new Set<string>() }]));
  const porHora = Array.from({ length: 24 }, (_, hora) => ({ hora, pedidos: 0, monto: 0 }));
  const mapaCalor = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const vendedores = new Map<
    string,
    {
      vendedorId: number | null;
      nombre: string;
      pedidos: number;
      monto: number;
      porHora: number[];
      porFranja: Record<string, number>;
      porDia: Map<string, number>;
    }
  >();
  const canales = new Map<string, { pedidos: number; monto: number; porHora: number[] }>();

  for (const f of filas) {
    const { hora, minuto, dia } = horaYDiaEnPeru(new Date(f.creadoEn));
    const monto = Number(f.monto) || 0;
    const fecha = fechaEnPeru(new Date(f.creadoEn));
    const turno = turnoDe(hora * 60 + minuto);
    const t = porTurno.get(turno)!;
    t.pedidos += 1;
    t.monto += monto;
    t.dias.add(fecha);
    porHora[hora].pedidos += 1;
    porHora[hora].monto += monto;
    if (dia >= 0) mapaCalor[dia][hora] += 1;

    const claveV = f.vendedorId == null ? 'sin' : String(f.vendedorId);
    const v =
      vendedores.get(claveV) ??
      {
        vendedorId: f.vendedorId,
        nombre: f.vendedorNombre?.trim() || 'Sin vendedor',
        pedidos: 0,
        monto: 0,
        porHora: Array<number>(24).fill(0),
        porFranja: Object.fromEntries(idsTurno.map((id) => [id, 0])),
        porDia: new Map<string, number>(),
      };
    v.pedidos += 1;
    v.monto += monto;
    v.porHora[hora] += 1;
    v.porFranja[turno] += 1;
    v.porDia.set(fecha, (v.porDia.get(fecha) ?? 0) + 1);
    vendedores.set(claveV, v);

    const claveC = normalizarCanalVenta(f.canalVenta) ?? 'SIN_CANAL';
    const c = canales.get(claveC) ?? { pedidos: 0, monto: 0, porHora: Array<number>(24).fill(0) };
    c.pedidos += 1;
    c.monto += monto;
    c.porHora[hora] += 1;
    canales.set(claveC, c);
  }

  const horaPico = (serie: number[]) => {
    const max = Math.max(...serie);
    return max > 0 ? serie.indexOf(max) : null;
  };

  return {
    totalPedidos: filas.length,
    totalMonto: r2(filas.reduce((s, f) => s + (Number(f.monto) || 0), 0)),
    horaPico: horaPico(porHora.map((h) => h.pedidos)),
    /** true = los turnos los configuró el dueño (sus lives); false = mañana/tarde/noche. */
    turnosPropios: !!turnosPropios?.length,
    /**
     * Cada turno con sus pedidos, los días en que hubo pedidos en ese turno y
     * el promedio por esos días (lo que rinde un turno cuando se trabaja).
     * Con turnos propios, al final va "Fuera de turno" si entró algo.
     */
    franjas: idsTurno
      .map((id) => {
        const def = turnos.find((x) => x.id === id);
        const t = porTurno.get(id)!;
        return {
          id,
          nombre: def?.nombre ?? 'Fuera de turno',
          desde: def?.desde ?? null,
          hasta: def?.hasta ?? null,
          minutos: def ? duracion(def) : null,
          pedidos: t.pedidos,
          monto: r2(t.monto),
          dias: t.dias.size,
          promedioPorDia: t.dias.size ? r2(t.pedidos / t.dias.size) : 0,
          porcentaje: filas.length ? r2((t.pedidos / filas.length) * 100) : 0,
        };
      })
      .filter((f) => f.id !== FUERA_DE_TURNO || f.pedidos > 0),
    desdePedido: desdePedido && desdePedido > 1 ? desdePedido : null,
    porHora: porHora.map((h) => ({ ...h, monto: r2(h.monto) })),
    /** [día 0=domingo][hora] = pedidos. */
    mapaCalor,
    porVendedor: [...vendedores.values()]
      .map((v) => {
        const dias = [...v.porDia.values()];
        const desde = desdePedido && desdePedido > 1 ? desdePedido : null;
        return {
          vendedorId: v.vendedorId,
          nombre: v.nombre,
          pedidos: v.pedidos,
          monto: r2(v.monto),
          porHora: v.porHora,
          porFranja: v.porFranja,
          horaPico: horaPico(v.porHora),
          diasConVentas: dias.length,
          promedioPorDia: dias.length ? r2(v.pedidos / dias.length) : 0,
          mejorDia: dias.length ? Math.max(...dias) : 0,
          // Con "comisión desde el pedido N": días que llegó y pedidos que pagan.
          diasConComision: desde ? dias.filter((n) => n >= desde).length : null,
          pedidosConComision: desde
            ? dias.reduce((s, n) => s + Math.max(0, n - desde + 1), 0)
            : null,
        };
      })
      .sort((a, b) => b.pedidos - a.pedidos),
    porCanal: [...canales.entries()]
      .map(([canal, c]) => ({
        canal,
        nombre: canal === 'SIN_CANAL' ? 'Sin canal' : ETIQUETA_CANAL[canal as CanalVenta],
        pedidos: c.pedidos,
        monto: r2(c.monto),
        porHora: c.porHora,
      }))
      .sort((a, b) =>
        a.canal === 'SIN_CANAL' ? 1 : b.canal === 'SIN_CANAL' ? -1 : b.pedidos - a.pedidos,
      ),
  };
}
