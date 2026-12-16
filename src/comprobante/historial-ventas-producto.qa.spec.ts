/**
 * QA contra PostgreSQL real: historial de ventas de un producto.
 *
 *   DATABASE_URL_TEST="postgresql://postgres:developer@localhost:5432/qa_historial_ventas" \
 *     NINJA_ENV=parentDisabled npx jest --runInBand src/comprobante/historial-ventas-producto.qa
 *
 * La base debe ser DESECHABLE. Nunca la de Railway: es producción.
 *
 * Escenario (P = producto padre, V = su variante, Q = otro producto):
 *  B1  boleta C1 sede A  P 2 × 100                          → sale
 *  NV1 C1 A P 1 × 95  → B2 boleta P 1 × 95                  → sale B2, no NV1
 *  NV2 C2 A P 1 × 80  → B3 ANULADA                          → sale NV2
 *  NV3 + NV4 (C2, sede B) → F1 factura P 2 × 85.5           → sale F1, no las notas
 *  B4  ANULADA, F2 RECHAZADA, COT                           → no salen
 *  NV5 C2 B P 2 × 90 con descuento (lista 100)              → sale, lista 100
 *  B5  C3 B variante V 1 × 120                              → sale con su variante
 *  NV6 del vendedor C3 A P 3 × 99                           → sale
 *  NV9 del vendedor → B9 que emite el admin                 → sale B9 (y el vendedor la ve)
 *  NV7 C1 A P + Q → B6 solo con Q                           → sale NV7 (su P no se facturó)
 *  B7  C1 A P gratuita (hoy)                                → sale a S/ 0; no es "la última vez"
 *  NV8 C3 A P componente de kit                             → sale, marcada enCombo
 *  B8  C1 A P 1 × 97 a nombre del vendedor (ayer)           → sale; es la última a C1
 */
jest.mock('archiver', () => () => ({
  append: () => undefined,
  finalize: () => undefined,
  pipe: () => undefined,
}));

import { PrismaClient } from '@prisma/client';
import { HistorialVentasProductoService } from './historial-ventas-producto.service';
import { ComprobanteService } from './comprobante.service';

const URL = process.env.DATABASE_URL_TEST;
const describeSiHayBase = URL ? describe : describe.skip;
const prisma = new PrismaClient({ datasources: { db: { url: URL ?? '' } } });
const stub = new Proxy({}, { get: () => async () => ({ id: 1 }) }) as any;

const s: Record<string, number> = {};
const ids: Record<string, number> = {};
let sello = 0;

/** Mediodía de Lima de hace `dias` días. */
const haceDias = (dias: number, horas = 12) => {
  const lima = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
  }).format(new Date(Date.now() - dias * 864e5));
  return new Date(`${lima}T${String(horas).padStart(2, '0')}:00:00.000-05:00`);
};
const diaLima = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(d);

const linea = (
  productoId: number,
  cantidad: number,
  precio: number,
  extra: Record<string, any> = {},
) => {
  const total = cantidad * precio;
  const valor = Number((total / 1.18).toFixed(2));
  return {
    productoId,
    descripcion: `Producto ${productoId}`,
    cantidad,
    unidad: 'NIU',
    mtoValorUnitario: Number((precio / 1.18).toFixed(4)),
    mtoPrecioUnitario: precio,
    mtoValorVenta: valor,
    mtoBaseIgv: valor,
    igv: Number((total - valor).toFixed(2)),
    totalImpuestos: Number((total - valor).toFixed(2)),
    tipAfeIgv: 10,
    porcentajeIgv: 18,
    ...extra,
  };
};

const SERIE: Record<string, string> = {
  NV: 'NV01',
  '03': 'B0A1',
  '01': 'F0A1',
  COT: 'COT1',
};

const crear = async (
  clave: string,
  tipoDoc: string,
  dias: number,
  cliente: string,
  sede: string,
  lineas: any[],
  extra: Record<string, any> = {},
) => {
  const total = lineas.reduce((a, l) => a + l.mtoValorVenta + l.igv, 0);
  const c = await prisma.comprobante.create({
    data: {
      tipoDoc,
      serie: SERIE[tipoDoc] ?? 'X001',
      correlativo: 1 + Math.floor(Math.random() * 1e7),
      fechaEmision: haceDias(dias),
      formaPagoTipo: 'Contado',
      formaPagoMoneda: 'PEN',
      tipoMoneda: 'PEN',
      mtoOperGravadas: total / 1.18,
      mtoIGV: total - total / 1.18,
      valorVenta: total / 1.18,
      totalImpuestos: total - total / 1.18,
      subTotal: total,
      mtoImpVenta: total,
      clienteId: s[cliente],
      empresaId: s.empresa,
      sedeId: s[sede],
      usuarioId: s.admin,
      estadoEnvioSunat: ['01', '03'].includes(tipoDoc)
        ? 'EMITIDO'
        : 'NO_APLICA',
      detalles: { create: lineas },
      ...extra,
    },
    select: { id: true },
  });
  ids[clave] = c.id;
  return c.id;
};

const crearEscenario = async () => {
  sello = Date.now() + Math.floor(Math.random() * 1000);
  s.plan = (
    await prisma.plan.create({ data: { nombre: `QA HV ${sello}` } })
  ).id;
  s.unidad = (
    await prisma.unidadMedida.create({
      data: { codigo: `H${sello}`.slice(0, 10), nombre: 'Unidad' },
    })
  ).id;
  s.empresa = (
    await prisma.empresa.create({
      data: {
        ruc: `20${sello}`.slice(0, 11),
        razonSocial: `QA HISTORIAL VENTAS ${sello}`,
        direccion: 'x',
        planId: s.plan,
        fechaActivacion: new Date(),
        fechaExpiracion: new Date(2030, 0, 1),
      },
    })
  ).id;
  s.A = (
    await prisma.sede.create({
      data: { nombre: 'Sede A', empresaId: s.empresa, esPrincipal: true },
    })
  ).id;
  s.B = (
    await prisma.sede.create({
      data: { nombre: 'Sede B', empresaId: s.empresa },
    })
  ).id;
  const usuario = (nombre: string, rol: any) =>
    prisma.usuario.create({
      data: {
        nombre,
        dni: '00000000',
        celular: '9',
        email: `${nombre}${sello}@localhost.test`,
        password: 'x',
        rol,
        empresaId: s.empresa,
        sedeId: s.A,
      },
    });
  s.admin = (await usuario('admin', 'ADMIN_EMPRESA')).id;
  s.vendedor = (await usuario('vendedor', 'USUARIO_EMPRESA')).id;
  for (const [k, nombre, doc] of [
    ['C1', 'CLIENTE UNO', '10000001'],
    ['C2', 'CLIENTE DOS', '10000002'],
    ['C3', 'CLIENTE TRES', '10000003'],
  ]) {
    s[k] = (
      await prisma.cliente.create({
        data: { nombre, nroDoc: doc, empresaId: s.empresa },
      })
    ).id;
  }
  const producto = (
    codigo: string,
    descripcion: string,
    extra: Record<string, any> = {},
  ) =>
    prisma.producto.create({
      data: {
        codigo: `${codigo}${sello}`,
        descripcion,
        unidadMedidaId: s.unidad,
        tipoAfectacionIGV: '10',
        precioUnitario: 100,
        valorUnitario: 84.75,
        empresaId: s.empresa,
        stock: 100,
        ...extra,
      },
    });
  s.P = (await producto('P', 'TALADRO QA')).id;
  s.V = (await producto('V', 'TALADRO QA ROJO', { productoPadreId: s.P })).id;
  s.Q = (await producto('Q', 'BROCA QA')).id;
  s.combo = (
    await prisma.combo.create({
      data: {
        empresaId: s.empresa,
        nombre: 'KIT QA',
        precioRegular: 60,
        precioCombo: 50,
      },
    })
  ).id;

  await crear('B1', '03', 30, 'C1', 'A', [linea(s.P, 2, 100)]);
  await crear('NV1', 'NV', 20, 'C1', 'A', [linea(s.P, 1, 95)]);
  await crear('B2', '03', 19, 'C1', 'A', [linea(s.P, 1, 95)], {
    comprobanteOrigenId: ids.NV1,
  });
  await crear('NV2', 'NV', 18, 'C2', 'A', [linea(s.P, 1, 80)]);
  await crear('B3', '03', 17, 'C2', 'A', [linea(s.P, 1, 80)], {
    comprobanteOrigenId: ids.NV2,
    estadoEnvioSunat: 'ANULADO',
  });
  await crear('NV3', 'NV', 16, 'C2', 'B', [linea(s.P, 1, 85)]);
  await crear('NV4', 'NV', 16, 'C2', 'B', [linea(s.P, 1, 86)]);
  await crear('F1', '01', 15, 'C2', 'B', [linea(s.P, 2, 85.5)], {
    comprobanteOrigenId: ids.NV3,
  });
  await prisma.comprobanteOrigenExtra.create({
    data: { origenId: ids.NV4, formalId: ids.F1 },
  });
  await crear('B4', '03', 14, 'C2', 'A', [linea(s.P, 1, 70)], {
    estadoEnvioSunat: 'ANULADO',
  });
  await crear('F2', '01', 13, 'C3', 'A', [linea(s.P, 1, 60)], {
    estadoEnvioSunat: 'RECHAZADO',
  });
  await crear('COT', 'COT', 12, 'C1', 'A', [linea(s.P, 5, 50)]);
  await crear('NV5', 'NV', 10, 'C2', 'B', [
    linea(s.P, 2, 90, { mtoDescuento: 20 }),
  ]);
  await crear('B5', '03', 8, 'C3', 'B', [
    linea(s.V, 1, 120, { descripcion: 'TALADRO QA ROJO' }),
  ]);
  await crear('NV9', 'NV', 7, 'C2', 'A', [linea(s.P, 1, 88)], {
    usuarioId: s.vendedor,
  });
  await crear('B9', '03', 7, 'C2', 'A', [linea(s.P, 1, 88)], {
    comprobanteOrigenId: ids.NV9,
  });
  await crear('NV6', 'NV', 6, 'C3', 'A', [linea(s.P, 3, 99)], {
    usuarioId: s.vendedor,
  });
  await crear('NV7', 'NV', 5, 'C1', 'A', [
    linea(s.P, 1, 92),
    linea(s.Q, 1, 10),
  ]);
  await crear('B6', '03', 4, 'C1', 'A', [linea(s.Q, 1, 10)], {
    comprobanteOrigenId: ids.NV7,
  });
  await crear('NV8', 'NV', 2, 'C3', 'A', [
    linea(s.P, 1, 50, { comboId: s.combo }),
  ]);
  await crear('B8', '03', 1, 'C1', 'A', [linea(s.P, 1, 97)], {
    vendedorCampoId: s.vendedor,
    vendedorCampoNombre: 'vendedor',
  });
  await crear('B7', '03', 0, 'C1', 'A', [
    linea(s.P, 1, 84.75, { tipAfeIgv: 15, igv: 0, mtoValorVenta: 0 }),
  ]);
  // El gratuito, una hora antes de ahora (hoy) para que sea el más reciente.
  await prisma.comprobante.update({
    where: { id: ids.B7 },
    data: { fechaEmision: new Date(Date.now() - 36e5) },
  });
};

const limpiarEscenario = async () => {
  const empresaId = s.empresa;
  if (!empresaId) return;
  await prisma.comprobanteOrigenExtra.deleteMany({
    where: { formal: { empresaId } },
  });
  await prisma.detalleComprobante.deleteMany({
    where: { comprobante: { empresaId } },
  });
  await prisma.comprobante.updateMany({
    where: { empresaId },
    data: { comprobanteOrigenId: null },
  });
  await prisma.comprobante.deleteMany({ where: { empresaId } });
  await prisma.combo.deleteMany({ where: { empresaId } });
  await prisma.producto.updateMany({
    where: { empresaId },
    data: { productoPadreId: null },
  });
  await prisma.producto.deleteMany({ where: { empresaId } });
  await prisma.cliente.deleteMany({ where: { empresaId } });
  await prisma.usuario.deleteMany({ where: { empresaId } });
  await prisma.sede.deleteMany({ where: { empresaId } });
  await prisma.empresa.deleteMany({ where: { id: empresaId } });
  await prisma.plan.deleteMany({ where: { id: s.plan } });
  await prisma.unidadMedida.deleteMany({ where: { id: s.unidad } });
};

describeSiHayBase('Historial de ventas por producto (base real)', () => {
  jest.setTimeout(60_000);
  beforeAll(crearEscenario);
  afterAll(async () => {
    await limpiarEscenario();
    await prisma.$disconnect();
  });

  const svc = () => new HistorialVentasProductoService(prisma as any);
  const admin = () => ({
    id: s.admin,
    rol: 'ADMIN_EMPRESA',
    empresaId: s.empresa,
    sedeId: s.A,
  });
  const vendedor = () => ({
    id: s.vendedor,
    rol: 'USUARIO_EMPRESA',
    empresaId: s.empresa,
    sedeId: s.A,
  });
  const docs = (r: any) =>
    r.ventas.map((v: any) =>
      Object.keys(ids).find((k) => ids[k] === v.comprobanteId),
    );

  it('dueño, todas las sedes: 12 ventas, de la más nueva a la más vieja, sin dobles ni anuladas', async () => {
    const r = await svc().historial(admin(), s.P, { limit: 50 });
    expect(r.total).toBe(12);
    expect(docs(r)).toEqual([
      'B7',
      'B8',
      'NV8',
      'NV7',
      'NV6',
      'B9',
      'B5',
      'NV5',
      'F1',
      'NV2',
      'B2',
      'B1',
    ]);
    for (const fuera of [
      'NV1',
      'NV3',
      'NV4',
      'NV9',
      'B3',
      'B4',
      'F2',
      'COT',
      'B6',
    ])
      expect(docs(r)).not.toContain(fuera);
  });

  it('precio por unidad: descuento, factura consolidada, gratuito, variante y kit', async () => {
    const r = await svc().historial(admin(), s.P, { limit: 50 });
    const de = (k: string) => r.ventas.find((v) => v.comprobanteId === ids[k])!;
    expect(de('NV5')).toMatchObject({
      precioUnitario: 90,
      precioLista: 100,
      cantidad: 2,
      importe: 180,
    });
    expect(de('F1')).toMatchObject({
      precioUnitario: 85.5,
      cantidad: 2,
      tipoDocLabel: 'Factura',
    });
    expect(de('B7')).toMatchObject({ gratuito: true, precioUnitario: 0 });
    expect(de('B5')).toMatchObject({
      variante: 'TALADRO QA ROJO',
      precioUnitario: 120,
    });
    expect(de('NV8').enCombo).toBe(true);
    expect(de('B1').sede?.nombre).toBe('Sede A');
    expect(de('B1').cliente?.nombre).toBe('CLIENTE UNO');
  });

  it('cliente C1: 5 ventas y "la última vez" = B8 a S/ 97 (salta el gratuito)', async () => {
    const r = await svc().historial(admin(), s.P, { clienteId: s.C1 });
    expect(docs(r)).toEqual(['B7', 'B8', 'NV7', 'B2', 'B1']);
    expect(r.ultimaVenta).toMatchObject({
      comprobanteId: ids.B8,
      precioUnitario: 97,
    });
  });

  it('la última vez no depende del rango de fechas', async () => {
    const r = await svc().historial(admin(), s.P, {
      clienteId: s.C1,
      fechaInicio: diaLima(haceDias(40)),
      fechaFin: diaLima(haceDias(25)),
    });
    expect(docs(r)).toEqual(['B1']);
    expect(r.ultimaVenta?.comprobanteId).toBe(ids.B8);
  });

  it('sede B: F1, NV5 y B5', async () => {
    const r = await svc().historial(admin(), s.P, { sedeId: s.B });
    expect(docs(r)).toEqual(['B5', 'NV5', 'F1']);
  });

  it('fechas (Lima): del día -20 al -10', async () => {
    const r = await svc().historial(admin(), s.P, {
      fechaInicio: diaLima(haceDias(20)),
      fechaFin: diaLima(haceDias(10)),
    });
    expect(docs(r)).toEqual(['NV5', 'F1', 'NV2', 'B2']);
  });

  it('paginado de 5 en 5', async () => {
    const p1 = await svc().historial(admin(), s.P, { limit: 5, page: 1 });
    const p3 = await svc().historial(admin(), s.P, { limit: 5, page: 3 });
    expect(p1.ventas).toHaveLength(5);
    expect(docs(p3)).toEqual(['B2', 'B1']);
    expect(p3.total).toBe(12);
  });

  it('historial de la variante: solo lo suyo, sin nombre de variante', async () => {
    const r = await svc().historial(admin(), s.V, {});
    expect(docs(r)).toEqual(['B5']);
    expect(r.ventas[0].variante).toBeNull();
  });

  it('vendedor: solo su sede y lo suyo (NV6, B8 a su nombre, B9 de su nota), pida lo que pida', async () => {
    const r = await svc().historial(vendedor(), s.P, { sedeId: s.B });
    expect(r.sedeId).toBe(s.A);
    expect(docs(r)).toEqual(['B8', 'NV6', 'B9']);
  });

  it('si se anula la boleta de NV1, la nota vuelve a salir', async () => {
    await prisma.comprobante.update({
      where: { id: ids.B2 },
      data: { estadoEnvioSunat: 'ANULADO' },
    });
    const r = await svc().historial(admin(), s.P, { clienteId: s.C1 });
    expect(docs(r)).toEqual(['B7', 'B8', 'NV7', 'NV1', 'B1']);
    await prisma.comprobante.update({
      where: { id: ids.B2 },
      data: { estadoEnvioSunat: 'EMITIDO' },
    });
  });

  describe('listado de comprobantes con filtro de producto', () => {
    const listar = (extra: Record<string, any>) =>
      (
        new ComprobanteService(
          prisma as any,
          stub,
          stub,
          stub,
          stub,
          stub,
          stub,
          stub,
        ) as any
      ).listar({
        empresaId: s.empresa,
        tipoComprobante: 'TODOS',
        limit: 50,
        ...extra,
      });
    const nombres = (r: any) =>
      r.comprobantes
        .map((c: any) => Object.keys(ids).find((k) => ids[k] === c.id))
        .sort();

    it('producto P (con su variante): no trae B6 (solo Q)', async () => {
      const r = await listar({ productoId: s.P });
      expect(nombres(r)).toContain('B5');
      expect(nombres(r)).not.toContain('B6');
      expect(nombres(r)).not.toContain('COT');
    });

    it('producto + cliente C1, con el precio del producto en cada fila', async () => {
      const r = await listar({ productoId: s.P, clienteId: s.C1 });
      expect(nombres(r)).toEqual(['B1', 'B2', 'B7', 'B8', 'NV1', 'NV7'].sort());
      const b1 = r.comprobantes.find((c: any) => c.id === ids.B1);
      expect(b1.lineasDelProducto).toEqual([
        expect.objectContaining({ precioUnitario: 100, cantidad: 2 }),
      ]);
      const b7 = r.comprobantes.find((c: any) => c.id === ids.B7);
      expect(b7.lineasDelProducto).toEqual([expect.objectContaining({ gratuito: true, precioUnitario: 0 })]);
      const nv7 = r.comprobantes.find((c: any) => c.id === ids.NV7);
      expect(nv7.lineasDelProducto).toHaveLength(1);
    });

    it('sin filtro de producto no cambia nada (no agrega lineasDelProducto)', async () => {
      const r = await listar({ clienteId: s.C1 });
      expect(nombres(r)).toContain('B6');
      expect(r.comprobantes[0].lineasDelProducto).toBeUndefined();
    });

    it('producto de otra empresa: lista vacía', async () => {
      const r = await listar({ productoId: 2147483000 });
      expect(r.total).toBe(0);
    });
  });
});
