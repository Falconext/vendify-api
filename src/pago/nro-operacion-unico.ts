import { BadRequestException } from '@nestjs/common';

/**
 * N° de operación único por pago (opcional por empresa: `nroOperacionUnico`).
 *
 * PUNTO FERRETERO (27-11): "cada pago tiene un número único, ligado a la venta
 * y al cliente". El caso que se quiere cortar es el voucher reciclado: el
 * mismo Yape o la misma transferencia presentada para dos ventas distintas.
 *
 * Qué NO cuenta como repetido:
 * - Otro pago del MISMO comprobante: editar una nota parte un cobro en dos
 *   líneas con el mismo número, y es el mismo dinero.
 * - La cadena del documento (pedido → nota de venta → boleta): al convertir,
 *   la pantalla vuelve a mandar el pago del origen.
 * - Las notas que se cobran juntas con una sola transferencia.
 * - Comprobantes anulados: ese cobro ya no vale.
 * - La referencia automática que se guarda cuando no hay número ("NV01-169").
 */

/** Deja el número comparable: sin espacios, guiones ni ceros a la izquierda. */
export function normalizarOperacion(valor: unknown): string {
  return String(valor ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/^0+(?=.)/, '');
}

/**
 * ¿Es un N° de operación de verdad? Sin número, el sistema guarda el propio
 * documento como referencia ("NV01-169", "NV-NV01-169", "OT-OT01-5",
 * "NV-ENVIO-123"): eso no es un número de operación y no se compara.
 */
export function esOperacionReal(valor: unknown): boolean {
  const ref = String(valor ?? '').trim().toUpperCase();
  if (!ref) return false;
  if (/^([A-Z0-9]{2,3}-)?[A-Z][A-Z0-9]{3}-\d+$/.test(ref)) return false;
  if (/^[A-Z0-9]{2,3}-ENVIO-\d+$/.test(ref)) return false;
  return normalizarOperacion(ref).length >= 4;
}

/** Los números de operación que trae el detalle de pago de una emisión. */
export function operacionesDelDetalle(paymentDetails: any): string[] {
  let pd = paymentDetails;
  if (typeof pd === 'string') {
    try {
      pd = JSON.parse(pd);
    } catch {
      pd = null;
    }
  }
  if (!pd || typeof pd !== 'object') return [];
  const lineas = Array.isArray(pd.splitPayments)
    ? pd.splitPayments
    : Array.isArray(pd.pagos)
      ? pd.pagos
      : [pd];
  return lineas.map((l: any) => String(l?.referencia ?? '').trim()).filter(esOperacionReal);
}

interface PrismaParaOperaciones {
  empresa: { findUnique: (args: any) => Promise<any> };
  comprobante: { findMany: (args: any) => Promise<any[]> };
  pago: { findMany: (args: any) => Promise<any[]> };
}

/** El comprobante y toda su cadena hacia arriba y hacia abajo (pedido ↔ nota ↔ boleta). */
async function cadenaDe(prisma: PrismaParaOperaciones, ids: number[]): Promise<number[]> {
  const vistos = new Set<number>(ids);
  let frontera = [...vistos];
  for (let nivel = 0; nivel < 4 && frontera.length > 0; nivel++) {
    const filas = await prisma.comprobante.findMany({
      where: { OR: [{ id: { in: frontera } }, { comprobanteOrigenId: { in: frontera } }] },
      select: { id: true, comprobanteOrigenId: true },
    });
    frontera = [];
    for (const f of filas) {
      for (const id of [f.id, f.comprobanteOrigenId]) {
        if (id != null && !vistos.has(id)) {
          vistos.add(id);
          frontera.push(id);
        }
      }
    }
  }
  return [...vistos];
}

const fechaCorta = (f: Date) =>
  new Intl.DateTimeFormat('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: '2-digit', year: 'numeric' }).format(f);

export async function exigirOperacionLibre(
  prisma: PrismaParaOperaciones,
  params: {
    empresaId: number | null | undefined;
    referencias: Array<string | null | undefined>;
    /** Comprobantes del propio cobro: el que se paga, su origen, las notas cobradas juntas. */
    comprobanteIds?: Array<number | null | undefined>;
  },
): Promise<void> {
  const empresaId = Number(params.empresaId);
  const referencias = [...new Set(params.referencias.map((r) => String(r ?? '').trim()).filter(esOperacionReal))];
  if (!(empresaId > 0) || referencias.length === 0) return;

  const empresa = await prisma.empresa.findUnique({
    where: { id: empresaId },
    select: { nroOperacionUnico: true },
  });
  if (!empresa?.nroOperacionUnico) return;

  const propios = (params.comprobanteIds ?? []).map(Number).filter((n) => n > 0);
  const permitidos = propios.length > 0 ? await cadenaDe(prisma, propios) : [];

  for (const referencia of referencias) {
    const buscada = normalizarOperacion(referencia);
    // Se trae lo que contiene el tramo más largo y se compara ya normalizado:
    // "OP 00123-4" y "1234" con guiones o espacios son el mismo número.
    const tramo = referencia.split(/[^A-Za-z0-9]+/).sort((a, b) => b.length - a.length)[0];
    const candidatos = await prisma.pago.findMany({
      where: {
        referencia: { contains: tramo.replace(/^0+(?=.)/, ''), mode: 'insensitive' },
        comprobante: { empresaId, estadoEnvioSunat: { not: 'ANULADO' } },
        ...(permitidos.length > 0 ? { comprobanteId: { notIn: permitidos } } : {}),
      },
      select: {
        referencia: true,
        monto: true,
        fecha: true,
        comprobante: {
          select: { serie: true, correlativo: true, cliente: { select: { nombre: true } } },
        },
      },
      orderBy: { id: 'asc' },
      take: 50,
    });
    const repetido = candidatos.find(
      (p) => esOperacionReal(p.referencia) && normalizarOperacion(p.referencia) === buscada,
    );
    if (repetido) {
      const doc = `${repetido.comprobante?.serie}-${repetido.comprobante?.correlativo}`;
      const cliente = repetido.comprobante?.cliente?.nombre;
      throw new BadRequestException(
        `El N° de operación ${referencia} ya se registró en ${doc}` +
          `${cliente ? ` (${cliente})` : ''}: S/ ${Number(repetido.monto).toFixed(2)} el ${fechaCorta(new Date(repetido.fecha))}. ` +
          'Revisa el voucher: un mismo pago no puede usarse en dos ventas.',
      );
    }
  }
}
