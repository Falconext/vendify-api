/**
 * Compras recurrentes de la tienda (tienda/recurrentes).
 *
 * Fija las fechas de Lima (semanas, meses con días que no existen, atrasos),
 * el descuento, los medios que sirven sin cobro automático, que el ciclo se
 * genera una sola vez aunque el cron corra dos veces, el reintento sin stock
 * (y cuándo se rinde), las acciones del comprador, que sin la función no se
 * genera nada y que el pedido recurrente lleva su descuento y su suscripción.
 */
import { Prisma } from '@prisma/client';
import { TiendaService } from '../tienda.service';
import { prismaStockUnaSede } from '../stock-tienda.mock';
import { prismaCupones } from '../cupones/cupones-tienda.mock';
import { funcionesDePlan } from '../funciones-tienda';
import { lineasDeNotaVenta } from '../pedido-nota-venta';
import { RecurrentesTiendaService } from './recurrentes-tienda.service';
import {
  descuentoRecurrenteDe,
  esErrorDeStock,
  esFechaValida,
  fechaAlReanudar,
  hoyLima,
  ingresoMensual,
  mediosDeTienda,
  normalizarDescuento,
  proximaDespuesDe,
  siguienteFecha,
  sumarMes,
  textoPedidoGenerado,
  textoSinStock,
} from './recurrentes-tienda';

describe('Reglas de compras recurrentes', () => {
  it('hoy en Lima: a las 11 p. m. de Lima ya es otro día en UTC', () => {
    expect(hoyLima(new Date('2026-12-11T04:30:00Z'))).toBe('2026-12-10');
    expect(hoyLima(new Date('2026-12-11T05:30:00Z'))).toBe('2026-12-11');
  });

  it('frecuencias: semanas exactas y meses en su día (o el último del mes)', () => {
    expect(siguienteFecha('2026-12-28', 'CADA_SEMANA', 28)).toBe('2027-01-04');
    expect(siguienteFecha('2026-12-10', 'CADA_2_SEMANAS', 10)).toBe('2026-12-24');
    expect(siguienteFecha('2026-12-10', 'CADA_4_SEMANAS', 10)).toBe('2027-01-07');
    expect(siguienteFecha('2026-12-10', 'CADA_MES', 10)).toBe('2027-01-10');
    expect(sumarMes('2027-01-31', 31)).toBe('2027-02-28');
    expect(sumarMes('2028-01-31', 31)).toBe('2028-02-29');
    // Febrero no vuelve a correr el ancla: en marzo vuelve al 31.
    expect(sumarMes('2027-02-28', 31)).toBe('2027-03-31');
    expect(sumarMes('2026-12-15', 15)).toBe('2027-01-15');
  });

  it('la próxima fecha siempre es después de hoy (sin pedidos atrasados acumulados)', () => {
    expect(proximaDespuesDe('2026-12-10', 'CADA_SEMANA', 10, '2026-12-10')).toBe('2026-12-17');
    // El servidor estuvo caído 3 semanas: se salta a la siguiente futura.
    expect(proximaDespuesDe('2026-11-01', 'CADA_SEMANA', 1, '2026-11-22')).toBe('2026-11-29');
    expect(fechaAlReanudar('2026-11-01', '2026-12-10')).toBe('2026-12-10');
    expect(fechaAlReanudar('2026-12-20', '2026-12-10')).toBe('2026-12-20');
  });

  it('fechas válidas', () => {
    expect(esFechaValida('2026-02-29')).toBe(false);
    expect(esFechaValida('2028-02-29')).toBe(true);
    expect(esFechaValida('2026-13-01')).toBe(false);
    expect(esFechaValida('mañana')).toBe(false);
  });

  it('descuento: 0–50 %, a 2 decimales, nunca más que la base', () => {
    expect(descuentoRecurrenteDe(100, 10)).toBe(10);
    expect(descuentoRecurrenteDe(33.33, 15)).toBe(5);
    expect(descuentoRecurrenteDe(100, 80)).toBe(50);
    expect(descuentoRecurrenteDe(100, -5)).toBe(0);
    expect(descuentoRecurrenteDe(100, 'x')).toBe(0);
    expect(normalizarDescuento(12.345)).toBe(12.35);
    expect(normalizarDescuento(99)).toBe(50);
  });

  it('medios: solo los que se pagan después y la tienda tiene configurados (nunca tarjeta ni Mercado Pago)', () => {
    expect(mediosDeTienda({ yapeNumero: '999', aceptaEfectivo: true, cuentasBancarias: 1 })).toEqual(['YAPE', 'EFECTIVO', 'TRANSFERENCIA']);
    expect(mediosDeTienda({ plinQrUrl: 'x' })).toEqual(['PLIN']);
    expect(mediosDeTienda({})).toEqual([]);
  });

  it('ingreso mensual estimado según la frecuencia', () => {
    expect(ingresoMensual(10, 2, 10, 'CADA_MES')).toBeCloseTo(18);
    expect(ingresoMensual(10, 1, 0, 'CADA_SEMANA')).toBeCloseTo(43.33, 1);
  });

  it('reconoce los errores de stock del pedido', () => {
    expect(esErrorDeStock('Stock insuficiente para Café. Disponible: 0')).toBe(true);
    expect(esErrorDeStock('Café no está disponible.')).toBe(false);
    expect(esErrorDeStock('El monto mínimo de pedido es S/ 50.00')).toBe(false);
  });

  it('textos de WhatsApp con link de seguimiento y de la cuenta', () => {
    const t = textoPedidoGenerado({
      nombre: 'Ana Pérez',
      producto: 'Café 1 kg',
      cantidad: 2,
      tienda: 'Mi Tienda',
      codigo: 'PT-1',
      total: 90,
      ahorro: 10,
      medio: 'YAPE',
      proxima: '2026-12-17',
      urlSeguimiento: 'https://x/seguimiento?codigo=PT-1',
      urlCuenta: 'https://x/cuenta',
    });
    expect(t).toContain('¡Hola Ana!');
    expect(t).toContain('Café 1 kg ×2');
    expect(t).toContain('S/ 90.00 (ahorras S/ 10.00). Pago: Yape.');
    expect(t).toContain('https://x/seguimiento?codigo=PT-1');
    expect(t).toContain('17 de diciembre');
    expect(textoSinStock({ producto: 'Café', tienda: 'T', omitido: false, urlCuenta: 'u' })).toContain('mañana');
    expect(textoSinStock({ producto: 'Café', tienda: 'T', omitido: true, proxima: '2026-12-24', urlCuenta: 'u' })).toContain('24 de diciembre');
  });

  it('la función requiere Retención (la cuenta del comprador)', () => {
    const f = (keys: string[]) => funcionesDePlan({ features: keys.map((featureKey) => ({ featureKey, enabled: true })) });
    expect(f(['tieneComprasRecurrentesTienda']).recurrentes).toBe(false);
    expect(f(['tieneComprasRecurrentesTienda', 'tieneRetencionTienda']).recurrentes).toBe(true);
  });
});

// ── Generación (con una base falsa en memoria) ─────────────────────────────

const AHORA = new Date('2026-12-10T13:00:00Z'); // 8 a. m. de Lima
const HOY = '2026-12-10';
const D = (s: string) => new Date(`${s}T00:00:00.000Z`);
const CON_FUNCION = { features: [{ featureKey: 'tieneComprasRecurrentesTienda', enabled: true }, { featureKey: 'tieneRetencionTienda', enabled: true }] };

function base(opts: { plan?: unknown; compras?: Array<Record<string, unknown>>; fallar?: string | null } = {}) {
  const compras = new Map<number, any>();
  for (const c of opts.compras ?? [
    { id: 1, empresaId: 5, clienteTiendaId: 9, productoId: 70, varianteId: null, cantidad: 2, frecuencia: 'CADA_SEMANA', estado: 'ACTIVA', proximaFecha: D(HOY), diaMes: 10, tipoEntrega: 'RECOJO', medioPago: 'YAPE', pedidosGenerados: 0 },
  ]) {
    compras.set(c.id as number, { ...c });
  }
  const ciclos: any[] = [];
  let idCiclo = 0;
  const igual = (a: Date, b: Date) => a.getTime() === b.getTime();
  const prisma: any = {
    empresa: {
      findUnique: jest.fn(async () => ({ plan: opts.plan === undefined ? CON_FUNCION : opts.plan, slugTienda: 'mi-tienda', nombreComercial: 'Mi Tienda' })),
    },
    clienteTienda: { findUnique: jest.fn(async () => ({ id: 9, nombre: 'Ana', celular: '987654321', email: null, documento: null })) },
    planRecurrenteProducto: { findUnique: jest.fn(async () => ({ descuentoPct: new Prisma.Decimal(10), producto: { descripcion: 'Café' } })) },
    producto: { findUnique: jest.fn(async () => null) },
    pedidoTienda: { findFirst: jest.fn(async () => null) },
    compraRecurrenteTienda: {
      findMany: jest.fn(async ({ where }: any) =>
        [...compras.values()].filter((c) => c.estado === where.estado && c.proximaFecha <= where.proximaFecha.lte).map((c) => ({ ...c })),
      ),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => ({ ...compras.get(where.id) })),
      update: jest.fn(async ({ where, data }: any) => {
        const c = compras.get(where.id);
        for (const [k, v] of Object.entries(data)) c[k] = v && typeof v === 'object' && 'increment' in (v as any) ? c[k] + (v as any).increment : v;
        return { ...c };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const c = compras.get(where.id);
        if (!c || (where.proximaFecha && !igual(c.proximaFecha, where.proximaFecha))) return { count: 0 };
        Object.assign(c, data);
        return { count: 1 };
      }),
    },
    cicloCompraRecurrenteTienda: {
      findUnique: jest.fn(async ({ where }: any) => {
        const k = where.compraRecurrenteId_fechaCiclo;
        const c = ciclos.find((x) => x.compraRecurrenteId === k.compraRecurrenteId && igual(x.fechaCiclo, k.fechaCiclo));
        return c ? { ...c } : null;
      }),
      create: jest.fn(async ({ data }: any) => {
        if (ciclos.some((x) => x.compraRecurrenteId === data.compraRecurrenteId && igual(x.fechaCiclo, data.fechaCiclo))) {
          throw new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'x' });
        }
        const c = { id: ++idCiclo, creadoEn: AHORA, actualizadoEn: AHORA, reintentarEn: null, motivo: null, pedidoId: null, ...data };
        ciclos.push(c);
        return { ...c };
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const c = ciclos.find((x) => x.id === where.id);
        Object.assign(c, data, { actualizadoEn: new Date(c.actualizadoEn.getTime() + 1) });
        return { ...c };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const c = ciclos.find((x) => x.id === where.id && x.estado === where.estado && igual(x.actualizadoEn, where.actualizadoEn));
        if (!c) return { count: 0 };
        Object.assign(c, { ...data, intentos: c.intentos + (data.intentos?.increment ?? 0) });
        return { count: 1 };
      }),
      upsert: jest.fn(),
      delete: jest.fn(),
    },
  };
  let n = 0;
  const tienda = {
    crearPedido: jest.fn(async (_slug: string, _dto: any, o: any) => {
      if (opts.fallar) throw new Error(opts.fallar);
      n++;
      return { id: 100 + n, codigoSeguimiento: `PT-${n}`, total: 18, descuentoRecurrente: 2, compraRecurrenteId: o.recurrente.compraRecurrenteId };
    }),
  };
  const whatsapp = { enviarTexto: jest.fn().mockResolvedValue(undefined) };
  const notificaciones = { notificarAdminsEmpresa: jest.fn().mockResolvedValue(undefined) };
  const service = new RecurrentesTiendaService(prisma, tienda as any, whatsapp as any, notificaciones as any);
  return { service, prisma, tienda, whatsapp, notificaciones, compras, ciclos };
}

describe('Generación de pedidos recurrentes', () => {
  it('crea un pedido con el descuento, avanza la fecha y avisa; correr otra vez no duplica', async () => {
    const b = base();
    expect(await b.service.generarPendientes({ ahora: AHORA })).toMatchObject({ generados: 1 });
    expect(b.tienda.crearPedido).toHaveBeenCalledTimes(1);
    const [slug, dto, o] = b.tienda.crearPedido.mock.calls[0];
    expect(slug).toBe('mi-tienda');
    expect(dto).toMatchObject({ clienteTelefono: '987654321', medioPago: 'YAPE', tipoEntrega: 'RECOJO', items: [{ productoId: 70, cantidad: 2 }] });
    expect(o).toEqual({ clienteTiendaId: 9, recurrente: { compraRecurrenteId: 1, descuentoPct: 10 } });
    expect(b.compras.get(1)).toMatchObject({ proximaFecha: D('2026-12-17'), pedidosGenerados: 1, ultimoPedidoId: 101 });
    expect(b.ciclos).toEqual([expect.objectContaining({ estado: 'GENERADO', pedidoId: 101 })]);
    expect(b.whatsapp.enviarTexto).toHaveBeenCalledWith('987654321', expect.stringContaining('seguimiento?codigo=PT-1'), 5);

    // Segunda corrida el mismo día: ya no le toca.
    expect(await b.service.generarPendientes({ ahora: AHORA })).toMatchObject({ revisadas: 0, generados: 0 });
    // Y aunque llegue la misma suscripción con la fecha vieja (dos procesos a la vez), el ciclo ya existe.
    const vieja = { ...b.compras.get(1), proximaFecha: D(HOY) };
    expect(await b.service.generarCiclo(vieja, AHORA)).toEqual({ estado: 'YA_GENERADO' });
    expect(b.tienda.crearPedido).toHaveBeenCalledTimes(1);
  });

  it('dos corridas simultáneas: una reclama el ciclo y la otra no crea nada', async () => {
    const b = base();
    const c = b.compras.get(1);
    const [r1, r2] = await Promise.all([b.service.generarCiclo({ ...c }, AHORA), b.service.generarCiclo({ ...c }, AHORA)]);
    expect([r1.estado, r2.estado].sort()).toEqual(['GENERADO', 'OCUPADO']);
    expect(b.tienda.crearPedido).toHaveBeenCalledTimes(1);
  });

  it('sin stock: no crea pedido, avisa una vez, reintenta mañana y al tercer día salta el ciclo', async () => {
    const b = base({ fallar: 'Stock insuficiente para Café. Disponible: 0' });
    expect(await b.service.generarCiclo(b.compras.get(1), AHORA)).toMatchObject({ estado: 'SIN_STOCK' });
    expect(b.ciclos[0]).toMatchObject({ estado: 'SIN_STOCK', intentos: 1, reintentarEn: new Date('2026-12-11T12:00:00Z') });
    expect(b.compras.get(1).proximaFecha).toEqual(D(HOY)); // la fecha no se mueve: mañana se reintenta
    expect(b.whatsapp.enviarTexto).toHaveBeenCalledTimes(1);
    expect(b.notificaciones.notificarAdminsEmpresa).toHaveBeenCalledWith(expect.objectContaining({ titulo: 'Compra recurrente sin stock' }));

    // Más tarde el mismo día: espera.
    expect(await b.service.generarCiclo(b.compras.get(1), new Date('2026-12-10T20:00:00Z'))).toEqual({ estado: 'ESPERA' });
    // Día 2: sigue sin stock, sin volver a avisar.
    expect(await b.service.generarCiclo(b.compras.get(1), new Date('2026-12-11T13:00:00Z'))).toMatchObject({ estado: 'SIN_STOCK' });
    expect(b.whatsapp.enviarTexto).toHaveBeenCalledTimes(1);
    // Día 3: se rinde, salta el ciclo y la suscripción sigue activa.
    expect(await b.service.generarCiclo(b.compras.get(1), new Date('2026-12-12T13:00:00Z'))).toMatchObject({ estado: 'OMITIDO' });
    expect(b.compras.get(1)).toMatchObject({ estado: 'ACTIVA', proximaFecha: D('2026-12-17') });
    expect(b.whatsapp.enviarTexto).toHaveBeenCalledTimes(2);
    expect(b.tienda.crearPedido).toHaveBeenCalledTimes(3);
  });

  it('otro motivo (el producto ya no se vende): tras los reintentos pausa la suscripción', async () => {
    const b = base({ fallar: 'Producto con ID 70 no disponible' });
    for (const dia of ['10', '11', '12']) await b.service.generarCiclo(b.compras.get(1), new Date(`2026-12-${dia}T13:00:00Z`));
    expect(b.compras.get(1)).toMatchObject({ estado: 'PAUSADA', ultimoAviso: expect.stringMatching(/^Pausada:/) });
    expect(b.whatsapp.enviarTexto).not.toHaveBeenCalled(); // al comprador solo se le escribe por stock
  });

  it('sin la función del plan (o sin Retención) el cron no genera', async () => {
    const b = base({ plan: { features: [{ featureKey: 'tieneComprasRecurrentesTienda', enabled: true }] } });
    expect(await b.service.generarPendientes({ ahora: AHORA })).toMatchObject({ revisadas: 1, generados: 0 });
    expect(b.tienda.crearPedido).not.toHaveBeenCalled();
    expect(b.ciclos).toEqual([]);
  });

  it('pausada o con fecha futura: no se genera', async () => {
    const b = base({
      compras: [
        { id: 1, empresaId: 5, clienteTiendaId: 9, productoId: 70, cantidad: 1, frecuencia: 'CADA_MES', estado: 'PAUSADA', proximaFecha: D(HOY), diaMes: 10, tipoEntrega: 'RECOJO', medioPago: 'YAPE', pedidosGenerados: 0 },
        { id: 2, empresaId: 5, clienteTiendaId: 9, productoId: 71, cantidad: 1, frecuencia: 'CADA_MES', estado: 'ACTIVA', proximaFecha: D('2026-12-11'), diaMes: 11, tipoEntrega: 'RECOJO', medioPago: 'YAPE', pedidosGenerados: 0 },
      ],
    });
    expect(await b.service.generarPendientes({ ahora: AHORA })).toMatchObject({ revisadas: 0 });
    expect(await b.service.generarCiclo(b.compras.get(2), AHORA)).toEqual({ estado: 'NO_TOCA' });
  });

  it('un ciclo colgado (el proceso se cayó tras crear el pedido) se cierra con ese pedido, sin crear otro', async () => {
    const b = base();
    const antes = new Date(AHORA.getTime() - 60 * 60_000);
    b.ciclos.push({ id: 50, compraRecurrenteId: 1, fechaCiclo: D(HOY), estado: 'PROCESANDO', intentos: 1, creadoEn: antes, actualizadoEn: antes });
    b.prisma.pedidoTienda.findFirst.mockResolvedValue({ id: 777 });
    expect(await b.service.generarCiclo(b.compras.get(1), AHORA)).toEqual({ estado: 'YA_GENERADO' });
    expect(b.tienda.crearPedido).not.toHaveBeenCalled();
    expect(b.compras.get(1)).toMatchObject({ ultimoPedidoId: 777, proximaFecha: D('2026-12-17') });
  });
});

// ── El pedido recurrente en crearPedido ─────────────────────────────────────

describe('crearPedido con una compra recurrente', () => {
  const EMPRESA = 85;
  const PRODUCTO = { id: 501, descripcion: 'Café', precioUnitario: 50, stock: 100, categoriaId: 3, atributosTecnicos: {} };
  function armar() {
    const db = prismaCupones({ cupones: [], productos: [{ id: PRODUCTO.id, empresaId: EMPRESA, categoriaId: 3 }] });
    const prisma: any = Object.assign(db.prisma, prismaStockUnaSede(), {
      empresa: {
        findUnique: jest.fn().mockResolvedValue({
          id: EMPRESA,
          costoEnvioFijo: 10,
          envioGratisDesdeSoles: 0,
          envioACoordinar: false,
          minimoCompra: 0,
          aceptaRecojo: true,
          aceptaEnvio: true,
          tiendaVentaSinStock: false,
          nombreComercial: 'Mi Tienda',
          mpConectado: false,
          couriersTienda: [],
          plan: { tieneTienda: true, ...CON_FUNCION },
        }),
      },
      productoCodigoBarras: { findFirst: jest.fn().mockResolvedValue(null) },
      historialEstadoPedido: { create: jest.fn().mockResolvedValue({}) },
    });
    prisma.producto.findFirst = jest.fn(({ where }: any) => Promise.resolve(where.productoPadreId !== undefined ? null : PRODUCTO));
    prisma.producto.findMany = jest.fn(async (args: any) =>
      (args?.where?.id?.in ?? []).includes(PRODUCTO.id) ? [{ porcentajeProvision: 0, ...PRODUCTO }] : [],
    );
    const noop: any = new Proxy({}, { get: () => jest.fn() });
    const mp = { habilitadaParaEmpresa: jest.fn().mockReturnValue(false) };
    return { service: new TiendaService(prisma, noop, noop, noop, noop, mp as any, noop), prisma };
  }
  const dto = { clienteNombre: 'Ana', clienteTelefono: '987654321', tipoEntrega: 'RECOJO', medioPago: 'YAPE', items: [{ productoId: 501, cantidad: 2 }] } as any;

  it('descuenta el % sobre los productos, liga la suscripción y el comprobante lo reparte', async () => {
    const { service, prisma } = armar();
    await service.crearPedido('mi-tienda', { ...dto }, { clienteTiendaId: 9, recurrente: { compraRecurrenteId: 3, descuentoPct: 10 } });
    const data = prisma.pedidoTienda.create.mock.calls[0][0].data;
    expect(Number(data.subtotal)).toBe(100);
    expect(data).toMatchObject({ compraRecurrenteId: 3, descuentoRecurrente: 10, total: 90, clienteTiendaId: 9, medioPago: 'YAPE' });
    // La nota de venta reparte el descuento en la línea: cuadra con el total.
    const lineas = lineasDeNotaVenta({ total: 90, costoEnvio: 0, tipoEntrega: 'RECOJO', items: [{ productoId: 501, cantidad: 2, precioUnit: 50, subtotal: 100 }] });
    expect(lineas).toEqual([expect.objectContaining({ productoId: 501, cantidad: 2, nuevoValorUnitario: 45 })]);
  });

  it('sin `recurrente` el pedido sale como siempre', async () => {
    const { service, prisma } = armar();
    await service.crearPedido('mi-tienda', { ...dto });
    const data = prisma.pedidoTienda.create.mock.calls[0][0].data;
    expect(data.total).toBe(100);
    expect(data).not.toHaveProperty('compraRecurrenteId');
    expect(data).not.toHaveProperty('descuentoRecurrente');
  });
});
