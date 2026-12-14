/**
 * El pedido de la tienda cobra el precio que ve el comprador.
 *
 * La tienda (frontend templates/shared/pricing.ts) muestra la oferta vigente,
 * pero el pedido se creaba con `precioUnitario` (el regular): el comprador veía
 * un precio y el pedido, el cobro con tarjeta y la nota de venta salían con
 * otro. Este contrato fija la regla única (precio-tienda.ts) en el pedido, el
 * cupón, la tarjeta y la nota, y que sin oferta vigente todo sigue igual.
 */
import { BadRequestException } from '@nestjs/common';
import { TiendaService } from './tienda.service';
import { SEDE_PRINCIPAL, prismaStockUnaSede } from './stock-tienda.mock';
import { prismaCupones, type CuponMock } from './cupones/cupones-tienda.mock';
import { lineasDeNotaVenta } from './pedido-nota-venta';
import { ofertaVigente, precioComprador, precioEnRango, precioLineaTienda } from './precio-tienda';

const SLUG = 'mi-tienda';
const EMPRESA = 85;
const DIA = 86_400_000;
const hace = (ms: number) => new Date(Date.now() - ms);
const en = (ms: number) => new Date(Date.now() + ms);

/** Polo a S/ 100, en oferta a S/ 79.90 del ayer al mes que viene. */
const POLO = {
  id: 501,
  descripcion: 'Polo básico',
  precioUnitario: '100.00',
  precioOferta: '79.90',
  fechaInicioOferta: hace(DIA),
  fechaFinOferta: en(30 * DIA),
  stock: 100,
  categoriaId: 3,
  atributosTecnicos: {},
};
/** Gorra sin oferta: S/ 25. */
const GORRA = {
  id: 502,
  descripcion: 'Gorra',
  precioUnitario: '25.00',
  precioOferta: null,
  fechaInicioOferta: null,
  fechaFinOferta: null,
  stock: 100,
  categoriaId: 3,
  atributosTecnicos: {},
};

const cupon = (c: Partial<CuponMock> = {}): CuponMock => ({
  id: 1,
  empresaId: EMPRESA,
  codigo: 'BIENVENIDA',
  tipo: 'PORCENTAJE',
  valor: '10.00',
  activo: true,
  alcance: 'TODO',
  categoriaIds: [],
  productoIds: [],
  ...c,
});

function armar(opts: {
  productos?: any[];
  variantes?: any[];
  presentacion?: any;
  filasSede?: any[];
} = {}) {
  const productos = opts.productos ?? [POLO, GORRA];
  const variantes = opts.variantes ?? [];
  const todos = [...productos, ...variantes];
  const db = prismaCupones({
    cupones: [cupon()],
    productos: todos.map((p) => ({ id: p.id, empresaId: EMPRESA, categoriaId: 3 })),
    categorias: [{ id: 3, empresaId: EMPRESA }],
  });
  const stock = prismaStockUnaSede();
  if (opts.filasSede) stock.productoStock.findMany = jest.fn().mockResolvedValue(opts.filasSede);
  const cuponFindMany = db.prisma.producto.findMany;
  const prisma: any = Object.assign(db.prisma, stock, {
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
        razonSocial: 'MI TIENDA S.A.C.',
        mpConectado: true,
        couriersTienda: [],
        tiendaStockModo: opts.filasSede ? 'SEDE' : undefined,
        tiendaSedeId: opts.filasSede ? SEDE_PRINCIPAL.id : undefined,
        plan: { tieneTienda: true },
      }),
    },
    productoCodigoBarras: { findFirst: jest.fn().mockResolvedValue(opts.presentacion ?? null) },
    historialEstadoPedido: { create: jest.fn().mockResolvedValue({}) },
  });
  prisma.producto.findFirst = jest.fn(async ({ where }: any) => {
    if (where.productoPadreId !== undefined) {
      return variantes.find((v) => v.id === where.id && v.productoPadreId === where.productoPadreId) ?? null;
    }
    return productos.find((p) => p.id === where.id) ?? null;
  });
  prisma.producto.findMany = jest.fn(async (args: any) => {
    if (args?.select?.categoriasExtra) return cuponFindMany(args);
    const ids: number[] = args?.where?.id?.in ?? [];
    return todos.filter((p) => ids.includes(p.id)).map((p) => ({ porcentajeProvision: 0, ...p }));
  });
  const niubiz = {
    autorizar: jest.fn().mockResolvedValue({ transactionId: 'TX1', descripcion: 'Aprobado' }),
  };
  const mercadoPago = {
    habilitadaParaEmpresa: jest.fn().mockReturnValue(true),
    crearPreferencia: jest.fn().mockResolvedValue({ initPoint: 'https://mp/init' }),
  };
  const noop: any = new Proxy({}, { get: () => jest.fn() });
  const service = new TiendaService(prisma, noop, noop, noop, noop, mercadoPago as any, niubiz as any);
  return { service, prisma, niubiz, mercadoPago };
}

const dto = (d: Record<string, unknown> = {}) =>
  ({
    clienteNombre: 'Cliente',
    clienteTelefono: '999888777',
    tipoEntrega: 'RECOJO',
    medioPago: 'EFECTIVO',
    items: [{ productoId: POLO.id, cantidad: 2 }],
    ...d,
  }) as any;

const creado = (prisma: any) => prisma.pedidoTienda.create.mock.calls[0]?.[0]?.data;
const lineas = (prisma: any) => creado(prisma).items.create as any[];
const conPolo = (cambios: Record<string, unknown>) => [{ ...POLO, ...cambios }, GORRA];

describe('Pedido de tienda · precio de oferta', () => {
  it('oferta vigente: la línea, el subtotal, el IGV y el total salen con la oferta', async () => {
    const { service, prisma } = armar();
    await service.crearPedido(SLUG, dto());
    expect(lineas(prisma)[0]).toMatchObject({ productoId: POLO.id, cantidad: 2, precioUnit: 79.9 });
    expect(lineas(prisma)[0].subtotal).toBeCloseTo(159.8, 6);
    const data = creado(prisma);
    expect(data.subtotal).toBeCloseTo(159.8, 6);
    expect(data.total).toBeCloseTo(159.8, 6);
    expect(data.igv).toBeCloseTo(159.8 - 159.8 / 1.18, 6);
  });

  it('oferta vencida → precio regular (igual que antes)', async () => {
    const { service, prisma } = armar({
      productos: conPolo({ fechaInicioOferta: hace(10 * DIA), fechaFinOferta: hace(DIA) }),
    });
    await service.crearPedido(SLUG, dto());
    expect(lineas(prisma)[0].precioUnit).toBe(100);
    expect(creado(prisma).total).toBe(200);
  });

  it('oferta que vence hace un minuto ya no se cobra (misma comparación que la tienda)', async () => {
    const { service, prisma } = armar({ productos: conPolo({ fechaFinOferta: hace(60_000) }) });
    await service.crearPedido(SLUG, dto());
    expect(lineas(prisma)[0].precioUnit).toBe(100);
  });

  it('oferta que aún no empieza → precio regular', async () => {
    const { service, prisma } = armar({ productos: conPolo({ fechaInicioOferta: en(DIA), fechaFinOferta: null }) });
    await service.crearPedido(SLUG, dto());
    expect(lineas(prisma)[0].precioUnit).toBe(100);
  });

  it('oferta mayor o igual al regular, o en 0, se ignora', async () => {
    for (const precioOferta of ['120.00', '100.00', '0', '-5']) {
      const { service, prisma } = armar({ productos: conPolo({ precioOferta }) });
      await service.crearPedido(SLUG, dto());
      expect(lineas(prisma)[0].precioUnit).toBe(100);
    }
  });

  it('oferta sin fechas → vigente', async () => {
    const { service, prisma } = armar({ productos: conPolo({ fechaInicioOferta: null, fechaFinOferta: null }) });
    await service.crearPedido(SLUG, dto());
    expect(lineas(prisma)[0].precioUnit).toBe(79.9);
  });

  it('sin oferta: idéntico a hoy, y mezclado con uno en oferta cada línea lleva lo suyo', async () => {
    const { service, prisma } = armar();
    await service.crearPedido(
      SLUG,
      dto({ items: [{ productoId: GORRA.id, cantidad: 3 }, { productoId: POLO.id, cantidad: 1 }] }),
    );
    expect(lineas(prisma).map((l) => l.precioUnit)).toEqual([25, 79.9]);
    expect(creado(prisma).total).toBeCloseTo(75 + 79.9, 6);
  });
});

describe('Pedido de tienda · variantes, presentaciones y sede', () => {
  const VARIANTE = (cambios: Record<string, unknown> = {}) => ({
    id: 777,
    productoPadreId: POLO.id,
    descripcion: 'Polo básico — Rojo / M',
    precioUnitario: '100.00',
    precioOferta: null,
    fechaInicioOferta: null,
    fechaFinOferta: null,
    stock: 50,
    atributosTecnicos: {},
    ...cambios,
  });

  it('variante: su propio precio (la tienda no le hereda la oferta del padre)', async () => {
    const { service, prisma } = armar({ variantes: [VARIANTE()] });
    await service.crearPedido(SLUG, dto({ items: [{ productoId: POLO.id, varianteId: 777, cantidad: 1 }] }));
    expect(lineas(prisma)[0]).toMatchObject({ productoId: 777, precioUnit: 100 });
  });

  it('variante con oferta propia: la tienda no la muestra, así que tampoco se cobra', async () => {
    const { service, prisma } = armar({
      variantes: [VARIANTE({ precioUnitario: '110.00', precioOferta: '60.00', fechaFinOferta: en(DIA) })],
    });
    await service.crearPedido(SLUG, dto({ items: [{ productoId: POLO.id, varianteId: 777, cantidad: 2 }] }));
    expect(lineas(prisma)[0].precioUnit).toBe(110);
    expect(creado(prisma).total).toBe(220);
  });

  it('presentación con precio de paquete en un producto en oferta: manda el paquete', async () => {
    const { service, prisma } = armar({
      presentacion: { codigo: 'POLO-X3', alias: 'Pack x3', unidadesPorPaquete: 3, precioPaquete: '210.00' },
    });
    await service.crearPedido(SLUG, dto({ items: [{ productoId: POLO.id, presentacionCodigo: 'POLO-X3', cantidad: 1 }] }));
    expect(lineas(prisma)[0].cantidad).toBe(3);
    expect(creado(prisma).total).toBeCloseTo(210, 6);
  });

  it('presentación sin precio de paquete: regular × unidades, lo que publica la tienda', async () => {
    const { service, prisma } = armar({
      presentacion: { codigo: 'POLO-X3', alias: 'Pack x3', unidadesPorPaquete: 3, precioPaquete: null },
    });
    await service.crearPedido(SLUG, dto({ items: [{ productoId: POLO.id, presentacionCodigo: 'POLO-X3', cantidad: 1 }] }));
    // presentacionesPublicas() publica precioDePresentacion(precioUnitario regular).
    expect(creado(prisma).total).toBeCloseTo(300, 6);
  });

  it('precio de sede: la tienda muestra el general, el pedido también (con su oferta)', async () => {
    const { service, prisma } = armar({
      filasSede: [
        {
          productoId: POLO.id,
          sedeId: SEDE_PRINCIPAL.id,
          stock: 50,
          visibleEnSede: true,
          vendibleEnSede: true,
          precioUnitarioOverride: '90.00',
          precioOfertaOverride: '50.00',
        },
      ],
    });
    await service.crearPedido(SLUG, dto());
    expect(lineas(prisma)[0].precioUnit).toBe(79.9);
  });
});

describe('Pedido de tienda · cupón, tarjeta y nota de venta sobre la oferta', () => {
  it('validar cupón: el 10 % se calcula sobre el precio de oferta', async () => {
    const { service } = armar();
    const r: any = await service.validarCuponPublico(SLUG, {
      codigo: 'bienvenida',
      items: [{ productoId: POLO.id, cantidad: 2 }],
    } as any);
    expect(r).toMatchObject({ valido: true, subtotalElegible: 159.8 });
    expect(r.descuento).toBeCloseTo(15.98, 2);
  });

  it('pedido con cupón: total = oferta − 10 % + envío, y coincide con lo validado', async () => {
    const { service, prisma } = armar();
    const v: any = await service.validarCuponPublico(SLUG, {
      codigo: 'bienvenida',
      items: [{ productoId: POLO.id, cantidad: 2 }],
    } as any);
    await service.crearPedido(SLUG, dto({ cuponCodigo: 'bienvenida', tipoEntrega: 'ENVIO', clienteDireccion: 'Av. 1' }));
    const data = creado(prisma);
    expect(Number(data.descuentoCupon)).toBeCloseTo(v.descuento, 2);
    expect(data.total).toBeCloseTo(159.8 - v.descuento + 10, 2);
  });

  it('tarjeta (Niubiz): se autoriza el total con la oferta', async () => {
    const { service, prisma, niubiz } = armar();
    await service.crearPedido(
      SLUG,
      dto({ medioPago: 'TARJETA', niubizTransactionToken: 'tok', niubizPurchaseNumber: '123' }),
    );
    expect(niubiz.autorizar.mock.calls[0][0].montoSoles).toBeCloseTo(159.8, 6);
    expect(creado(prisma)).toMatchObject({ montoPagado: creado(prisma).total, saldoPendiente: 0 });
  });

  it('Mercado Pago: la preferencia lleva el total con la oferta', async () => {
    const { service, mercadoPago } = armar();
    await service.crearPedido(SLUG, dto({ medioPago: 'MERCADO_PAGO' }));
    expect(mercadoPago.crearPreferencia.mock.calls[0][0].total).toBeCloseTo(159.8, 6);
  });

  it('la nota de venta del pedido sale a precio de oferta y cierra en el total (con y sin cupón)', async () => {
    for (const extra of [{}, { cuponCodigo: 'bienvenida', tipoEntrega: 'ENVIO', clienteDireccion: 'Av. 1' }]) {
      const { service, prisma } = armar();
      await service.crearPedido(
        SLUG,
        dto({ items: [{ productoId: POLO.id, cantidad: 2 }, { productoId: GORRA.id, cantidad: 1 }], ...extra }),
      );
      const data = creado(prisma);
      const nota = lineasDeNotaVenta({ ...data, items: data.items.create });
      const suma = Math.round(nota.reduce((a, l: any) => a + l.cantidad * l.nuevoValorUnitario, 0) * 100) / 100;
      expect(suma).toBeCloseTo(Math.round(data.total * 100) / 100, 2);
      if (!('cuponCodigo' in extra)) expect(nota[0]).toEqual({ productoId: POLO.id, cantidad: 2, nuevoValorUnitario: 79.9 });
    }
  });
});

describe('precio-tienda · regla única', () => {
  const AHORA = new Date('2026-11-12T17:00:00.000Z');
  it('ofertaVigente / precioComprador con fechas como texto ISO (como llegan a la tienda)', () => {
    const p = { precioUnitario: '10', precioOferta: '8', fechaInicioOferta: '2026-11-01T00:00:00.000Z', fechaFinOferta: '2026-11-12T17:00:00.000Z' };
    expect(ofertaVigente(p, AHORA)).toBe(true); // el instante final todavía cuenta
    expect(precioComprador(p, new Date(AHORA.getTime() + 1))).toBe(10);
    expect(precioComprador({ precioUnitario: '10', precioOferta: 'x' }, AHORA)).toBe(10);
    expect(precioComprador({ precioUnitario: null, precioOferta: '5' }, AHORA)).toBe(0);
  });
  it('precioLineaTienda: variante a su precio; producto con su oferta', () => {
    const p = { precioUnitario: '10', precioOferta: '8' };
    expect(precioLineaTienda(p, { esVariante: false }, AHORA)).toBe(8);
    expect(precioLineaTienda(p, { esVariante: true }, AHORA)).toBe(10);
  });
  it('precioEnRango: límites opcionales e inclusivos', () => {
    expect(precioEnRango(8, {})).toBe(true);
    expect(precioEnRango(8, { min: 8, max: 8 })).toBe(true);
    expect(precioEnRango(8, { min: 9 })).toBe(false);
    expect(precioEnRango(8, { max: 7.99 })).toBe(false);
  });
});

it('un producto inexistente sigue rechazándose', async () => {
  const { service } = armar();
  await expect(service.crearPedido(SLUG, dto({ items: [{ productoId: 999, cantidad: 1 }] }))).rejects.toBeInstanceOf(
    BadRequestException,
  );
});

describe('Pedido de tienda · tarjeta nunca cobra más de lo que vio el comprador', () => {
  const tarjeta = (total?: number) =>
    dto({ medioPago: 'TARJETA', niubizTransactionToken: 'tok', niubizPurchaseNumber: '123', ...(total != null ? { total } : {}) });

  it('el navegador mostró menos que el servidor → 400 y la tarjeta no se toca', async () => {
    const { service, prisma, niubiz } = armar();
    await expect(service.crearPedido(SLUG, tarjeta(150))).rejects.toThrow('El total de tu pedido cambió a S/ 159.80');
    expect(niubiz.autorizar).not.toHaveBeenCalled();
    expect(prisma.pedidoTienda.create).not.toHaveBeenCalled();
  });

  it('mismo total (al céntimo) o el navegador mostró más → se cobra el del servidor', async () => {
    for (const visto of [159.8, 159.804, 200]) {
      const { service, niubiz } = armar();
      await service.crearPedido(SLUG, tarjeta(visto));
      expect(niubiz.autorizar.mock.calls[0][0].montoSoles).toBeCloseTo(159.8, 6);
    }
  });

  it('sin total del navegador (clientes viejos) o con efectivo, no cambia nada', async () => {
    const a = armar();
    await a.service.crearPedido(SLUG, tarjeta());
    expect(a.niubiz.autorizar).toHaveBeenCalled();
    const b = armar();
    await b.service.crearPedido(SLUG, dto({ total: 1 }));
    expect(creado(b.prisma).total).toBeCloseTo(159.8, 6);
  });
});
