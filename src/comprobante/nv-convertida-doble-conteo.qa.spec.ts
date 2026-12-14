/**
 * QA contra PostgreSQL real: una nota de venta convertida en boleta/factura
 * cuenta UNA vez en los reportes que la sumaban dos veces.
 *
 *   DATABASE_URL_TEST="postgresql://postgres:developer@localhost:5432/qa_fichas" \
 *     NINJA_ENV=parentDisabled npx jest --runInBand src/comprobante/nv-convertida-doble-conteo.qa
 *
 * La base debe ser DESECHABLE. Nunca la de Railway: es producción.
 *
 * Escenario (todo cobrado, todo hoy):
 *  - NV1 S/ 100 → boleta B1 S/ 100 (conversión simple)
 *  - NV2 S/ 50 + NV3 S/ 70 → factura F1 S/ 120 (facturadas juntas)
 *  - NV4 S/ 40 sin convertir
 *  - B2 S/ 200, boleta directa
 *  - NV5 S/ 300 (3 u.) → boleta B3 S/ 100 (1 u.): convertida en parte
 *  - COT S/ 500 (5 u.): cotización, no es venta
 *
 * Lo vendido: B1 100 + F1 120 + NV4 40 + B2 200 + B3 100 + saldo de NV5 200
 * = 760 (antes salía 1,080). Lo cobrado: 760 en pagos (antes el arqueo sumaba
 * además B1, F1 y B3 por su total: 1,080).
 */
jest.mock('archiver', () => () => ({ append: () => undefined, finalize: () => undefined, pipe: () => undefined }));

import * as XLSX from 'xlsx';
import { PrismaClient } from '@prisma/client';
import { ComprobanteService } from './comprobante.service';
import { ArqueoService } from '../contabilidad/arqueo.service';
import { CajaService } from '../caja/caja.service';
import { CampanasService } from '../campanas/campanas.service';

const URL = process.env.DATABASE_URL_TEST;
const describeSiHayBase = URL ? describe : describe.skip;
const prisma = new PrismaClient({ datasources: { db: { url: URL ?? '' } } });
const stub = new Proxy({}, { get: () => async () => ({ id: 1 }) }) as any;

let empresaId: number;
let sedeId: number;
let usuarioId: number;
let clienteId: number;
let productoId: number;
let planId: number;
let unidadId: number;
let sello: number;
const ids: Record<string, number> = {};

const hoyLima = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
const TELEFONO = '987650321';

const linea = (cantidad: number, precio: number) => {
  const total = cantidad * precio;
  const valor = Number((total / 1.18).toFixed(2));
  return {
    productoId, descripcion: 'Producto QA', cantidad, unidad: 'NIU',
    mtoValorUnitario: Number((precio / 1.18).toFixed(2)), mtoPrecioUnitario: precio,
    mtoValorVenta: valor, mtoBaseIgv: valor, igv: Number((total - valor).toFixed(2)),
    totalImpuestos: Number((total - valor).toFixed(2)), tipAfeIgv: 10, porcentajeIgv: 18,
  };
};

const crear = async (
  clave: string,
  tipoDoc: string,
  cantidad: number,
  precio: number,
  extra: Record<string, any> = {},
  pagado = 0,
) => {
  const total = cantidad * precio;
  const c = await prisma.comprobante.create({
    data: {
      tipoDoc, serie: { NV: 'NV01', '03': 'B0A1', '01': 'F0A1', COT: 'COT1' }[tipoDoc] ?? 'X001',
      correlativo: 1 + Math.floor(Math.random() * 1e6),
      fechaEmision: new Date(), formaPagoTipo: 'Contado', formaPagoMoneda: 'PEN', tipoMoneda: 'PEN',
      medioPago: 'EFECTIVO', mtoOperGravadas: Number((total / 1.18).toFixed(2)),
      mtoIGV: Number((total - total / 1.18).toFixed(2)), valorVenta: Number((total / 1.18).toFixed(2)),
      totalImpuestos: Number((total - total / 1.18).toFixed(2)), subTotal: total, mtoImpVenta: total,
      clienteId, empresaId, sedeId, usuarioId, saldo: 0, estadoPago: 'COMPLETADO',
      estadoEnvioSunat: ['01', '03'].includes(tipoDoc) ? 'EMITIDO' : 'NO_APLICA',
      detalles: { create: [linea(cantidad, precio)] },
      ...extra,
    },
    select: { id: true },
  });
  if (pagado > 0) {
    await prisma.pago.create({
      data: { comprobanteId: c.id, empresaId, monto: pagado, medioPago: 'EFECTIVO', usuarioId, fecha: new Date() },
    });
  }
  ids[clave] = c.id;
  return c.id;
};

const crearEscenario = async () => {
  sello = Date.now() + Math.floor(Math.random() * 1000);
  planId = (await prisma.plan.create({ data: { nombre: `QA ${sello}` }, select: { id: true } })).id;
  unidadId = (await prisma.unidadMedida.create({ data: { codigo: `Q${sello}`.slice(0, 10), nombre: 'Unidad' }, select: { id: true } })).id;
  empresaId = (await prisma.empresa.create({
    data: {
      ruc: `20${sello}`.slice(0, 11), razonSocial: `QA NV DOBLE ${sello}`, direccion: 'x',
      planId, fechaActivacion: new Date(), fechaExpiracion: new Date(2030, 0, 1),
    }, select: { id: true },
  })).id;
  sedeId = (await prisma.sede.create({ data: { nombre: 'Principal', empresaId }, select: { id: true } })).id;
  usuarioId = (await prisma.usuario.create({
    data: { nombre: 'QA', dni: '00000000', celular: '9', email: `qa${sello}@localhost.test`, password: 'x', rol: 'ADMIN_EMPRESA', empresaId, sedeId },
    select: { id: true },
  })).id;
  clienteId = (await prisma.cliente.create({ data: { nombre: 'Cliente QA', nroDoc: '71820888', telefono: TELEFONO, empresaId }, select: { id: true } })).id;
  productoId = (await prisma.producto.create({
    data: { codigo: `P${sello}`, descripcion: 'Producto QA', unidadMedidaId: unidadId, tipoAfectacionIGV: '10', precioUnitario: 100, valorUnitario: 84.75, empresaId, stock: 1000 },
    select: { id: true },
  })).id;

  // El turno de caja abre antes de las ventas y cierra después.
  const apertura = await prisma.movimientoCaja.create({
    data: { usuarioId, empresaId, sedeId, tipoMovimiento: 'APERTURA', montoInicial: 0, estado: 'ACTIVO', fecha: new Date(Date.now() - 60_000) },
    select: { id: true },
  });

  await crear('NV1', 'NV', 1, 100, {}, 100);
  await crear('B1', '03', 1, 100, { comprobanteOrigenId: ids.NV1 });
  await crear('NV2', 'NV', 1, 50, {}, 50);
  await crear('NV3', 'NV', 1, 70, {}, 70);
  await crear('F1', '01', 1, 120, { comprobanteOrigenId: ids.NV2 });
  await prisma.comprobanteOrigenExtra.create({ data: { origenId: ids.NV3, formalId: ids.F1 } });
  await crear('NV4', 'NV', 1, 40, {}, 40);
  await crear('B2', '03', 2, 100, {}, 200);
  await crear('NV5', 'NV', 3, 100, {}, 300);
  await crear('B3', '03', 1, 100, { comprobanteOrigenId: ids.NV5 });
  await crear('COT', 'COT', 5, 100, { estadoPago: 'PENDIENTE_PAGO' });

  ids.CIERRE = (await prisma.movimientoCaja.create({
    data: {
      usuarioId, empresaId, sedeId, tipoMovimiento: 'CIERRE', estado: 'ACTIVO',
      fecha: new Date(Date.now() + 60_000), fechaCierre: new Date(Date.now() + 60_000),
      movimientoVinculadoId: apertura.id,
    },
    select: { id: true },
  })).id;
  await prisma.campanaMarketing.create({
    data: { empresaId, nombre: 'QA', plataforma: 'META', presupuestoDiario: 10, fechaInicio: new Date(Date.now() - 864e5), productoId },
  });
};

const limpiarEscenario = async () => {
  const donde = { comprobante: { empresaId } };
  await prisma.comprobanteOrigenExtra.deleteMany({ where: { formal: { empresaId } } });
  await prisma.pago.deleteMany({ where: donde });
  await prisma.detalleComprobante.deleteMany({ where: donde });
  await prisma.campanaMarketing.deleteMany({ where: { empresaId } });
  await prisma.movimientoCaja.deleteMany({ where: { empresaId } });
  await prisma.comprobante.updateMany({ where: { empresaId }, data: { comprobanteOrigenId: null } });
  await prisma.comprobante.deleteMany({ where: { empresaId } });
  await prisma.producto.deleteMany({ where: { empresaId } });
  await prisma.cliente.deleteMany({ where: { empresaId } });
  await prisma.usuario.deleteMany({ where: { empresaId } });
  await prisma.sede.deleteMany({ where: { empresaId } });
  await prisma.empresa.deleteMany({ where: { id: empresaId } });
  await prisma.plan.deleteMany({ where: { id: planId } });
  await prisma.unidadMedida.deleteMany({ where: { id: unidadId } });
};

const leerHoja = (buffer: Buffer): any[][] => {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
};

describeSiHayBase('Nota convertida: cuenta una sola vez (base real)', () => {
  jest.setTimeout(60_000);
  beforeAll(crearEscenario);
  afterAll(async () => {
    await limpiarEscenario();
    await prisma.$disconnect();
  });

  const comprobantes = () =>
    new ComprobanteService(prisma as any, stub, stub, stub, stub, stub, stub, stub) as any;
  const rango = () => ({ fechaInicio: hoyLima(), fechaFin: hoyLima() });

  it('Panel de ventas → Exportar por producto: 8 u. y S/ 760, no 12 u. y S/ 1,080', async () => {
    const r = await comprobantes().exportarVentasPorProducto({ empresaId, tipoComprobante: 'TODOS', ...rango() });
    const aoa = leerHoja(r.buffer);
    const total = aoa[aoa.length - 1];
    expect(total[0]).toBe('TOTAL');
    // B1 1 + F1 1 + NV4 1 + B2 2 + B3 1 + lo que falta de NV5 (2) = 8
    expect(total[1]).toBe(8);
    expect(total[3]).toBeCloseTo(760, 1);
  });

  it('Panel de ventas → Exportar (resumen): TOTAL S/ 760, no S/ 1,080; las notas facturadas se listan sin sumar', async () => {
    const r = await comprobantes().exportarResumenComprobantes({
      empresaId, tipoComprobante: 'TODOS', ...rango(), formato: 'excel', columnas: 'estadoPago',
    });
    const aoa = leerHoja(r.buffer);
    const headers = aoa[2];
    const iTotal = headers.indexOf('Total S/');
    const iEstado = headers.indexOf('Estado Pago');
    const filaTotal = aoa[aoa.length - 1];
    expect(filaTotal[iTotal]).toBeCloseTo(760, 2);
    const estados = aoa.slice(3).map((f) => String(f[iEstado]));
    expect(estados.filter((e) => e.startsWith('Convertida en'))).toHaveLength(4);
  });

  it('Contabilidad → Arqueo de caja: ingresa S/ 760 (lo cobrado), no S/ 1,080', async () => {
    const r = await new ArqueoService(prisma as any).obtenerArqueoCaja(empresaId, hoyLima(), hoyLima());
    expect(r.resumen.totalIngresos).toBeCloseTo(760, 2);
    expect(r.comprobantesFormales).toBe(0);
  });

  it('Caja → arqueo del turno: los documentos suman S/ 760; B1, F1 y B3 van aparte', async () => {
    const d: any = await new CajaService(prisma as any).detalleTurno(ids.CIERRE, empresaId);
    const suma = d.documentos.reduce((s: number, x: any) => s + x.total, 0);
    expect(suma).toBeCloseTo(760, 2);
    expect(d.formalesDeNotasCobradas.map((x: any) => x.id).sort()).toEqual([ids.B1, ids.F1, ids.B3].sort());
  });

  it('Campañas: 6 unidades vendidas del producto (sin notas convertidas ni la cotización), no 17', async () => {
    const hoy = new Date();
    const r = await new CampanasService(prisma as any).listar(empresaId, hoy.getMonth() + 1, hoy.getFullYear());
    // B1 1 + F1 1 + NV4 1 + B2 2 + B3 1 = 6
    expect(r.resumen.ventasAtribuidas).toBe(6);
  });
});
