/**
 * Crear un pedido de la tienda con promociones (tienda/promociones).
 *
 * Las promos se aplican SIEMPRE en el servidor, aunque el checkout no las
 * haya mostrado; el desglose queda en el pedido (por línea y en JSON) y los
 * usos máximos se cuidan con el mismo bloqueo que los cupones. Sin promos
 * activas el pedido es idéntico al de siempre.
 */
import { TiendaService } from './tienda.service';
import { prismaStockUnaSede } from './stock-tienda.mock';
import { prismaCupones, type CuponMock, type PedidoMock } from './cupones/cupones-tienda.mock';
import type { PromocionParaEvaluar } from './promociones/promocion-tienda';
import { planConFunciones } from './funciones-tienda.mock';

const SLUG = 'mi-tienda';
const EMPRESA = 85;

const PRODUCTOS: Record<number, any> = {
  501: { id: 501, descripcion: 'Polo', precioUnitario: 40, stock: 100, categoriaId: 3, productoPadreId: null },
  502: { id: 502, descripcion: 'Gorra', precioUnitario: 15, stock: 100, categoriaId: 4, productoPadreId: null },
  503: { id: 503, descripcion: 'Polo talla M', precioUnitario: 40, stock: 100, categoriaId: null, productoPadreId: 501 },
  // Polera a S/ 100 en oferta a S/ 70 (vigente) y casaca con la oferta vencida.
  504: {
    id: 504, descripcion: 'Polera', precioUnitario: 100, precioOferta: 70, stock: 100, categoriaId: 3, productoPadreId: null,
    fechaInicioOferta: new Date(Date.now() - 86_400_000), fechaFinOferta: new Date(Date.now() + 86_400_000),
  },
  505: {
    id: 505, descripcion: 'Casaca', precioUnitario: 100, precioOferta: 70, stock: 100, categoriaId: 3, productoPadreId: null,
    fechaInicioOferta: null, fechaFinOferta: new Date(Date.now() - 1000),
  },
};

type PromoMock = PromocionParaEvaluar & { empresaId: number };
let sig = 1;
const promo = (p: Partial<PromoMock> = {}): PromoMock => ({
  id: sig++,
  empresaId: EMPRESA,
  nombre: '2x1 polos',
  tipo: 'COMPRA_X_LLEVA_Y',
  activo: true,
  prioridad: 0,
  fechaInicio: null,
  fechaFin: null,
  valor: 0,
  montoMinimo: null,
  usosMaximos: null,
  combinableConCupon: false,
  alcance: 'PRODUCTOS',
  categoriaIds: [],
  productoIds: [501],
  cantidadCompra: 1,
  cantidadLleva: 1,
  llevaIgualCompra: true,
  llevaAlcance: 'TODO',
  llevaCategoriaIds: [],
  llevaProductoIds: [],
  beneficio: 'GRATIS',
  maxAplicaciones: null,
  ...p,
});

type PedidoConPromos = PedidoMock & { promocionIds?: number[] };

function armar(opts: {
  promos?: PromoMock[];
  cupones?: CuponMock[];
  pedidos?: PedidoConPromos[];
  pedidoConcurrente?: PedidoConPromos;
} = {}) {
  const promos = opts.promos ?? [];
  const db = prismaCupones({
    cupones: opts.cupones ?? [],
    pedidos: opts.pedidos,
    productos: Object.values(PRODUCTOS).map((p) => ({
      id: p.id,
      empresaId: EMPRESA,
      categoriaId: p.categoriaId,
      productoPadreId: p.productoPadreId,
    })),
    categorias: [{ id: 3, empresaId: EMPRESA }, { id: 4, empresaId: EMPRESA }],
  });
  const stock = prismaStockUnaSede();
  const categoriasFindMany = db.prisma.producto.findMany;
  const conteoCupones = db.prisma.pedidoTienda.count;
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
        mpConectado: true,
        couriersTienda: [],
        plan: planConFunciones(),
      }),
    },
    productoCodigoBarras: { findFirst: jest.fn().mockResolvedValue(null) },
    historialEstadoPedido: { create: jest.fn().mockResolvedValue({}) },
    promocionTienda: {
      findMany: jest.fn(async ({ where }: any) =>
        promos.filter(
          (p) =>
            p.empresaId === where.empresaId &&
            (where.activo == null || p.activo === where.activo) &&
            (!where.id?.in || where.id.in.includes(p.id)) &&
            (where.usosMaximos?.not !== null || p.usosMaximos != null),
        ),
      ),
      findFirst: jest.fn(async ({ where }: any) => promos.find((p) => p.id === where.id && p.empresaId === where.empresaId) ?? null),
    },
  });
  prisma.pedidoTienda.count = jest.fn(async (args: any) => {
    const has = args?.where?.promocionIds?.has;
    if (has == null) return conteoCupones(args);
    return db.pedidos.filter(
      (p: any) => p.empresaId === args.where.empresaId && (p.estado ?? 'PENDIENTE') !== 'CANCELADO' && (p.promocionIds ?? []).includes(has),
    ).length;
  });
  prisma.producto.findFirst = jest.fn(({ where }: any) => {
    const p = PRODUCTOS[where.id];
    if (!p) return Promise.resolve(null);
    if (where.productoPadreId !== undefined) return Promise.resolve(p.productoPadreId === where.productoPadreId ? p : null);
    return Promise.resolve(p);
  });
  prisma.producto.findMany = jest.fn(async (args: any) => {
    if (args?.select?.categoriasExtra) return categoriasFindMany(args);
    const ids: number[] = args?.where?.id?.in ?? [];
    return ids.filter((id) => PRODUCTOS[id]).map((id) => ({ porcentajeProvision: 0, atributosTecnicos: {}, ...PRODUCTOS[id] }));
  });
  const transaccionOriginal = prisma.$transaction;
  prisma.$transaction = jest.fn(async (fn: any) => {
    if (opts.pedidoConcurrente) db.pedidos.push(opts.pedidoConcurrente);
    return transaccionOriginal(fn);
  });
  const niubiz = { autorizar: jest.fn().mockResolvedValue({ transactionId: 'TX1', descripcion: 'Aprobado' }) };
  const mercadoPago = {
    habilitadaParaEmpresa: jest.fn().mockReturnValue(true),
    crearPreferencia: jest.fn().mockResolvedValue({ initPoint: 'https://mp/init' }),
  };
  const noop: any = new Proxy({}, { get: () => jest.fn() });
  const service = new TiendaService(prisma, noop, noop, noop, noop, mercadoPago as any, niubiz as any);
  return { service, prisma, pedidos: db.pedidos, niubiz, mercadoPago };
}

const dto = (d: Record<string, unknown> = {}) =>
  ({
    clienteNombre: 'Cliente',
    clienteTelefono: '999888777',
    tipoEntrega: 'RECOJO',
    medioPago: 'EFECTIVO',
    items: [{ productoId: 501, cantidad: 2 }],
    ...d,
  }) as any;

const creado = (prisma: any) => prisma.pedidoTienda.create.mock.calls[0]?.[0]?.data;

describe('Pedido de tienda · sin promociones activas', () => {
  it('el pedido es idéntico al de siempre: sin campos nuevos ni transacción', async () => {
    const { service, prisma } = armar({ promos: [promo({ activo: false })] });
    await service.crearPedido(SLUG, dto());
    const data = creado(prisma);
    expect(data).toMatchObject({ subtotal: 80, total: 80 });
    expect(data.descuentoPromociones).toBeUndefined();
    expect(data.promocionesAplicadas).toBeUndefined();
    expect(data.promocionIds).toBeUndefined();
    expect(data.items.create[0].descuentoPromocion).toBeUndefined();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('Pedido de tienda · con promociones', () => {
  it('2x1: guarda el descuento en la línea, el desglose y el total', async () => {
    const p = promo();
    const { service, prisma } = armar({ promos: [p] });
    await service.crearPedido(SLUG, dto({ items: [{ productoId: 501, cantidad: 3 }] }));
    const data = creado(prisma);
    expect(data).toMatchObject({ subtotal: 120, descuentoPromociones: 40, total: 80, promocionIds: [p.id] });
    expect(data.igv).toBeCloseTo(80 - 80 / 1.18, 6);
    expect(data.items.create[0]).toMatchObject({ cantidad: 3, precioUnit: 40, subtotal: 120, descuentoPromocion: 40 });
    expect(data.promocionesAplicadas).toEqual([
      expect.objectContaining({
        promocionId: p.id,
        nombre: '2x1 polos',
        etiqueta: '2x1',
        descuento: 40,
        aplicaciones: 1,
        lineas: [{ indice: 0, productoId: 501, unidades: 1, descuento: 40 }],
      }),
    ]);
    // Sin usos máximos no hace falta bloquear nada.
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('se aplica aunque el navegador no la haya pedido ni mandado su total', async () => {
    const { service, prisma } = armar({ promos: [promo()] });
    await service.crearPedido(SLUG, dto({ total: 80 + 999 }));
    expect(creado(prisma).total).toBe(40);
  });

  it('variantes: talla M + el polo padre arman el 2x1 por el producto padre', async () => {
    const { service, prisma } = armar({ promos: [promo()] });
    await service.crearPedido(SLUG, dto({ items: [{ productoId: 501, cantidad: 1 }, { productoId: 501, varianteId: 503, cantidad: 1 }] }));
    expect(creado(prisma)).toMatchObject({ descuentoPromociones: 40, total: 40 });
  });

  it('regalo con otro producto: el descuento cae en la línea del regalo', async () => {
    const regalo = promo({ nombre: 'Gorra de regalo', llevaIgualCompra: false, llevaAlcance: 'PRODUCTOS', llevaProductoIds: [502] });
    const { service, prisma } = armar({ promos: [regalo] });
    await service.crearPedido(SLUG, dto({ items: [{ productoId: 501, cantidad: 1 }, { productoId: 502, cantidad: 1 }] }));
    const data = creado(prisma);
    expect(data.items.create[0].descuentoPromocion).toBeUndefined();
    expect(data.items.create[1].descuentoPromocion).toBe(15);
    expect(data.total).toBe(40);
  });

  it('automático por categoría (las categorías salen del servidor)', async () => {
    const auto = promo({ nombre: '-10% gorras', tipo: 'AUTOMATICO_PORCENTAJE', valor: 10, alcance: 'CATEGORIAS', categoriaIds: [4], productoIds: [] });
    const { service, prisma } = armar({ promos: [auto] });
    await service.crearPedido(SLUG, dto({ items: [{ productoId: 501, cantidad: 1 }, { productoId: 502, cantidad: 2 }] }));
    expect(creado(prisma)).toMatchObject({ descuentoPromociones: 3, total: 67 });
  });

});

describe('Pedido de tienda · promos y cupón', () => {
  const cupon = (c: Partial<CuponMock> = {}): CuponMock => ({
    id: 1, empresaId: EMPRESA, codigo: 'DIEZ', tipo: 'PORCENTAJE', valor: '10.00', activo: true, alcance: 'TODO', ...c,
  });

  it('combinable: se aplican los dos y el cupón va sobre lo rebajado', async () => {
    const { service, prisma } = armar({ promos: [promo({ combinableConCupon: true })], cupones: [cupon()] });
    await service.crearPedido(SLUG, dto({ cuponCodigo: 'diez' }));
    expect(creado(prisma)).toMatchObject({ descuentoPromociones: 40, descuentoCupon: 4, total: 36, cuponId: 1 });
  });

  it('no combinable y la promo ahorra más: el pedido sale sin cupón (no gasta su uso)', async () => {
    const { service, prisma } = armar({ promos: [promo()], cupones: [cupon()] });
    await service.crearPedido(SLUG, dto({ cuponCodigo: 'DIEZ' }));
    const data = creado(prisma);
    expect(data).toMatchObject({ descuentoPromociones: 40, total: 40 });
    expect(data.cuponId).toBeUndefined();
  });

  it('no combinable y el cupón ahorra más: cupón sin la promo', async () => {
    const { service, prisma } = armar({ promos: [promo()], cupones: [cupon({ tipo: 'MONTO_FIJO', valor: 60 })] });
    await service.crearPedido(SLUG, dto({ cuponCodigo: 'DIEZ', items: [{ productoId: 501, cantidad: 2 }, { productoId: 502, cantidad: 2 }] }));
    const data = creado(prisma);
    expect(data).toMatchObject({ descuentoCupon: 60, total: 50, cuponId: 1 });
    expect(data.descuentoPromociones).toBeUndefined();
  });

  it('cupón inválido sigue rechazando aunque haya promos', async () => {
    const { service, prisma } = armar({ promos: [promo()], cupones: [cupon({ activo: false })] });
    await expect(service.crearPedido(SLUG, dto({ cuponCodigo: 'DIEZ' }))).rejects.toMatchObject({ name: 'CuponNoValido' });
    expect(prisma.pedidoTienda.create).not.toHaveBeenCalled();
  });
});

describe('Pedido de tienda · usos máximos de la promo', () => {
  it('con tope: bloquea la fila y recuenta dentro de la transacción', async () => {
    const p = promo({ usosMaximos: 5 });
    const { service, prisma } = armar({ promos: [p] });
    await service.crearPedido(SLUG, dto());
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    const sql = prisma.$queryRaw.mock.calls.map((c: any) => c[0].join('?')).join(' | ');
    expect(sql).toContain('"PromocionTienda"');
    expect(sql).toContain('FOR UPDATE');
    expect(creado(prisma).promocionIds).toEqual([p.id]);
  });

  it('agotada antes de cotizar: el pedido sale a precio normal', async () => {
    const p = promo({ usosMaximos: 1 });
    const { service, prisma } = armar({ promos: [p], pedidos: [{ empresaId: EMPRESA, clienteTelefono: '911', promocionIds: [p.id] }] });
    await service.crearPedido(SLUG, dto());
    expect(creado(prisma)).toMatchObject({ total: 80 });
  });

  it('un pedido cancelado devuelve su uso', async () => {
    const p = promo({ usosMaximos: 1 });
    const { service, prisma } = armar({
      promos: [p],
      pedidos: [{ empresaId: EMPRESA, clienteTelefono: '911', estado: 'CANCELADO', promocionIds: [p.id] }],
    });
    await service.crearPedido(SLUG, dto());
    expect(creado(prisma)).toMatchObject({ total: 40 });
  });

  it('carrera: otro pedido se llevó el último uso → 400 PromocionNoDisponible y no se crea', async () => {
    const p = promo({ usosMaximos: 1 });
    const { service, prisma } = armar({
      promos: [p],
      pedidoConcurrente: { empresaId: EMPRESA, clienteTelefono: '911', promocionIds: [p.id] },
    });
    await expect(service.crearPedido(SLUG, dto())).rejects.toMatchObject({ name: 'PromocionNoDisponible' });
    expect(prisma.pedidoTienda.create).not.toHaveBeenCalled();
  });

});

describe('Cotizar carrito (endpoint público)', () => {
  it('devuelve el desglose, el total y el aviso de "agrega 1 más"', async () => {
    const p = promo();
    const { service, prisma } = armar({ promos: [p] });
    const r = await service.cotizarCarritoPublico(SLUG, { items: [{ productoId: 501, cantidad: 3 }] } as any);
    expect(r).toMatchObject({
      subtotal: 120,
      descuentoPromociones: 40,
      total: 80,
      cupon: null,
      promociones: [{ id: p.id, etiqueta: '2x1', descuento: 40, lineas: [{ indice: 0, unidades: 1, descuento: 40 }] }],
    });
    expect(r.avisos[0].mensaje).toMatch(/Agrega 1 más y llévatelo gratis/);
    expect(prisma.pedidoTienda.create).not.toHaveBeenCalled();
  });

  it('con cupón no combinable explica qué se eligió', async () => {
    const { service } = armar({
      promos: [promo()],
      cupones: [{ id: 1, empresaId: EMPRESA, codigo: 'DIEZ', tipo: 'PORCENTAJE', valor: 10, activo: true, alcance: 'TODO' }],
    });
    const r = await service.cotizarCarritoPublico(SLUG, { items: [{ productoId: 501, cantidad: 2 }], cuponCodigo: 'DIEZ' } as any);
    expect(r.cupon).toMatchObject({ valido: true, aplicado: false, descuento: 0 });
    expect(r.cupon?.mensaje).toMatch(/mantuvimos la promoción/);
    expect(r.total).toBe(40);
  });
});

describe('Promos y cupones sobre el precio de OFERTA (el que ve el comprador)', () => {
  const cupon = (c: Partial<CuponMock> = {}): CuponMock => ({
    id: 1, empresaId: EMPRESA, codigo: 'DIEZ', tipo: 'PORCENTAJE', valor: '10.00', activo: true, alcance: 'TODO', ...c,
  });

  it('2x1: el regalo vale la oferta (S/ 70), no el regular', async () => {
    const { service, prisma } = armar({ promos: [promo({ productoIds: [504] })] });
    await service.crearPedido(SLUG, dto({ items: [{ productoId: 504, cantidad: 3 }] }));
    const data = creado(prisma);
    expect(data).toMatchObject({ subtotal: 210, descuentoPromociones: 70, total: 140 });
    expect(data.items.create[0]).toMatchObject({ precioUnit: 70, subtotal: 210, descuentoPromocion: 70 });
  });

  it('% automático sobre la oferta; con la oferta vencida, sobre el regular', async () => {
    const auto = promo({ nombre: '-10%', tipo: 'AUTOMATICO_PORCENTAJE', valor: 10, alcance: 'TODO', productoIds: [] });
    const a = armar({ promos: [auto] });
    await a.service.crearPedido(SLUG, dto({ items: [{ productoId: 504, cantidad: 2 }] }));
    expect(creado(a.prisma)).toMatchObject({ subtotal: 140, descuentoPromociones: 14, total: 126 });
    const b = armar({ promos: [auto] });
    await b.service.crearPedido(SLUG, dto({ items: [{ productoId: 505, cantidad: 2 }] }));
    expect(creado(b.prisma)).toMatchObject({ subtotal: 200, descuentoPromociones: 20, total: 180 });
  });

  it('monto por pedido: el mínimo se mide con la oferta (S/ 140 no llega a S/ 150)', async () => {
    const porPedido = promo({ nombre: 'S/ 20 desde S/ 150', tipo: 'AUTOMATICO_MONTO_PEDIDO', valor: 20, montoMinimo: 150, alcance: 'TODO', productoIds: [] });
    const { service, prisma } = armar({ promos: [porPedido] });
    await service.crearPedido(SLUG, dto({ items: [{ productoId: 504, cantidad: 2 }] }));
    const data = creado(prisma);
    expect(data).toMatchObject({ subtotal: 140, total: 140 });
    expect(data.descuentoPromociones).toBeUndefined();
  });

  it('promo combinable + cupón: el cupón va sobre la oferta ya rebajada', async () => {
    const { service, prisma } = armar({ promos: [promo({ productoIds: [504], combinableConCupon: true })], cupones: [cupon()] });
    await service.crearPedido(SLUG, dto({ items: [{ productoId: 504, cantidad: 2 }], cuponCodigo: 'DIEZ' }));
    expect(creado(prisma)).toMatchObject({ subtotal: 140, descuentoPromociones: 70, descuentoCupon: 7, total: 63, cuponId: 1 });
  });

  it('cotizar el carrito da lo mismo que después cobra el pedido', async () => {
    const promos = [promo({ productoIds: [504], combinableConCupon: true })];
    const items = [{ productoId: 504, cantidad: 3 }, { productoId: 501, cantidad: 1 }];
    const c = armar({ promos, cupones: [cupon()] });
    const r = await c.service.cotizarCarritoPublico(SLUG, { items, cuponCodigos: ['DIEZ'] } as any);
    const p = armar({ promos, cupones: [cupon()] });
    await p.service.crearPedido(SLUG, dto({ items, cuponCodigos: ['DIEZ'] }));
    const data = creado(p.prisma);
    expect(r).toMatchObject({ subtotal: 250, descuentoPromociones: 70, total: data.total });
    expect(data).toMatchObject({ subtotal: 250, descuentoPromociones: 70, descuentoCupon: 18, total: 162 });
  });
});
