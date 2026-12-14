/**
 * Gastos de envío en Finanzas (PUNTO FERRETERO, 10-12): *"un reporte de
 * cuánto le pagué al motorizado, cuánto me gasté en fletes durante el mes…
 * para ver en dónde fueron los gastos que tuve más"*.
 *
 * Sale de `EnvioDespacho.costoCourier` ("Pago al courier" / "Pago del flete"),
 * lo que el negocio PAGA por cada envío. Se parte en dos:
 *  - Motorizados (reparto propio): transportista PROPIOS, por repartidor.
 *  - Fletes: Shalom, Olva y las demás agencias, por courier.
 *
 * No crea gastos operativos. Con la característica del plan, el P&L los resta
 * de la utilidad como una línea propia, "Envíos (flete y motorizados)" (pedido
 * del cliente, 10-12: "para ver la ganancia real"). Si además hay gastos
 * "Envíos" anotados a mano, la pantalla avisa que pueden ser los mismos.
 *
 * El día que cuenta es el mismo del Reporte de envíos: la fecha de entrega
 * programada o, si no tiene, el día en que se creó el despacho. A diferencia
 * del reporte, los DEVUELTOS sí entran: el viaje se pagó igual.
 */
import { nombreDeOtraAgencia } from '../envio-despacho/agencia-transporte';
import { conPersona } from '../repartidor/persona-repartidor';

const r2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export type FilaGastoEnvio = {
  transportista: string | null;
  agenciaTransporte?: string | null;
  costoCourier: number | null;
  repartidor?: { nombre?: string | null } | null;
  repartidorPersona?: string | null;
};

export type GrupoGastoEnvio = { nombre: string; envios: number; monto: number };

export type ResumenGastosEnvio = {
  periodo: { fechaInicio: string; fechaFin: string };
  motorizados: {
    monto: number;
    envios: number;
    porRepartidor: GrupoGastoEnvio[];
  };
  fletes: { monto: number; envios: number; porCourier: GrupoGastoEnvio[] };
  total: number;
  /** Envíos del período sin pago anotado: el total puede quedarse corto. */
  enviosSinPago: number;
};

export const esReparto = (transportista?: string | null) =>
  String(transportista ?? '').toUpperCase() === 'PROPIOS';

/** Shalom / Olva / la agencia por su nombre. */
export function nombreDeCourier(
  transportista?: string | null,
  agencia?: string | null,
): string {
  const otra = nombreDeOtraAgencia(transportista, agencia);
  if (otra) return otra;
  const t = String(transportista ?? '').toUpperCase();
  if (t.includes('SHALOM')) return 'Shalom';
  if (t.includes('OLVA')) return 'Olva';
  if (!t || t === 'NO_APLICA') return 'Otros envíos';
  return t.replace(/_/g, ' ');
}

function sumar(
  mapa: Map<string, GrupoGastoEnvio>,
  nombre: string,
  monto: number,
) {
  const g = mapa.get(nombre) ?? { nombre, envios: 0, monto: 0 };
  g.envios += 1;
  g.monto = r2(g.monto + monto);
  mapa.set(nombre, g);
}

const ordenar = (m: Map<string, GrupoGastoEnvio>) =>
  [...m.values()].sort(
    (a, b) => b.monto - a.monto || a.nombre.localeCompare(b.nombre),
  );

/** Agrupa los despachos del período. Los que no tienen pago anotado solo se cuentan. */
export function resumirGastosEnvio(
  filas: FilaGastoEnvio[],
  periodo: { fechaInicio: string; fechaFin: string },
): ResumenGastosEnvio {
  const porRepartidor = new Map<string, GrupoGastoEnvio>();
  const porCourier = new Map<string, GrupoGastoEnvio>();
  let enviosSinPago = 0;
  for (const f of filas) {
    const monto = Number(f.costoCourier);
    if (!(monto > 0)) {
      enviosSinPago += 1;
      continue;
    }
    if (esReparto(f.transportista)) {
      sumar(
        porRepartidor,
        conPersona(f.repartidor?.nombre, f.repartidorPersona) ||
          'Sin motorizado',
        monto,
      );
    } else {
      sumar(
        porCourier,
        nombreDeCourier(f.transportista, f.agenciaTransporte),
        monto,
      );
    }
  }
  const motorizados = ordenar(porRepartidor);
  const fletes = ordenar(porCourier);
  const total = (l: GrupoGastoEnvio[]) =>
    r2(l.reduce((s, g) => s + g.monto, 0));
  const envios = (l: GrupoGastoEnvio[]) => l.reduce((s, g) => s + g.envios, 0);
  return {
    periodo,
    motorizados: {
      monto: total(motorizados),
      envios: envios(motorizados),
      porRepartidor: motorizados,
    },
    fletes: {
      monto: total(fletes),
      envios: envios(fletes),
      porCourier: fletes,
    },
    total: r2(total(motorizados) + total(fletes)),
    enviosSinPago,
  };
}

/** Categoría del P&L para lo pagado por envíos. No es del enum: como COMPRAS. */
export const CATEGORIA_ENVIOS_DESPACHO = 'ENVIOS_DESPACHO';

export type FilaEnvioConDia = FilaGastoEnvio & {
  fechaEstimada?: Date | null;
  creadoEn?: Date | null;
};

/** El día (YYYY-MM-DD) en que cuenta el envío: el programado o el de creación en Lima. */
export function diaDelEnvio(f: { fechaEstimada?: Date | null; creadoEn?: Date | null }): string | null {
  if (f.fechaEstimada) return new Date(f.fechaEstimada).toISOString().slice(0, 10);
  if (f.creadoEn) return new Date(f.creadoEn).toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
  return null;
}

/**
 * Los despachos de la empresa cuyo día (programado o de creación) cae en el
 * período. Ventas anuladas no cuentan. Con sede: solo las ventas de esa sede
 * (las órdenes de entrega sin venta no tienen sede y quedan fuera). El retiro
 * en tienda (NO_APLICA) solo entra si tiene un pago anotado.
 */
export async function enviosDelPeriodo(
  prisma: any,
  empresaId: number,
  periodo: { fechaInicio: string; fechaFin: string },
  sedeId?: number | null,
): Promise<FilaEnvioConDia[]> {
  const { fechaInicio, fechaFin } = periodo;
  // `fechaEstimada` es "solo día" (mediodía UTC; las viejas a medianoche UTC):
  // se compara por día UTC. `creadoEn` es un instante: día de Lima.
  const rangoDia = {
    gte: new Date(`${fechaInicio}T00:00:00.000Z`),
    lte: new Date(`${fechaFin}T23:59:59.999Z`),
  };
  const rangoLima = {
    gte: new Date(`${fechaInicio}T00:00:00-05:00`),
    lte: new Date(`${fechaFin}T23:59:59.999-05:00`),
  };
  const deVenta = {
    comprobante: {
      empresaId,
      estadoEnvioSunat: { not: 'ANULADO' },
      NOT: { estadoPago: 'ANULADO' },
      ...(sedeId ? { sedeId } : {}),
    },
  };
  const deLaEmpresa = sedeId
    ? deVenta
    : { OR: [deVenta, { comprobanteId: null, empresaId }] };
  const filas = await prisma.envioDespacho.findMany({
    where: {
      AND: [
        deLaEmpresa,
        { transportista: { not: null } },
        {
          OR: [
            { fechaEstimada: rangoDia },
            { fechaEstimada: null, creadoEn: rangoLima },
          ],
        },
      ],
    },
    select: {
      transportista: true,
      agenciaTransporte: true,
      costoCourier: true,
      repartidorPersona: true,
      fechaEstimada: true,
      creadoEn: true,
      repartidor: { select: { nombre: true } },
    },
  });
  return filas.filter(
    (f: FilaGastoEnvio) => f.transportista !== 'NO_APLICA' || Number(f.costoCourier) > 0,
  );
}

export async function gastosEnvioDelPeriodo(
  prisma: any,
  empresaId: number,
  periodo: { fechaInicio: string; fechaFin: string },
  sedeId?: number | null,
): Promise<ResumenGastosEnvio> {
  return resumirGastosEnvio(await enviosDelPeriodo(prisma, empresaId, periodo, sedeId), periodo);
}

/**
 * Los envíos con pago anotado, como gastos del P&L: uno por envío, el día en
 * que cuenta (a mediodía de Lima, para que caiga en ese día), en soles.
 */
export function enviosComoGastosPnl(filas: FilaEnvioConDia[]) {
  const gastos: Array<{
    categoria: string;
    etiqueta: string | null;
    monto: { toNumber: () => number };
    moneda: string;
    tipoCambio: null;
    fecha: Date;
    recurrenteDiario: boolean;
    fechaInicio: null;
    fechaFin: null;
  }> = [];
  for (const f of filas) {
    const monto = Number(f.costoCourier);
    const dia = diaDelEnvio(f);
    if (!(monto > 0) || !dia) continue;
    gastos.push({
      categoria: CATEGORIA_ENVIOS_DESPACHO,
      etiqueta: null,
      monto: { toNumber: () => monto },
      moneda: 'PEN',
      tipoCambio: null,
      fecha: new Date(`${dia}T12:00:00-05:00`),
      recurrenteDiario: false,
      fechaInicio: null,
      fechaFin: null,
    });
  }
  return gastos;
}
