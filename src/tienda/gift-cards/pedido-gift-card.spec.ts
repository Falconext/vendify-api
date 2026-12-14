/**
 * Pedido de la tienda pagado con gift card (tienda/gift-cards).
 *
 * La gift card es un medio de pago: el total del pedido no baja, baja lo que
 * cobran la tarjeta o Mercado Pago. Fija el reparto entre tarjetas, el pago
 * completo sin otro medio, el saldo que vuelve si el cobro falla o el pedido
 * se cancela, la reactivación sin saldo y la carrera por el mismo saldo.
 */
import { BadRequestException } from '@nestjs/common';
import { TiendaService } from '../tienda.service';
import { prismaStockUnaSede } from '../stock-tienda.mock';
import { prismaCupones } from '../cupones/cupones-tienda.mock';
import { prismaGiftCards, type GiftCardMock } from './gift-cards-tienda.mock';

const SLUG = 'mi-tienda';
const EMPRESA = 85;
const PRODUCTO = { id: 501, descripcion: 'Polo', precioUnitario: 50, stock: 100, categoriaId: 3, atributosTecnicos: {} };

const CON_GIFT_CARDS = { tieneTienda: true, features: [{ featureKey: 'tieneGiftCardsTienda', enabled: true }] };

const card = (c: Partial<GiftCardMock> = {}): GiftCardMock => ({
  id: 1,
  empresaId: EMPRESA,
  codigo: 'ABCDEFGHJKMNPQRS',
  saldo: 40,
  ...c,
});

function armar(opts: { cards?: GiftCardMock[]; plan?: Record<string, unknown> } = {}) {
  const db = prismaCupones({ cupones: [], productos: [{ id: PRODUCTO.id, empresaId: EMPRESA, categoriaId: 3 }] });
  const gift = prismaGiftCards(opts.cards ?? [card()]);
  const prisma: any = Object.assign(db.prisma, prismaStockUnaSede(), {
    giftCardTienda: gift.giftCardTienda,
    movimientoGiftCard: gift.movimientoGiftCard,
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
        mpConectado: true,
        couriersTienda: [],
        plan: opts.plan ?? CON_GIFT_CARDS,
      }),
    },
    productoCodigoBarras: { findFirst: jest.fn().mockResolvedValue(null) },
    historialEstadoPedido: { create: jest.fn().mockResolvedValue({}) },
  });
  prisma.producto.findFirst = jest.fn(({ where }: any) => Promise.resolve(where.productoPadreId !== undefined ? null : PRODUCTO));
  prisma.producto.findMany = jest.fn(async (args: any) =>
    (args?.where?.id?.in ?? []).includes(PRODUCTO.id) ? [{ porcentajeProvision: 0, ...PRODUCTO }] : [],
  );
  const niubiz = { autorizar: jest.fn().mockResolvedValue({ transactionId: 'TX1', descripcion: 'Aprobado' }) };
  const mercadoPago = {
    habilitadaParaEmpresa: jest.fn().mockReturnValue(true),
    crearPreferencia: jest.fn().mockResolvedValue({ initPoint: 'https://mp/init' }),
  };
  const noop: any = new Proxy({}, { get: () => jest.fn() });
  const service = new TiendaService(prisma, noop, noop, noop, noop, mercadoPago as any, niubiz as any);
  return { service, prisma, gift, niubiz, mercadoPago, pedidos: db.pedidos };
}

const dto = (d: Record<string, unknown> = {}) =>
  ({
    clienteNombre: 'Cliente',
    clienteTelefono: '999888777',
    tipoEntrega: 'RECOJO',
    medioPago: 'YAPE',
    items: [{ productoId: PRODUCTO.id, cantidad: 2 }],
    ...d,
  }) as any;

const creado = (prisma: any) => prisma.pedidoTienda.create.mock.calls[0]?.[0]?.data;

describe('Pedido con gift card', () => {
  it('paga parte: el total no cambia, lo pagado entra en montoPagado y el saldo baja', async () => {
    const { service, prisma, gift } = armar();
    await service.crearPedido(SLUG, dto({ giftCardCodigos: ['abcd-efgh-jkmn-pqrs'] }));
    expect(creado(prisma)).toMatchObject({
      total: 100,
      montoGiftCard: 40,
      montoPagado: 40,
      saldoPendiente: 60,
      medioPago: 'YAPE',
      giftCardsAplicadas: [{ giftCardId: 1, codigo: 'PQRS', monto: 40 }],
    });
    expect(gift.cards[0].saldo).toBe(0);
    expect(gift.movimientos).toEqual([expect.objectContaining({ tipo: 'CANJE', monto: -40, saldoDespues: 0, pedidoId: 1000 })]);
  });

  it('cubre todo: medio GIFT_CARD, nada por cobrar y le queda el resto del saldo', async () => {
    const { service, prisma, gift, mercadoPago } = armar({ cards: [card({ saldo: 150 })] });
    await service.crearPedido(SLUG, dto({ medioPago: 'MERCADO_PAGO', giftCardCodigos: ['ABCDEFGHJKMNPQRS'] }));
    expect(creado(prisma)).toMatchObject({ total: 100, montoGiftCard: 100, montoPagado: 100, saldoPendiente: 0, medioPago: 'GIFT_CARD' });
    expect(mercadoPago.crearPreferencia).not.toHaveBeenCalled();
    expect(gift.cards[0].saldo).toBe(50);
  });

  it('dos tarjetas: se usan en orden y la segunda solo lo que falta', async () => {
    const { service, prisma, gift } = armar({
      cards: [card({ id: 1, codigo: 'AAAAAAAAAAAAAAAA', saldo: 70 }), card({ id: 2, codigo: 'BBBBBBBBBBBBBBBB', saldo: 70 })],
    });
    await service.crearPedido(SLUG, dto({ medioPago: 'GIFT_CARD', giftCardCodigos: ['AAAAAAAAAAAAAAAA', 'BBBBBBBBBBBBBBBB'] }));
    expect(creado(prisma).giftCardsAplicadas).toEqual([
      { giftCardId: 1, codigo: 'AAAA', monto: 70 },
      { giftCardId: 2, codigo: 'BBBB', monto: 30 },
    ]);
    expect(gift.cards.map((c) => c.saldo)).toEqual([0, 40]);
  });

  it('si el cobro con tarjeta no sale, el saldo vuelve a la gift card', async () => {
    const { service, gift, pedidos } = armar();
    await expect(
      service.crearPedido(SLUG, dto({ medioPago: 'TARJETA', giftCardCodigos: ['ABCDEFGHJKMNPQRS'] })),
    ).rejects.toThrow('Falta el token de pago con tarjeta');
    expect(gift.cards[0].saldo).toBe(40);
    expect(gift.movimientos.map((m) => m.tipo)).toEqual(['CANJE', 'DEVOLUCION']);
    expect(pedidos).toHaveLength(0);
  });

  it('GIFT_CARD sin saldo suficiente: pide elegir cómo pagar el resto', async () => {
    const { service, gift } = armar();
    await expect(service.crearPedido(SLUG, dto({ medioPago: 'GIFT_CARD', giftCardCodigos: ['ABCDEFGHJKMNPQRS'] }))).rejects.toThrow(
      /no cubre todo/,
    );
    expect(gift.cards[0].saldo).toBe(40);
  });

  it.each([
    ['no existe', [card()], ['ZZZZZZZZZZZZZZZZ'], /no existe/],
    ['vencida', [card({ fechaVence: new Date('2020-01-01') })], ['ABCDEFGHJKMNPQRS'], /venció/],
    ['desactivada', [card({ activo: false })], ['ABCDEFGHJKMNPQRS'], /desactivada/],
    ['sin saldo', [card({ saldo: 0 })], ['ABCDEFGHJKMNPQRS'], /sin saldo|no tiene saldo/],
    ['de otra tienda', [card({ empresaId: 99 })], ['ABCDEFGHJKMNPQRS'], /no existe/],
  ])('%s: frena el pedido con su motivo', async (_n, cards, codigos, motivo) => {
    const { service, pedidos } = armar({ cards });
    await expect(service.crearPedido(SLUG, dto({ giftCardCodigos: codigos }))).rejects.toThrow(motivo);
    expect(pedidos).toHaveLength(0);
  });

  it('plan sin la función: no se aceptan gift cards', async () => {
    const { service } = armar({ plan: { tieneTienda: true } });
    await expect(service.crearPedido(SLUG, dto({ giftCardCodigos: ['ABCDEFGHJKMNPQRS'] }))).rejects.toThrow(/no acepta gift cards/);
  });

  it('otro pedido gastó el saldo entre la validación y el canje: no se cobra de menos', async () => {
    const { service, gift, prisma, pedidos } = armar();
    const findMany = gift.giftCardTienda.findMany.getMockImplementation()!;
    gift.giftCardTienda.findMany.mockImplementationOnce(async (args: any) => {
      const r = await findMany(args);
      const copia = r.map((c: any) => ({ ...c }));
      gift.cards[0].saldo = 10; // la otra compra se llevó 30
      return copia;
    });
    await expect(service.crearPedido(SLUG, dto({ giftCardCodigos: ['ABCDEFGHJKMNPQRS'] }))).rejects.toThrow(/saldo de tu gift card cambió/);
    expect(gift.cards[0].saldo).toBe(10);
    expect(pedidos).toHaveLength(0);
    expect(prisma.pedidoTienda.create).not.toHaveBeenCalled();
  });

  it('sin gift card nada cambia (montoGiftCard no se escribe)', async () => {
    const { service, prisma } = armar();
    await service.crearPedido(SLUG, dto());
    expect(creado(prisma)).not.toHaveProperty('montoGiftCard');
    expect(creado(prisma)).toMatchObject({ total: 100, montoPagado: 0, medioPago: 'YAPE' });
  });
});

describe('Cancelar y reactivar un pedido pagado con gift card', () => {
  async function pedidoPagado() {
    const ctx = armar({ cards: [card({ saldo: 150 })] });
    await ctx.service.crearPedido(SLUG, dto({ medioPago: 'GIFT_CARD', giftCardCodigos: ['ABCDEFGHJKMNPQRS'] }));
    const pedido = ctx.pedidos[0];
    ctx.prisma.pedidoTienda.findFirst = jest.fn(async () => ({ ...pedido }));
    ctx.prisma.pedidoTienda.update = jest.fn(async ({ data }: any) => Object.assign(pedido, data));
    return { ...ctx, pedido };
  }

  it('cancelar devuelve el saldo una sola vez', async () => {
    const { service, gift, pedido } = await pedidoPagado();
    expect(gift.cards[0].saldo).toBe(50);
    await service.actualizarEstadoPedido(EMPRESA, pedido.id, { estado: 'CANCELADO' } as any);
    expect(gift.cards[0].saldo).toBe(150);
    // Un segundo "cancelar" (p. ej. editar notas de un pedido ya cancelado) no devuelve otra vez.
    await service.actualizarEstadoPedido(EMPRESA, pedido.id, { estado: 'CANCELADO' } as any);
    expect(gift.cards[0].saldo).toBe(150);
    expect(gift.movimientos.map((m) => m.tipo)).toEqual(['CANJE', 'DEVOLUCION']);
  });

  it('reactivar vuelve a cobrar de la tarjeta', async () => {
    const { service, gift, pedido } = await pedidoPagado();
    await service.actualizarEstadoPedido(EMPRESA, pedido.id, { estado: 'CANCELADO' } as any);
    await service.actualizarEstadoPedido(EMPRESA, pedido.id, { estado: 'PENDIENTE' } as any);
    expect(gift.cards[0].saldo).toBe(50);
  });

  it('reactivar sin saldo suficiente no se permite', async () => {
    const { service, gift, pedido } = await pedidoPagado();
    await service.actualizarEstadoPedido(EMPRESA, pedido.id, { estado: 'CANCELADO' } as any);
    gift.cards[0].saldo = 20; // lo gastó en otra compra
    await expect(service.actualizarEstadoPedido(EMPRESA, pedido.id, { estado: 'PENDIENTE' } as any)).rejects.toThrow(
      /ya no tiene S\/ 100.00 de saldo/,
    );
    expect(gift.cards[0].saldo).toBe(20);
  });
});
