/**
 * Lo que vale, en los reportes, una nota convertida solo en parte.
 *
 * Desde que una nota de venta se puede facturar en partes (ver
 * saldo-por-convertir.ts), los reportes seguían sacándola entera apenas tenía
 * un formal: contaban la factura y lo que no se facturó desaparecía de las
 * ventas. (IRBA, 25-11: "una nota de 5,000 y solo le facturé 3,000; la
 * diferencia no aparece y mis ventas totales bajan".)
 *
 * Regla: la nota sigue contando, pero solo por lo que todavía no salió en un
 * formal vigente. Facturada completa, su saldo es cero y no cuenta (como
 * antes). Si su formal se anuló, vuelve a contar entera, porque ya nada la
 * contiene.
 *
 * Las notas facturadas junto con otras (`consolidadoEn`) siempre van completas
 * al formal: no tienen saldo y no entran aquí.
 *
 * Los reportes siguen excluyendo la nota en su consulta principal y le suman
 * estas filas: cada una tiene la forma de un comprobante (los mismos campos),
 * con los montos y las líneas recortados al saldo.
 */
import { lineasPorConvertir, totalDeLineas } from './saldo-por-convertir';

const TIPOS_NOTA = ['NP', 'TICKET', 'NV', 'RH', 'CP'];

/** Montos de cabecera que se recortan en la misma proporción que las líneas. */
const MONTOS_CABECERA = [
  'mtoImpVenta',
  'mtoIGV',
  'mtoOperGravadas',
  'mtoOperInafectas',
  'mtoOperExoneradas',
  'mtoOperExportacion',
  'valorVenta',
  'subTotal',
  'totalImpuestos',
  'mtoDescuentoGlobal',
];

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * El saldo de una nota frente a sus formales vigentes. Null si no queda nada.
 *
 * Qué falta sale de las líneas (qué productos y cuántos), y cuánto vale, de la
 * cabecera de la nota en proporción a esas líneas: así un descuento global se
 * reparte igual entre lo facturado y lo que no.
 *
 * Tope por dinero: el saldo nunca pasa de lo que la nota vale menos lo que ya
 * suman sus formales. Un formal puede cambiar la cantidad de una línea y
 * cobrar lo mismo (NV01-216: 265 en la nota, 1 en la boleta, ambas S/ 148);
 * por líneas quedaban 264 unidades que nadie dejó de facturar.
 */
export function saldoDeNota<T extends Record<string, any>>(
  nota: T & { detalles: any[] },
  formales: { mtoImpVenta?: unknown; detalles: any[] }[],
): (T & { detalles: any[]; enParte: true }) | null {
  const todas = nota.detalles ?? [];
  if (formales.length === 0) return { ...nota, enParte: true };
  let pendientes = lineasPorConvertir(
    todas,
    formales.flatMap((f) => f.detalles ?? []),
  );
  if (pendientes.length === 0) return null;
  const valeTodo = totalDeLineas(todas);
  let factor = valeTodo > 0 ? Math.min(1, totalDeLineas(pendientes) / valeTodo) : 0;
  const total = Number(nota.mtoImpVenta ?? 0);
  const falta = total - formales.reduce((a, f) => a + Number(f.mtoImpVenta ?? 0), 0);
  if (factor <= 0 || falta <= 0.01 || total <= 0) return null;
  if (total * factor > falta) {
    // Las líneas se achican igual que el monto, para que la utilidad y las
    // unidades del reporte no cuenten más de lo que el saldo vale.
    const ajuste = falta / (total * factor);
    factor = falta / total;
    pendientes = pendientes.map((l: any) => {
      const a: any = { ...l, cantidad: Number(l.cantidad ?? 0) * ajuste };
      for (const campo of ['mtoValorVenta', 'mtoBaseIgv', 'igv', 'totalImpuestos', 'mtoDescuento']) {
        if (a[campo] != null) a[campo] = r2(Number(a[campo]) * ajuste);
      }
      return a;
    });
  }
  const recortada: any = { ...nota, detalles: pendientes, enParte: true };
  for (const campo of MONTOS_CABECERA) {
    if (recortada[campo] != null) recortada[campo] = r2(Number(recortada[campo]) * factor);
  }
  return recortada;
}

/**
 * El where de un reporte con su filtro de convertidas (`AND`) cambiado por
 * "nota que tiene un formal directo". El resto (empresa, sede, fechas, estado,
 * tipoDoc, medio de pago…) se conserva tal cual.
 */
export function whereDeNotasEnParte(where: Record<string, any>): Record<string, any> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { AND, ...resto } = where;
  return {
    ...resto,
    AND: [
      { tipoDoc: { in: TIPOS_NOTA } },
      { comprobantesDerivados: { some: {} } },
      { consolidadoEn: { is: null } },
    ],
  };
}

/**
 * Las notas del rango que se facturaron solo en parte, recortadas a su saldo.
 * `where` es el mismo del reporte, con su filtro de convertidas. `incluir`
 * agrega las relaciones que el reporte lee (cliente, despacho…).
 */
export async function notasEnParte(
  prisma: any,
  where: Record<string, any>,
  incluir: Record<string, any> = {},
): Promise<any[]> {
  return notasEnParteDe(prisma, whereDeNotasEnParte(where), incluir);
}

/**
 * Igual que `notasEnParte`, pero con un `where` que se respeta entero: sirve
 * cuando el filtro del reporte vive en su propio `AND` (vendedor, búsqueda…),
 * que `whereDeNotasEnParte` descartaría. Las condiciones de "nota con un
 * formal directo" se agregan aparte.
 */
export async function notasEnParteDe(
  prisma: any,
  whereNotas: Record<string, any>,
  incluir: Record<string, any> = {},
): Promise<any[]> {
  const notas = await prisma.comprobante.findMany({
    where: {
      AND: [
        whereNotas,
        { tipoDoc: { in: TIPOS_NOTA } },
        { comprobantesDerivados: { some: {} } },
        { consolidadoEn: { is: null } },
      ],
    },
    include: {
      ...incluir,
      detalles: {
        orderBy: { id: 'asc' },
        include: {
          producto: {
            select: {
              codigo: true,
              descripcion: true,
              costoPromedio: true,
              costoFijo: true,
              tipoAfectacionIGV: true,
              categoriaId: true,
              categoria: { select: { id: true, nombre: true } },
            },
          },
        },
      },
    },
  });
  if (notas.length === 0) return [];
  const ids = notas.map((n: any) => n.id);
  const formales = await prisma.comprobante.findMany({
    where: { comprobanteOrigenId: { in: ids }, estadoEnvioSunat: { not: 'ANULADO' } },
    select: {
      comprobanteOrigenId: true,
      mtoImpVenta: true,
      detalles: { select: { productoId: true, comboId: true, descripcion: true, cantidad: true } },
    },
  });
  const formalesPorNota = new Map<number, any[]>();
  for (const f of formales) {
    const lista = formalesPorNota.get(f.comprobanteOrigenId) ?? [];
    lista.push(f);
    formalesPorNota.set(f.comprobanteOrigenId, lista);
  }
  return notas
    .map((n: any) => saldoDeNota(n, formalesPorNota.get(n.id) ?? []))
    .filter(Boolean);
}
