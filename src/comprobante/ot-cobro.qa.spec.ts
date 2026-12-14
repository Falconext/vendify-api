/**
 * QA funcional: OT convertida en nota de venta, contra PostgreSQL real y el
 * servicio real.
 *
 * Caso LINNA MODA (Pierre, 19-11): OT01-20 de S/155 con S/50 de adelanto. El
 * panel no dejaba cobrar la OT, la convirtió a NV01-96, editó la nota (la
 * pantalla manda el adelanto de la OT como `adelanto`) y se registró otro Pago
 * de S/50: caja con S/205 por una venta de S/155. Después la OT no se podía
 * marcar "Entregado" porque su saldo seguía en 105 aunque la nota estuviera
 * cobrada. Con el código anterior, además, la OT convertida se podía cobrar
 * aparte: S/310 por la misma venta.
 *
 *   DATABASE_URL_TEST="postgresql://postgres:developer@localhost:5432/qa_ot" \
 *     NINJA_ENV=parentDisabled npx jest --runInBand src/comprobante/ot-cobro.qa
 *
 * La base debe ser DESECHABLE. Nunca la de Railway: es producción.
 */
jest.mock('archiver', () => () => ({ append: () => undefined, finalize: () => undefined, pipe: () => undefined }));

import { PrismaClient } from '@prisma/client';
import { ComprobanteService } from './comprobante.service';

const URL = process.env.DATABASE_URL_TEST;
const describeSiHayBase = URL ? describe : describe.skip;

const prisma = new PrismaClient({ datasources: { db: { url: URL ?? '' } } });

/**
 * Lo que no participa del camino que se prueba.
 *
 * Devuelve `{ id }` porque el servicio encadena sobre el movimiento de kardex
 * que recibe; un stub que devuelve undefined revienta ahí y no llega a lo que
 * interesa, que es el estado de pago.
 */
const stub = new Proxy({}, { get: () => async () => ({ id: 1 }) }) as any;

const servicio = new ComprobanteService(
  prisma as any,           // prisma real
  stub,                    // kardex
  stub,                    // notificaciones de inventario
  stub,                    // s3
  stub,                    // pdf
  stub,                    // lotes
  stub,                    // enviar a SUNAT
  stub,                    // comisiones
);

let empresaId: number;
let sedeId: number;
let clienteId: number;
let productoId: number;
let usuarioId: number;
let planId: number;
let unidadId: number;
let sello: number;

const crearEscenario = async () => {
  sello = Date.now() + Math.floor(Math.random() * 1000);
  planId = (await prisma.plan.create({ data: { nombre: `QA ${sello}` }, select: { id: true } })).id;
  unidadId = (await prisma.unidadMedida.create({
    data: { codigo: `Q${sello}`.slice(0, 10), nombre: 'Unidad' }, select: { id: true },
  })).id;
  empresaId = (await prisma.empresa.create({
    data: {
      ruc: `20${sello}`.slice(0, 11), razonSocial: `QA OT COBRO ${sello}`, direccion: 'x',
      planId, fechaActivacion: new Date(), fechaExpiracion: new Date(2030, 0, 1),
    }, select: { id: true },
  })).id;
  sedeId = (await prisma.sede.create({
    data: { nombre: 'Principal', empresaId }, select: { id: true },
  })).id;
  usuarioId = (await prisma.usuario.create({
    data: {
      nombre: 'QA', dni: '00000000', celular: '9', email: `qa${sello}@localhost.test`,
      password: 'x', rol: 'ADMIN_EMPRESA', empresaId, sedeId,
    }, select: { id: true },
  })).id;
  clienteId = (await prisma.cliente.create({
    data: { nombre: 'Cliente QA', nroDoc: '71820888', empresaId },
    select: { id: true },
  })).id;
  productoId = (await prisma.producto.create({
    data: {
      codigo: `P${sello}`, descripcion: 'Producto QA', unidadMedidaId: unidadId,
      tipoAfectacionIGV: '10', precioUnitario: 280, valorUnitario: 237.29,
      empresaId, stock: 1000,
    }, select: { id: true },
  })).id;
};

const limpiarEscenario = async () => {
  // Los hijos de Comprobante, SIN `.catch`: un teardown que traga errores deja
  // la base sucia y la corrida siguiente falla por un motivo que no tiene nada
  // que ver con lo que se está probando. Ya pasó tres veces hoy.
  // La lista sale de las FK reales hacia Comprobante, no de la memoria.
  const donde = { comprobante: { empresaId } };
  await prisma.leyenda.deleteMany({ where: donde });
  await prisma.pago.deleteMany({ where: donde });
  await prisma.detalleComprobante.deleteMany({ where: donde });
  await prisma.comisionVendedor.deleteMany({ where: { empresaId } });
  await prisma.productoSerie.deleteMany({ where: { producto: { empresaId } } }).catch(() => {});
  await prisma.envioDespacho.deleteMany({ where: donde }).catch(() => {});
  await prisma.whatsAppEnvio.deleteMany({ where: donde }).catch(() => {});
  await prisma.campanaMarketing.deleteMany({ where: { empresaId } }).catch(() => {});
  await prisma.movimientoKardex.deleteMany({ where: { empresaId } });
  await prisma.comprobante.deleteMany({ where: { empresaId } });
  await prisma.producto.deleteMany({ where: { empresaId } });
  await prisma.cliente.deleteMany({ where: { empresaId } });
  await prisma.usuario.deleteMany({ where: { empresaId } });
  await prisma.sede.deleteMany({ where: { empresaId } });
  await prisma.empresa.deleteMany({ where: { id: empresaId } });
  await prisma.plan.deleteMany({ where: { id: planId } });
  await prisma.unidadMedida.deleteMany({ where: { id: unidadId } });
};

const cobrado = async (...ids: number[]) =>
  Number((await prisma.pago.aggregate({ where: { comprobanteId: { in: ids } }, _sum: { monto: true } }))._sum.monto ?? 0);

const linea = (total: number) => [{
  productoId, descripcion: 'Producto QA', cantidad: 1, tipoAfectacionIGV: '10',
  nuevoValorUnitario: total, descuento: 0, precioUnitarioOriginal: total,
}];

/** Lo que manda el POS: crédito con adelanto por Yape y su cuota. */
const credito = (total: number, adelanto: number) => ({
  tipoOperacionId: 1, fechaEmision: new Date().toISOString(), medioPago: 'Yape',
  paymentDetails: { mode: 'SIMPLE', method: 'YAPE', amount: adelanto },
  clienteId, clienteName: 'Cliente QA', detalles: linea(total), formaPagoTipo: 'Credito',
  formaPagoMoneda: 'PEN', tipoMoneda: 'PEN', tipoCambio: 1, descuento: 0, leyenda: 'QA',
  observaciones: '', fechaVencimientoCredito: '2026-12-31',
  cuotas: [{ monto: total - adelanto, fechaVencimiento: '2026-12-31' }], adelanto,
});

const crearOT = (total: number, adelanto: number) =>
  servicio.crearInformal({ ...credito(total, adelanto), tipoDoc: 'OT' } as any, empresaId, usuarioId, sedeId) as Promise<any>;

/** "Hacer Nota de venta" desde el panel. */
const convertir = (otId: number, total: number, adelanto: number) =>
  servicio.crearInformal({ ...credito(total, adelanto), tipoDoc: 'NV', comprobanteOrigenId: otId } as any, empresaId, usuarioId, sedeId) as Promise<any>;

const saldo = async (id: number) =>
  Number((await prisma.comprobante.findUnique({ where: { id }, select: { saldo: true } }))?.saldo ?? 0);

describeSiHayBase('QA funcional · OT convertida en nota de venta', () => {
  beforeAll(crearEscenario);
  afterAll(async () => { await limpiarEscenario(); await prisma.$disconnect(); });

  test('el caso de Pierre: convertir, editar, cobrar en la nota y entregar la OT', async () => {
    const ot = await crearOT(155, 50);
    expect(await cobrado(ot.id)).toBe(50);

    const nv = await convertir(ot.id, 155, 50);
    expect(await cobrado(ot.id, nv.id)).toBe(50);
    expect(await saldo(nv.id)).toBe(105);

    // Editar y guardar sin cambios: el cuerpo trae el adelanto de la OT.
    await servicio.editarNotaVenta(nv.id, { ...credito(155, 50), tipoDoc: 'NV' }, empresaId, usuarioId, sedeId);
    expect(await cobrado(ot.id, nv.id)).toBe(50);
    expect(await saldo(nv.id)).toBe(105);

    // Con saldo en la nota la OT no se entrega, y no se puede cobrar la OT aparte.
    await expect(servicio.actualizarEstadoOT(ot.id, { estadoOT: 'ENTREGADO' }, empresaId))
      .rejects.toThrow('tiene saldo pendiente');
    await expect(servicio.completarPagoOT(ot.id, { montoPagado: 105 }, usuarioId, empresaId))
      .rejects.toThrow('cobra el saldo en esa nota');
    await expect(servicio.cobrarVarias(empresaId, usuarioId, { ids: [ot.id], monto: 105 }))
      .rejects.toThrow();
    expect(await cobrado(ot.id, nv.id)).toBe(50);

    await servicio.cobrarVarias(empresaId, usuarioId, { ids: [nv.id], monto: 105, medioPago: 'YAPE' });
    expect(await cobrado(ot.id, nv.id)).toBe(155);

    await servicio.actualizarEstadoOT(ot.id, { estadoOT: 'ENTREGADO' }, empresaId);
    const final = await prisma.comprobante.findUnique({ where: { id: ot.id }, select: { estadoOT: true } });
    expect(final?.estadoOT).toBe('ENTREGADO');
  });

  test('editar la nota con un adelanto MAYOR registra solo lo nuevo', async () => {
    // Otro monto: la guarda de doble envío rechaza la misma venta segundos después.
    const ot = await crearOT(160, 50);
    const nv = await convertir(ot.id, 160, 50);
    await servicio.editarNotaVenta(nv.id, { ...credito(160, 80), tipoDoc: 'NV' }, empresaId, usuarioId, sedeId);
    expect(await cobrado(nv.id)).toBe(30);
    expect(await cobrado(ot.id, nv.id)).toBe(80);
    expect(await saldo(nv.id)).toBe(80);
  });

  test('una OT sin convertir se cobra directo y recién ahí se entrega', async () => {
    const ot = await crearOT(100, 20);
    await expect(servicio.actualizarEstadoOT(ot.id, { estadoOT: 'ENTREGADO' }, empresaId))
      .rejects.toThrow('No se puede marcar como entregado si hay saldo pendiente');
    await servicio.completarPagoOT(ot.id, { montoPagado: 80, medioPago: 'EFECTIVO' }, usuarioId, empresaId);
    expect(await cobrado(ot.id)).toBe(100);
    await servicio.actualizarEstadoOT(ot.id, { estadoOT: 'ENTREGADO' }, empresaId);
  });
});
