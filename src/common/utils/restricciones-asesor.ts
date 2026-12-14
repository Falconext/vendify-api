import { BadRequestException } from '@nestjs/common';

/**
 * ¿Es un N° de operación de verdad? Sin número, el sistema guarda el propio
 * documento como referencia ("NV01-169", "NV-NV01-169", "OT-OT01-5",
 * "NV-ENVIO-123"): eso no es un número de operación.
 */
export function esOperacionReal(valor: unknown): boolean {
  const ref = String(valor ?? '').trim().toUpperCase();
  if (!ref) return false;
  if (/^([A-Z0-9]{2,3}-)?[A-Z][A-Z0-9]{3}-\d+$/.test(ref)) return false;
  if (/^[A-Z0-9]{2,3}-ENVIO-\d+$/.test(ref)) return false;
  return ref.replace(/[^A-Z0-9]/g, '').replace(/^0+(?=.)/, '').length >= 4;
}

/**
 * Restricciones de asesor: marcas del usuario en
 * Usuarios, apagadas por defecto. La web y la app ya no dejan hacerlo; aquí se
 * impide aunque llegue igual. Solo valen para USUARIO_EMPRESA.
 */
interface UsuarioAsesor {
  rol?: string;
  exigirNroOperacion?: boolean;
  sinFechaRetroactiva?: boolean;
}

const esAsesor = (user?: UsuarioAsesor | null) =>
  String(user?.rol ?? '').toUpperCase() === 'USUARIO_EMPRESA';

/** Medios que dejan número de operación: todo menos efectivo y crédito. */
export function medioConOperacion(medio: unknown): boolean {
  const m = String(medio ?? '').trim().toUpperCase();
  return m !== '' && !['EFECTIVO', 'CREDITO', 'CRÉDITO', 'MIXTO'].includes(m);
}

interface LineaCobro {
  medio: unknown;
  monto: unknown;
  referencia?: unknown;
}

/**
 * Lo que se cobra ahora en una emisión. Con pago mixto, cada línea. Con un solo
 * medio, el servidor registra el monto que corresponde (no el que manda la
 * pantalla): a crédito y en la nota de pedido solo el adelanto, al contado el
 * total. La cotización no cobra nada.
 */
export function lineasDeCobro(dto: any): LineaCobro[] {
  if (String(dto?.tipoDoc ?? '').toUpperCase() === 'COT') return [];
  let pd = dto?.paymentDetails;
  if (typeof pd === 'string') {
    try {
      pd = JSON.parse(pd);
    } catch {
      pd = null;
    }
  }
  const mixto = Array.isArray(pd?.splitPayments) && pd.splitPayments.length
    ? pd.splitPayments
    : Array.isArray(dto?.splitPayments) && dto.splitPayments.length
      ? dto.splitPayments
      : null;
  if (mixto) {
    return mixto.map((l: any) => ({ medio: l?.method, monto: l?.amount, referencia: l?.referencia }));
  }
  const adelanto = Number(dto?.adelanto ?? 0);
  const aCredito = /cr[eé]d/i.test(String(dto?.formaPagoTipo ?? '')) || /cr[eé]d/i.test(String(dto?.medioPago ?? ''));
  const esPedido = ['NP', 'OT'].includes(String(dto?.tipoDoc ?? '').toUpperCase());
  const monto = aCredito || esPedido ? adelanto : 1;
  const linea = pd && typeof pd === 'object' ? pd : {};
  return [{ medio: linea.method ?? dto?.medioPago, monto, referencia: linea.referencia ?? dto?.referencia }];
}

/**
 * "Exigir N° de operación en adelantos": todo cobro por Yape, Plin,
 * transferencia o tarjeta lleva su número (lo cruza administración con el banco).
 */
export function exigirNroOperacionEnCobros(
  user: UsuarioAsesor | null | undefined,
  lineas: LineaCobro[],
) {
  if (!esAsesor(user) || !user?.exigirNroOperacion) return;
  const falta = lineas.some(
    (l) => Number(l.monto ?? 0) > 0 && medioConOperacion(l.medio) && !esOperacionReal(l.referencia),
  );
  if (falta) {
    throw new BadRequestException(
      'Escribe el N° de operación del pago (Yape, Plin, transferencia o tarjeta).',
    );
  }
}

/** Día (AAAA-MM-DD, hora de Lima) de una fecha de emisión. */
function diaDe(valor: unknown): string | null {
  const texto = String(valor ?? '').trim();
  if (!texto) return null;
  // Solo la fecha: tal cual. `new Date('2026-12-07')` es medianoche UTC, que
  // en Lima todavía es el día anterior.
  if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) return texto;
  const d = new Date(texto);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
}

/** "Sin fechas pasadas": emite con la fecha de hoy. */
export function exigirFechaDeHoy(
  user: UsuarioAsesor | null | undefined,
  fechaEmision: unknown,
  ahora = new Date(),
) {
  if (!esAsesor(user) || !user?.sinFechaRetroactiva) return;
  const dia = diaDe(fechaEmision);
  if (!dia) return;
  const hoy = ahora.toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
  if (dia < hoy) {
    throw new BadRequestException('Tu usuario emite solo con la fecha de hoy.');
  }
}

/** Las dos reglas de una emisión desde el panel o la app. */
export function exigirRestriccionesDeEmision(user: UsuarioAsesor | null | undefined, dto: any) {
  exigirFechaDeHoy(user, dto?.fechaEmision);
  exigirNroOperacionEnCobros(user, lineasDeCobro(dto));
}
