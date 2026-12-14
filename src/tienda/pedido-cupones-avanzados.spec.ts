/**
 * Crear un pedido de la tienda con DOS cupones y con "monto fijo por pedido".
 *
 * Fija: los dos cupones quedan en `cuponIds` / `cuponesAplicados` (y el
 * primero en `cuponId`), sus filas se bloquean en orden de id, los usos del
 * segundo cupón también cuentan, un par que no se combina frena el pedido,
 * y el monto por pedido queda en descuentoPromociones sin tocar las líneas.
 */
import { CuponNoValidoException } from './cupones/cupones-tienda.service';
import { TiendaService } from './tienda.service';
import { prismaStockUnaSede } from './stock-tienda.mock';
import { prismaCupones, type CuponMock, type PedidoMock } from './cupones/cupones-tienda.mock';
import type { PromocionParaEvaluar } from './promociones/promocion-tienda';
import { codigosDelPedido } from './tienda.service';
import { planConFunciones } from './funciones-tienda.mock';

const SLUG = 'mi-tienda';
const EMPRESA = 85;

const PRODUCTOS: Record<number, any> = {
  501: { id: 501, descripcion: 'Polo', precioUnitario: 40, stock: 100, categoriaId: 3, productoPadreId: null },
  502: { id: 502, descripcion: 'Gorra', precioUnitario: 15, stock: 100, categoriaId: 4, productoPadreId: null },
  503: { id: 503, descripcion: 'Polo talla M', precioUnitario: 40, stock: 100, categoriaId: null, productoPadreId: 501 },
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
  /** Plan de la tienda; por defecto con todas las funciones vendibles. */
  plan?: Record<string, unknown>;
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
        plan: opts.plan ?? planConFunciones(),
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

const cupon = (c: Partial<CuponMock> = {}): CuponMock => ({
  id: 11,
  empresaId: EMPRESA,
  codigo: 'DESC10',
  tipo: 'PORCENTAJE',
  valor: 10,
  activo: true,
  alcance: 'TODO',
  categoriaIds: [],
  productoIds: [],
  ...c,
});
const envioGratis = (c: Partial<CuponMock> = {}) =>
  cupon({ id: 7, codigo: 'ENVIOGRATIS', tipo: 'ENVIO_GRATIS', valor: 0, combinaConCupones: true, ...c });

const conEnvio = (d: Record<string, unknown> = {}) =>
  dto({ tipoEntrega: 'ENVIO', clienteDireccion: 'Av. Siempre Viva 123', ...d });

describe('codigosDelPedido', () => {
  it('normaliza, quita vacíos y repetidos y respeta el máximo de 2', () => {
    expect(codigosDelPedido([' desc10 ', 'DESC10', '', 'envio', 'otro'], null)).toEqual(['DESC10', 'ENVIO']);
    expect(codigosDelPedido(undefined, ' bienvenida ')).toEqual(['BIENVENIDA']);
    expect(codigosDelPedido([], 'uno')).toEqual(['UNO']);
    expect(codigosDelPedido(null, null)).toEqual([]);
  });
});

describe('Pedido de tienda · dos cupones', () => {
  it('descuento + envío gratis: guarda ambos, el envío en 0 y bloquea las filas en orden de id', async () => {
    const { service, prisma, bloqueos } = armarConBloqueos({ cupones: [cupon(), envioGratis()] });
    await service.crearPedido(SLUG, conEnvio({ cuponCodigos: ['desc10', 'envioGratis'] }));
    const data = creado(prisma);
    expect(data).toMatchObject({
      subtotal: 80,
      costoEnvio: 0,
      descuentoCupon: 8,
      total: 72,
      cuponId: 11,
      cuponCodigo: 'DESC10 + ENVIOGRATIS',
      cuponIds: [11, 7],
      cuponesAplicados: [
        { cuponId: 11, codigo: 'DESC10', tipo: 'PORCENTAJE', descuento: 8, envioGratis: false },
        { cuponId: 7, codigo: 'ENVIOGRATIS', tipo: 'ENVIO_GRATIS', descuento: 0, envioGratis: true },
      ],
    });
    expect(bloqueos()).toEqual([7, 11]);
  });

  it('el par que no se combina frena el pedido con el motivo, sin crearlo', async () => {
    const otro = cupon({ id: 12, codigo: 'MENOS5', tipo: 'MONTO_FIJO', valor: 5 });
    const { service, prisma } = armar({ cupones: [cupon(), otro] });
    await expect(service.crearPedido(SLUG, dto({ cuponCodigos: ['DESC10', 'MENOS5'] }))).rejects.toThrow(
      new CuponNoValidoException('El cupón MENOS5 no se puede combinar con DESC10'),
    );
    expect(prisma.pedidoTienda.create).not.toHaveBeenCalled();
  });

  it('los usos del segundo cupón cuentan aunque haya ido como segundo en otro pedido', async () => {
    const { service, prisma } = armar({
      cupones: [cupon(), envioGratis({ usosMaximos: 1 })],
      pedidos: [{ id: 1, empresaId: EMPRESA, cuponId: 11, cuponIds: [11, 7], clienteTelefono: '911' }],
    });
    await expect(service.crearPedido(SLUG, conEnvio({ cuponCodigos: ['DESC10', 'ENVIOGRATIS'] }))).rejects.toThrow(
      'Este cupón ya se agotó',
    );
    expect(prisma.pedidoTienda.create).not.toHaveBeenCalled();
  });

  it('`cuponCodigo` de siempre sigue funcionando y llena también cuponIds', async () => {
    const { service, prisma } = armar({ cupones: [cupon()] });
    await service.crearPedido(SLUG, dto({ cuponCodigo: 'desc10' }));
    expect(creado(prisma)).toMatchObject({ cuponId: 11, cuponCodigo: 'DESC10', cuponIds: [11], descuentoCupon: 8, total: 72 });
  });

  it('cotizar el carrito con dos códigos devuelve cada cupón (sin ids)', async () => {
    const { service } = armar({ cupones: [cupon(), envioGratis()] });
    const r: any = await service.cotizarCarritoPublico(SLUG, {
      items: [{ productoId: 501, cantidad: 2 }],
      cuponCodigos: ['ENVIOGRATIS', 'DESC10'],
      tipoEntrega: 'ENVIO',
    } as any);
    expect(r).toMatchObject({ subtotal: 80, descuentoCupon: 8, costoEnvio: 0, total: 72 });
    expect(r.cupones).toEqual([
      { codigo: 'ENVIOGRATIS', valido: true, aplicado: true, tipo: 'ENVIO_GRATIS', descuento: 0, envioGratis: true },
      { codigo: 'DESC10', valido: true, aplicado: true, tipo: 'PORCENTAJE', descuento: 8, envioGratis: false },
    ]);
  });

  it('validar un segundo código: se evalúa junto al que ya está y, si choca, el que no vale es el nuevo', async () => {
    const otro = cupon({ id: 12, codigo: 'MENOS5', tipo: 'MONTO_FIJO', valor: 5 });
    const { service } = armar({ cupones: [cupon(), otro, envioGratis()] });
    const items = [{ productoId: 501, cantidad: 2 }];
    const ok: any = await service.validarCuponPublico(SLUG, { codigo: 'enviogratis', codigosPrevios: ['DESC10'], items, tipoEntrega: 'ENVIO' } as any);
    expect(ok).toMatchObject({ valido: true, aplicado: true, envioGratis: true, descuentoCupon: 8 });
    const choca: any = await service.validarCuponPublico(SLUG, { codigo: 'menos5', codigosPrevios: ['DESC10'], items } as any);
    expect(choca).toMatchObject({ valido: false, motivo: 'El cupón MENOS5 no se puede combinar con DESC10', codigo: 'MENOS5' });
    expect(choca.cupones[0]).toMatchObject({ codigo: 'DESC10', aplicado: true });
  });

  it('un tercer código: "hasta 2 cupones por pedido"', async () => {
    const { service } = armar({ cupones: [cupon(), envioGratis()] });
    const r: any = await service.validarCuponPublico(SLUG, {
      codigo: 'OTRO',
      codigosPrevios: ['DESC10', 'ENVIOGRATIS'],
      items: [{ productoId: 501, cantidad: 1 }],
    } as any);
    expect(r).toMatchObject({ valido: false, motivo: 'Puedes usar hasta 2 cupones por pedido' });
  });
});

describe('Pedido de tienda · monto fijo por pedido', () => {
  const porPedido = (p: Partial<PromoMock> = {}) =>
    promo({ nombre: 'S/ 20 desde S/ 150', tipo: 'AUTOMATICO_MONTO_PEDIDO', valor: 20, montoMinimo: 150, alcance: 'TODO', productoIds: [], ...p });

  it('va en descuentoPromociones y en el desglose, sin tocar las líneas', async () => {
    const p = porPedido();
    const { service, prisma } = armar({ promos: [p] });
    await service.crearPedido(SLUG, dto({ items: [{ productoId: 501, cantidad: 4 }] }));
    const data = creado(prisma);
    expect(data).toMatchObject({ subtotal: 160, descuentoPromociones: 20, total: 140, promocionIds: [p.id] });
    expect(data.items.create[0].descuentoPromocion).toBeUndefined();
    expect(data.promocionesAplicadas).toEqual([
      expect.objectContaining({ promocionId: p.id, tipo: 'AUTOMATICO_MONTO_PEDIDO', descuento: 20, lineas: [] }),
    ]);
  });

  it('bajo el mínimo no aplica: el pedido es el de siempre', async () => {
    const { service, prisma } = armar({ promos: [porPedido()] });
    await service.crearPedido(SLUG, dto({ items: [{ productoId: 501, cantidad: 3 }] }));
    expect(creado(prisma)).toMatchObject({ subtotal: 120, total: 120 });
    expect(creado(prisma).descuentoPromociones).toBeUndefined();
  });

  it('con un cupón combinable: monto por pedido + cupón sobre los productos', async () => {
    const { service, prisma } = armar({ promos: [porPedido({ combinableConCupon: true })], cupones: [cupon()] });
    await service.crearPedido(SLUG, dto({ items: [{ productoId: 501, cantidad: 4 }], cuponCodigos: ['DESC10'] }));
    // 160 − 20 (pedido) − 16 (10 % de las líneas) = 124.
    expect(creado(prisma)).toMatchObject({ descuentoPromociones: 20, descuentoCupon: 16, total: 124 });
  });
});

/** Igual que `armar`, exponiendo el orden de los FOR UPDATE de cupones. */
function armarConBloqueos(opts: Parameters<typeof armar>[0]) {
  const ctx = armar(opts);
  const bloqueos: number[] = [];
  const original = ctx.prisma.$queryRaw.getMockImplementation();
  ctx.prisma.$queryRaw.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    if (strings.join('?').includes('"CuponTienda" WHERE "id" = ? FOR UPDATE')) bloqueos.push(Number(values[0]));
    return original!(strings, ...values);
  });
  return { ...ctx, bloqueos: () => bloqueos };
}

/**
 * Funciones vendibles APAGADAS (funciones-tienda.ts): así se despliega en
 * todos los planes. El cupón simple sigue igual que siempre; promos, segundo
 * cupón y códigos de lote no existen para esa tienda.
 */
describe('Pedido de tienda · plan sin funciones vendibles', () => {
  const SIN_NADA = { tieneTienda: true };
  const dosPorUno = () => promo({ nombre: '2x1 polos', productoIds: [501] });
  const codigoDeLote = () =>
    cupon({ id: 30, codigo: 'LOTE-AB12', cuponPadreId: 29 });
  const padreLote = () => cupon({ id: 29, codigo: 'LOTE-PADRE', esLote: true });

  it('la promo activa NO se aplica al pedido ni a la cotización', async () => {
    const { service, prisma } = armar({ plan: SIN_NADA, promos: [dosPorUno()] });
    await service.crearPedido(SLUG, dto());
    const data = creado(prisma);
    expect(data).toMatchObject({ subtotal: 80, total: 80 });
    expect(data.descuentoPromociones).toBeUndefined();
    expect(data.promocionIds).toBeUndefined();
    expect(prisma.promocionTienda.findMany).not.toHaveBeenCalled();
    const r: any = await service.cotizarCarritoPublico(SLUG, { items: [{ productoId: 501, cantidad: 2 }] } as any);
    expect(r).toMatchObject({ subtotal: 80, descuentoPromociones: 0, total: 80, promociones: [], avisos: [] });
  });

  it('las insignias públicas salen vacías (la tienda no se rompe)', async () => {
    const { service, prisma } = armar({ plan: SIN_NADA, promos: [dosPorUno()] });
    await expect(service.promocionesPublicas(SLUG)).resolves.toEqual([]);
    expect(prisma.promocionTienda.findMany).not.toHaveBeenCalled();
  });

  it('cupón v1 simple: funciona exactamente igual que antes', async () => {
    const { service, prisma } = armar({ plan: SIN_NADA, cupones: [cupon()] });
    const v: any = await service.validarCuponPublico(SLUG, { codigo: 'desc10', items: [{ productoId: 501, cantidad: 2 }] } as any);
    expect(v).toMatchObject({ valido: true, aplicado: true, codigo: 'DESC10', descuento: 8 });
    await service.crearPedido(SLUG, dto({ cuponCodigo: 'desc10' }));
    expect(creado(prisma)).toMatchObject({ cuponId: 11, cuponCodigo: 'DESC10', cuponIds: [11], descuentoCupon: 8, total: 72 });
  });

  it('un segundo cupón: "Cupón no válido" al validarlo y el pedido no se crea', async () => {
    const { service, prisma } = armar({ plan: SIN_NADA, cupones: [cupon(), envioGratis()] });
    const items = [{ productoId: 501, cantidad: 2 }];
    const v: any = await service.validarCuponPublico(SLUG, { codigo: 'enviogratis', codigosPrevios: ['DESC10'], items, tipoEntrega: 'ENVIO' } as any);
    expect(v).toMatchObject({ valido: false, motivo: 'Cupón no válido', aplicado: false });
    await expect(service.crearPedido(SLUG, conEnvio({ cuponCodigos: ['DESC10', 'ENVIOGRATIS'] }))).rejects.toThrow('Cupón no válido');
    expect(prisma.pedidoTienda.create).not.toHaveBeenCalled();
    // Cotizar con dos códigos: el primero vale, el segundo no.
    const r: any = await service.cotizarCarritoPublico(SLUG, { items, cuponCodigos: ['DESC10', 'ENVIOGRATIS'], tipoEntrega: 'ENVIO' } as any);
    expect(r.cupones).toEqual([
      expect.objectContaining({ codigo: 'DESC10', valido: true }),
      expect.objectContaining({ codigo: 'ENVIOGRATIS', valido: false, motivo: 'Cupón no válido' }),
    ]);
  });

  it('un código de lote: "Cupón no válido" (con la función, el mismo código vale)', async () => {
    const sin = armar({ plan: SIN_NADA, cupones: [padreLote(), codigoDeLote()] });
    const items = [{ productoId: 501, cantidad: 2 }];
    await expect(sin.service.validarCuponPublico(SLUG, { codigo: 'lote-ab12', items } as any)).resolves.toMatchObject({
      valido: false,
      motivo: 'Cupón no válido',
    });
    await expect(sin.service.crearPedido(SLUG, dto({ cuponCodigo: 'LOTE-AB12' }))).rejects.toBeInstanceOf(CuponNoValidoException);

    const con = armar({ plan: planConFunciones(['cuponesAvanzados']), cupones: [padreLote(), codigoDeLote()] });
    await expect(con.service.validarCuponPublico(SLUG, { codigo: 'lote-ab12', items } as any)).resolves.toMatchObject({
      valido: true,
      descuento: 8,
    });
  });

  it('solo cupones avanzados: dos cupones sí, la promo no', async () => {
    const { service, prisma } = armar({
      plan: planConFunciones(['cuponesAvanzados']),
      promos: [dosPorUno()],
      cupones: [cupon(), envioGratis()],
    });
    await service.crearPedido(SLUG, conEnvio({ cuponCodigos: ['DESC10', 'ENVIOGRATIS'] }));
    const data = creado(prisma);
    expect(data).toMatchObject({ subtotal: 80, costoEnvio: 0, descuentoCupon: 8, total: 72, cuponIds: [11, 7] });
    expect(data.descuentoPromociones).toBeUndefined();
  });

  it('solo promociones: la promo sí, el segundo cupón no', async () => {
    const { service, prisma } = armar({ plan: planConFunciones(['promociones']), promos: [dosPorUno()] });
    await service.crearPedido(SLUG, dto());
    expect(creado(prisma)).toMatchObject({ subtotal: 80, descuentoPromociones: 40, total: 40 });
  });

  it('encender la función en el plan surte efecto en el siguiente pedido (sin caché)', async () => {
    const ctx = armar({ plan: SIN_NADA, promos: [dosPorUno()] });
    const r1: any = await ctx.service.cotizarCarritoPublico(SLUG, { items: [{ productoId: 501, cantidad: 2 }] } as any);
    expect(r1.total).toBe(80);
    const empresa = await ctx.prisma.empresa.findUnique();
    ctx.prisma.empresa.findUnique.mockResolvedValue({ ...empresa, plan: planConFunciones(['promociones']) });
    const r2: any = await ctx.service.cotizarCarritoPublico(SLUG, { items: [{ productoId: 501, cantidad: 2 }] } as any);
    expect(r2).toMatchObject({ descuentoPromociones: 40, total: 40 });
  });
});
