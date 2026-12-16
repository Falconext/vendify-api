// `archiver` es ESM y Jest no lo transforma; el servicio lo importa para los ZIP.
jest.mock('archiver', () => () => ({ append: () => undefined, finalize: () => undefined, pipe: () => undefined }));

import { ComprobanteService } from './comprobante.service';
import { FORMAL_VIVO, formalSigueVivo } from './convertidos';

/**
 * Un formal RECHAZADO por SUNAT libera su nota (IRBA 12-12: NV01-69 → B0A1-20
 * rechazada; la nota quedaba "ya convertida" y terminaron emitiendo una boleta
 * suelta que descontó el stock otra vez).
 */

type Fila = Record<string, any>;

/** Lo justo de un `where` de Prisma para estas consultas. */
const cumple = (fila: Fila, where: Fila = {}): boolean =>
  Object.entries(where).every(([k, v]) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      if ('notIn' in v) return !v.notIn.includes(fila[k]);
      if ('not' in v) return fila[k] !== v.not;
      if ('in' in v) return v.in.includes(fila[k]);
    }
    return fila[k] === v;
  });

const LINEA_A = { productoId: 1, comboId: null, descripcion: 'Polo', cantidad: 2 };
const LINEA_B = { productoId: 2, comboId: null, descripcion: 'Short', cantidad: 1 };

function armar(o: { formales?: Fila[]; extras?: Fila[]; notaDetalles?: Fila[] } = {}) {
  const formales = o.formales ?? [];
  const extras = o.extras ?? [];
  const nota = { id: 69, serie: 'NV01', correlativo: 69, detalles: o.notaDetalles ?? [LINEA_A] };
  const porId = (id: number) => (id === nota.id ? nota : formales.find((f) => f.id === id));
  const conFormal = (x: Fila) => ({ ...x, formal: porId(x.formalId) });
  const prisma: any = {
    comprobante: {
      findFirst: jest.fn(async ({ where }) => {
        const filas = formales.filter((f) => cumple(f, where));
        return filas.length ? filas[filas.length - 1] : null;
      }),
      findMany: jest.fn(async ({ where }) => formales.filter((f) => cumple(f, where))),
      findUnique: jest.fn(async ({ where }) => {
        const c = porId(where.id);
        if (!c) return null;
        return { ...c, origenesExtra: extras.filter((x) => x.formalId === c.id) };
      }),
    },
    comprobanteOrigenExtra: {
      findUnique: jest.fn(async ({ where }) => {
        const x = extras.find((e) => e.origenId === where.origenId);
        return x ? conFormal(x) : null;
      }),
    },
    detalleComprobante: { findMany: jest.fn(async () => nota.detalles) },
    leadPedidoBorrador: { findFirst: jest.fn(async () => null) },
  };
  const s: any = Object.create(ComprobanteService.prototype);
  s.prisma = prisma;
  return s;
}

const formal = (id: number, correlativo: number, estado: string, extra: Fila = {}) => ({
  id,
  tipoDoc: '03',
  serie: 'B0A1',
  correlativo,
  comprobanteOrigenId: 69,
  empresaId: 23,
  estadoEnvioSunat: estado,
  mtoImpVenta: 100,
  detalles: [LINEA_A],
  ...extra,
});

describe('convertidos: qué estados liberan la nota', () => {
  it('anulado y rechazado la liberan; el envío fallido y los demás no', () => {
    expect(formalSigueVivo('ANULADO')).toBe(false);
    expect(formalSigueVivo('RECHAZADO')).toBe(false);
    for (const e of ['EMITIDO', 'PENDIENTE', 'FALLIDO_ENVIO', 'PENDIENTE_CONCILIACION', 'ENVIADO']) {
      expect(formalSigueVivo(e)).toBe(true);
    }
    expect(FORMAL_VIVO).toEqual({ estadoEnvioSunat: { notIn: ['ANULADO', 'RECHAZADO'] } });
  });
});

describe('formalQueContieneNota', () => {
  it('con solo una boleta RECHAZADA la nota se puede volver a convertir', async () => {
    const s = armar({ formales: [formal(20, 20, 'RECHAZADO')] });
    expect(await s.formalQueContieneNota(69)).toBeNull();
  });

  it('con la boleta anulada, igual que antes', async () => {
    const s = armar({ formales: [formal(20, 20, 'ANULADO')] });
    expect(await s.formalQueContieneNota(69)).toBeNull();
  });

  it('el envío fallido sigue siendo su conversión: bloquea', async () => {
    const s = armar({ formales: [formal(20, 20, 'FALLIDO_ENVIO')] });
    expect(await s.formalQueContieneNota(69)).toMatchObject({ serie: 'B0A1', correlativo: 20 });
  });

  it('rechazada y luego emitida en otra: la nota está en la nueva', async () => {
    const s = armar({ formales: [formal(20, 20, 'RECHAZADO'), formal(21, 21, 'EMITIDO')] });
    expect(await s.formalQueContieneNota(69)).toMatchObject({ correlativo: 21 });
  });

  it('facturada junto con otras en un formal rechazado: libre; en uno con envío fallido: no', async () => {
    const rech = armar({
      formales: [formal(30, 30, 'RECHAZADO', { comprobanteOrigenId: 70 })],
      extras: [{ origenId: 69, formalId: 30 }],
    });
    expect(await rech.formalQueContieneNota(69)).toBeNull();
    const fallido = armar({
      formales: [formal(30, 30, 'FALLIDO_ENVIO', { comprobanteOrigenId: 70 })],
      extras: [{ origenId: 69, formalId: 30 }],
    });
    expect(await fallido.formalQueContieneNota(69)).toMatchObject({ correlativo: 30 });
  });
});

describe('saldoPorConvertir', () => {
  it('lo que llevaba la boleta rechazada vuelve a faltar', async () => {
    const s = armar({
      notaDetalles: [LINEA_A, LINEA_B],
      formales: [
        formal(20, 20, 'EMITIDO', { detalles: [LINEA_A] }),
        formal(21, 21, 'RECHAZADO', { detalles: [LINEA_B] }),
      ],
    });
    const saldo = await s.saldoPorConvertir(69);
    expect(saldo.pendientes).toEqual([expect.objectContaining({ productoId: 2, cantidad: 1 })]);
    expect(saldo.formales).toEqual(['B0A1-00000020']);
  });

  it('solo con la rechazada no hay saldo parcial: es una conversión entera', async () => {
    const s = armar({ formales: [formal(20, 20, 'RECHAZADO')] });
    expect(await s.saldoPorConvertir(69)).toBeNull();
  });
});

describe('hayOtraConversion', () => {
  it('la boleta rechazada no hace descartar la nueva', async () => {
    const s = armar({ formales: [formal(20, 20, 'RECHAZADO'), formal(21, 21, 'PENDIENTE')] });
    expect(await s.hayOtraConversion(69, 21)).toBe(false);
  });

  it('una con envío fallido sí es otra conversión', async () => {
    const s = armar({ formales: [formal(20, 20, 'FALLIDO_ENVIO'), formal(21, 21, 'PENDIENTE')] });
    expect(await s.hayOtraConversion(69, 21)).toBe(true);
  });
});

describe('prepararReemision de un formal rechazado', () => {
  it('no se reemite si la nota ya salió en otra boleta vigente', async () => {
    const s = armar({ formales: [formal(20, 20, 'RECHAZADO'), formal(21, 21, 'EMITIDO')] });
    await expect(s.prepararReemision(20, 23)).rejects.toThrow(
      'La nota NV01-69 ya se volvió a emitir en B0A1-21; esta boleta rechazada no se reemite.',
    );
  });

  it('tampoco si la nota se facturó junto con otras en un formal vigente', async () => {
    const s = armar({
      formales: [formal(20, 20, 'RECHAZADO'), formal(40, 40, 'EMITIDO', { comprobanteOrigenId: 70 })],
      extras: [{ origenId: 69, formalId: 40 }],
    });
    await expect(s.prepararReemision(20, 23)).rejects.toThrow(/NV01-69 ya se volvió a emitir en B0A1-40/);
  });

  it('factura que facturó varias notas: choca con cualquier formal vigente de una de ellas', async () => {
    const s = armar({
      formales: [
        formal(30, 30, 'RECHAZADO', { tipoDoc: '01', serie: 'F001', comprobanteOrigenId: 70 }),
        formal(31, 31, 'EMITIDO'),
      ],
      extras: [{ origenId: 69, formalId: 30 }],
    });
    await expect(s.prepararReemision(30, 23)).rejects.toThrow(
      'La nota NV01-69 ya se volvió a emitir en B0A1-31; esta factura rechazada no se reemite.',
    );
  });

  it('sin otro formal vigente se puede reemitir (anulado no cuenta)', async () => {
    const s = armar({ formales: [formal(20, 20, 'RECHAZADO'), formal(19, 19, 'ANULADO')] });
    await expect(s.prepararReemision(20, 23)).resolves.toMatchObject({ id: 20 });
  });

  it('nota convertida en parte: si lo suyo sigue pendiente, se reemite', async () => {
    const s = armar({
      notaDetalles: [LINEA_A, LINEA_B],
      formales: [
        formal(20, 20, 'EMITIDO', { detalles: [LINEA_A] }),
        formal(21, 21, 'RECHAZADO', { detalles: [LINEA_B] }),
      ],
    });
    await expect(s.prepararReemision(21, 23)).resolves.toMatchObject({ id: 21 });
  });

  it('el envío fallido se reemite como siempre', async () => {
    const s = armar({ formales: [formal(20, 20, 'FALLIDO_ENVIO')] });
    await expect(s.prepararReemision(20, 23)).resolves.toMatchObject({ id: 20 });
  });
});

describe('stock al volver a convertir', () => {
  it('la boleta rechazada que descontó (nota de pedido sin descuento) presta sus salidas', async () => {
    const s = armar({
      formales: [formal(20, 20, 'RECHAZADO'), formal(19, 19, 'RECHAZADO'), formal(18, 18, 'ANULADO')],
    });
    s.stockFueraDeNota = jest.fn(async (id: number) => (id === 20 ? 3 : 0));
    expect(await s.rechazadosConStockDeNota(69, 23)).toEqual([20]);
  });

  it('de una nota de venta la rechazada no descontó nada: no hay nada que mover', async () => {
    const s = armar({ formales: [formal(20, 20, 'RECHAZADO')] });
    s.stockFueraDeNota = jest.fn(async () => 0);
    expect(await s.rechazadosConStockDeNota(69, 23)).toEqual([]);
  });
});
