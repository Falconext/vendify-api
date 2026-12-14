/**
 * Puntos de fidelidad en el pedido de la tienda (tienda/puntos).
 *
 * Canjear es un descuento (baja `total`, como el cupón) y solo con la cuenta
 * del comprador. Fija el canje con mínimo y tope, los puntos que vuelven si el
 * cobro falla o el pedido se cancela, la reactivación y los puntos ganados al
 * entregarse (una sola vez, y se quitan si se cancela después).
 */
import { BadRequestException } from '@nestjs/common';
import { TiendaService } from '../tienda.service';
import { prismaStockUnaSede } from '../stock-tienda.mock';
import { prismaCupones } from '../cupones/cupones-tienda.mock';
import { prismaGiftCards } from '../gift-cards/gift-cards-tienda.mock';
import { prismaPuntos } from './puntos-tienda.mock';
import { PuntosTiendaService } from './puntos-tienda.service';
import {
  evaluarCanje,
  maximoCanjeable,
  motivoReglasInvalidas,
  pedidoEntregado,
  puntosPorCompra,
  reglasDe,
  REGLAS_POR_DEFECTO,
} from './puntos-tienda';

const SLUG = 'mi-tienda';
const EMPRESA = 85;
const CLIENTE = 7;
const PRODUCTO = { id: 501, descripcion: 'Polo', precioUnitario: 50, stock: 100, categoriaId: 3, atributosTecnicos: {} };

const feature = (featureKey: string) => ({ featureKey, enabled: true });
const CON_PUNTOS = {
  tieneTienda: true,
  features: [feature('tienePuntosTienda'), feature('tieneRetencionTienda'), feature('tieneGiftCardsTienda')],
};
const PROGRAMA = { activo: true, puntosPorSol: 1, valorPunto: 0.05, minimoCanje: 100, maxPorcentaje: 50, puntosBienvenida: 0 };

function armar(opts: { saldo?: number; plan?: Record<string, unknown>; programa?: Record<string, unknown> | null } = {}) {
  const db = prismaCupones({ cupones: [], productos: [{ id: PRODUCTO.id, empresaId: EMPRESA, categoriaId: 3 }] });
  const pts = prismaPuntos({
    clientes: [{ id: CLIENTE, empresaId: EMPRESA, puntos: opts.saldo ?? 500 }],
    programa: opts.programa === undefined ? PROGRAMA : opts.programa,
  });
  const gift = prismaGiftCards([{ id: 1, empresaId: EMPRESA, codigo: 'ABCDEFGHJKMNPQRS', saldo: 200 }]);
  const prisma: any = Object.assign(db.prisma, prismaStockUnaSede(), {
    clienteTienda: pts.clienteTienda,
    movimientoPuntosTienda: pts.movimientoPuntosTienda,
    programaPuntosTienda: pts.programaPuntosTienda,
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
        plan: opts.plan ?? CON_PUNTOS,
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
  return { service, prisma, pts, gift, niubiz, pedidos: db.pedidos };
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

const conCuenta = { clienteTiendaId: CLIENTE };
const creado = (prisma: any) => prisma.pedidoTienda.create.mock.calls[0]?.[0]?.data;

describe('Reglas de puntos', () => {
  const r = { ...REGLAS_POR_DEFECTO, activo: true };

  it('gana por cada sol, hacia abajo; apagado no gana', () => {
    expect(puntosPorCompra(r, 99.99)).toBe(99);
    expect(puntosPorCompra({ ...r, puntosPorSol: 2 }, 50)).toBe(100);
    expect(puntosPorCompra({ ...r, activo: false }, 100)).toBe(0);
  });

  it('máximo canjeable: lo que tiene, hasta el tope del pedido y desde el mínimo', () => {
    expect(maximoCanjeable(r, 500, 100)).toEqual({ puntos: 500, descuento: 25 });
    expect(maximoCanjeable(r, 5000, 100)).toEqual({ puntos: 1000, descuento: 50 }); // 50 % de S/ 100
    expect(maximoCanjeable(r, 80, 100)).toEqual({ puntos: 0, descuento: 0 }); // no llega al mínimo
    expect(maximoCanjeable(r, 500, 5)).toEqual({ puntos: 0, descuento: 0 }); // el tope (S/ 2.50) no llega a 100 puntos
  });

  it('evaluarCanje explica por qué no', () => {
    expect(evaluarCanje(r, 0, 500, 100)).toEqual({ ok: true, canje: { puntos: 0, descuento: 0 } });
    expect(evaluarCanje(r, 600, 500, 100)).toMatchObject({ ok: false, motivo: expect.stringMatching(/tantos puntos/) });
    expect(evaluarCanje(r, 50, 500, 100)).toMatchObject({ ok: false, motivo: expect.stringMatching(/desde 100/) });
    expect(evaluarCanje(r, 1200, 5000, 100)).toMatchObject({ ok: false, motivo: expect.stringMatching(/hasta 1000/) });
    expect(evaluarCanje({ ...r, activo: false }, 200, 500, 100)).toMatchObject({ ok: false });
  });

  it('reglas inválidas: no se puede recuperar todo lo gastado', () => {
    expect(motivoReglasInvalidas(r)).toBeNull();
    expect(motivoReglasInvalidas({ ...r, valorPunto: 1 })).toMatch(/recuperaría/);
    expect(motivoReglasInvalidas({ ...r, puntosPorSol: 0 })).toMatch(/puntos por cada sol/);
  });

  it('reglasDe convierte la fila (Decimal como texto) y sin fila da las de por defecto', () => {
    expect(reglasDe(null)).toEqual(REGLAS_POR_DEFECTO);
    expect(reglasDe({ activo: true, puntosPorSol: '2.5', valorPunto: '0.0100', maxPorcentaje: 500 })).toMatchObject({
      puntosPorSol: 2.5,
      valorPunto: 0.01,
      maxPorcentaje: 100,
    });
  });

  it('entregado por cualquiera de sus tres estados; cancelado nunca', () => {
    expect(pedidoEntregado({ estado: 'ENTREGADO' })).toBe(true);
    expect(pedidoEntregado({ estado: 'CONFIRMADO', estadoEntrega: 'ENTREGADO_COMPLETADO' })).toBe(true);
    expect(pedidoEntregado({ estado: 'CONFIRMADO', estadoEnvio: 'ENTREGADO' })).toBe(true);
    expect(pedidoEntregado({ estado: 'CANCELADO', estadoEnvio: 'ENTREGADO' })).toBe(false);
    expect(pedidoEntregado({ estado: 'PENDIENTE', estadoEntrega: 'EN_TRANSITO' })).toBe(false);
  });
});

describe('Pedido con puntos canjeados', () => {
  it('es un descuento: baja el total y el saldo, y el canje queda ligado al pedido', async () => {
    const { service, prisma, pts } = armar();
    await service.crearPedido(SLUG, dto({ puntosCanjear: 200 }), conCuenta);
    expect(creado(prisma)).toMatchObject({ subtotal: 100, total: 90, puntosCanjeados: 200, descuentoPuntos: 10, clienteTiendaId: CLIENTE });
    expect(pts.clientes[0].puntos).toBe(300);
    expect(pts.movimientos).toEqual([expect.objectContaining({ tipo: 'CANJE', puntos: -200, saldoDespues: 300, pedidoId: 1000 })]);
  });

  it('el IGV sale del total con el descuento', async () => {
    const { service, prisma } = armar();
    await service.crearPedido(SLUG, dto({ puntosCanjear: 200 }), conCuenta);
    expect(creado(prisma).igv).toBeCloseTo(90 - 90 / 1.18, 6);
  });

  it('sin sesión no se canjea (y el saldo no se toca)', async () => {
    const { service, pts, pedidos } = armar();
    await expect(service.crearPedido(SLUG, dto({ puntosCanjear: 200 }))).rejects.toThrow(/Inicia sesión/);
    expect(pts.clientes[0].puntos).toBe(500);
    expect(pedidos).toHaveLength(0);
  });

  it.each([
    ['más que su saldo', 600, /tantos puntos/],
    ['menos del mínimo', 50, /desde 100/],
  ])('%s: frena el pedido con su motivo', async (_n, puntos, motivo) => {
    const { service, pedidos } = armar();
    await expect(service.crearPedido(SLUG, dto({ puntosCanjear: puntos }), conCuenta)).rejects.toThrow(motivo);
    expect(pedidos).toHaveLength(0);
  });

  it('tope por pedido (50 % de los productos)', async () => {
    const { service } = armar({ saldo: 5000 });
    await expect(service.crearPedido(SLUG, dto({ puntosCanjear: 1200 }), conCuenta)).rejects.toThrow(/hasta 1000/);
  });

  it('el error lo reconoce el checkout (error: PuntosNoValidos)', async () => {
    const { service } = armar();
    const e = await service.crearPedido(SLUG, dto({ puntosCanjear: 600 }), conCuenta).catch((x) => x);
    expect(e).toBeInstanceOf(BadRequestException);
    expect(e.name).toBe('PuntosNoValidos');
  });

  it.each([
    ['plan sin puntos (solo retención)', { plan: { tieneTienda: true, features: [feature('tieneRetencionTienda')] } }],
    ['plan con puntos pero sin retención', { plan: { tieneTienda: true, features: [feature('tienePuntosTienda')] } }],
    ['programa apagado', { programa: { ...PROGRAMA, activo: false } }],
  ])('%s: no se canjea', async (_n, o) => {
    const { service, pts } = armar(o as any);
    await expect(service.crearPedido(SLUG, dto({ puntosCanjear: 200 }), conCuenta)).rejects.toThrow(/programa de puntos/);
    expect(pts.clientes[0].puntos).toBe(500);
  });

  it('con gift card: la tarjeta paga lo que queda después de los puntos', async () => {
    const { service, prisma } = armar();
    await service.crearPedido(SLUG, dto({ puntosCanjear: 200, medioPago: 'GIFT_CARD', giftCardCodigos: ['ABCDEFGHJKMNPQRS'] }), conCuenta);
    expect(creado(prisma)).toMatchObject({ total: 90, montoGiftCard: 90, medioPago: 'GIFT_CARD', saldoPendiente: 0 });
  });

  it('si el cobro con tarjeta no sale, los puntos vuelven', async () => {
    const { service, pts, pedidos } = armar();
    await expect(
      service.crearPedido(SLUG, dto({ puntosCanjear: 200, medioPago: 'TARJETA' }), conCuenta),
    ).rejects.toThrow('Falta el token de pago con tarjeta');
    expect(pts.clientes[0].puntos).toBe(500);
    expect(pts.movimientos.map((m) => m.tipo)).toEqual(['CANJE', 'DEVOLUCION']);
    expect(pedidos).toHaveLength(0);
  });

  it('si la gift card falla al canjearse, los puntos también vuelven', async () => {
    const { service, pts, gift } = armar();
    gift.cards[0].saldo = 200;
    gift.giftCardTienda.updateMany.mockResolvedValueOnce({ count: 0 }); // otro pedido la gastó
    await expect(
      service.crearPedido(SLUG, dto({ puntosCanjear: 200, medioPago: 'GIFT_CARD', giftCardCodigos: ['ABCDEFGHJKMNPQRS'] }), conCuenta),
    ).rejects.toThrow(/saldo de tu gift card cambió/);
    expect(pts.clientes[0].puntos).toBe(500);
  });

  it('sin canje nada cambia (no se escriben campos de puntos)', async () => {
    const { service, prisma, pts } = armar();
    await service.crearPedido(SLUG, dto(), conCuenta);
    expect(creado(prisma)).not.toHaveProperty('puntosCanjeados');
    expect(creado(prisma)).toMatchObject({ total: 100 });
    expect(pts.movimientos).toHaveLength(0);
  });
});

describe('Puntos al cancelar, reactivar y entregar', () => {
  async function pedidoConCanje(opts: Parameters<typeof armar>[0] = {}) {
    const ctx = armar(opts);
    await ctx.service.crearPedido(SLUG, dto({ puntosCanjear: 200 }), conCuenta);
    const pedido: any = ctx.pedidos[0];
    pedido.empresaId = EMPRESA;
    pedido.puntosGanados = 0;
    ctx.prisma.pedidoTienda.findFirst = jest.fn(async () => ({ ...pedido }));
    ctx.prisma.pedidoTienda.findUnique = jest.fn(async () => ({ ...pedido }));
    ctx.prisma.pedidoTienda.update = jest.fn(async ({ data }: any) => Object.assign(pedido, data));
    ctx.prisma.pedidoTienda.updateMany = jest.fn(async ({ where, data }: any) => {
      if (where.puntosGanados !== undefined && pedido.puntosGanados !== where.puntosGanados) return { count: 0 };
      Object.assign(pedido, data);
      return { count: 1 };
    });
    const puntos = new PuntosTiendaService(ctx.prisma);
    return { ...ctx, pedido, puntos };
  }

  it('cancelar devuelve los canjeados una sola vez', async () => {
    const { service, pts, pedido } = await pedidoConCanje();
    await service.actualizarEstadoPedido(EMPRESA, pedido.id, { estado: 'CANCELADO' } as any);
    expect(pts.clientes[0].puntos).toBe(500);
    await service.actualizarEstadoPedido(EMPRESA, pedido.id, { estado: 'CANCELADO' } as any);
    expect(pts.clientes[0].puntos).toBe(500);
    expect(pts.movimientos.map((m) => m.tipo)).toEqual(['CANJE', 'DEVOLUCION']);
  });

  it('reactivar vuelve a descontarlos; sin puntos no se reactiva', async () => {
    const { service, pts, pedido } = await pedidoConCanje();
    await service.actualizarEstadoPedido(EMPRESA, pedido.id, { estado: 'CANCELADO' } as any);
    await service.actualizarEstadoPedido(EMPRESA, pedido.id, { estado: 'PENDIENTE' } as any);
    expect(pts.clientes[0].puntos).toBe(300);
    await service.actualizarEstadoPedido(EMPRESA, pedido.id, { estado: 'CANCELADO' } as any);
    pts.clientes[0].puntos = 150; // gastó en otra compra
    await expect(service.actualizarEstadoPedido(EMPRESA, pedido.id, { estado: 'PENDIENTE' } as any)).rejects.toThrow(
      /ya no tiene los 200 puntos/,
    );
    expect(pts.clientes[0].puntos).toBe(150);
  });

  it('entregado: gana por lo que pagó por los productos, una sola vez', async () => {
    const { pts, pedido, puntos } = await pedidoConCanje();
    pedido.estado = 'ENTREGADO';
    expect(await puntos.otorgarPorPedido(pedido.id)).toBe(90); // S/ 90 tras el descuento
    expect(await puntos.otorgarPorPedido(pedido.id)).toBe(0);
    expect(pts.clientes[0].puntos).toBe(390);
    expect(pedido.puntosGanados).toBe(90);
  });

  it('no entregado, invitado o sin la función: no gana', async () => {
    const { pedido, puntos } = await pedidoConCanje();
    expect(await puntos.otorgarPorPedido(pedido.id)).toBe(0); // sigue pendiente
    pedido.estado = 'ENTREGADO';
    pedido.clienteTiendaId = null;
    expect(await puntos.otorgarPorPedido(pedido.id)).toBe(0);
  });

  it('cancelar un pedido entregado quita lo ganado (sin dejar el saldo en negativo)', async () => {
    const { service, pts, pedido, puntos } = await pedidoConCanje();
    pedido.estado = 'ENTREGADO';
    await puntos.otorgarPorPedido(pedido.id);
    pts.clientes[0].puntos = 40; // ya gastó casi todo
    await service.actualizarEstadoPedido(EMPRESA, pedido.id, { estado: 'CANCELADO' } as any);
    // Vuelven los 200 canjeados y se quitan los 90 ganados (240 − 90).
    expect(pts.clientes[0].puntos).toBe(150);
    expect(pedido.puntosGanados).toBe(0);
  });

  it('cambiar el estado a entregado desde el panel da los puntos', async () => {
    const { service, pts, pedido } = await pedidoConCanje();
    await service.actualizarEstadoPedido(EMPRESA, pedido.id, { estado: 'ENTREGADO' } as any);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    expect(pts.clientes[0].puntos).toBe(390);
  });
});

describe('Puntos de bienvenida', () => {
  const armarServicio = (programa: Record<string, unknown> | null, plan = CON_PUNTOS) => {
    const pts = prismaPuntos({ clientes: [{ id: CLIENTE, empresaId: EMPRESA, puntos: 0 }], programa });
    const prisma: any = {
      ...pts,
      empresa: { findUnique: jest.fn().mockResolvedValue({ plan }) },
      $transaction: (fn: any) => fn(prisma),
    };
    return { puntos: new PuntosTiendaService(prisma), pts };
  };

  it('se dan una sola vez por cuenta', async () => {
    const { puntos, pts } = armarServicio({ ...PROGRAMA, puntosBienvenida: 50 });
    await puntos.darBienvenida(EMPRESA, CLIENTE);
    await puntos.darBienvenida(EMPRESA, CLIENTE);
    expect(pts.clientes[0].puntos).toBe(50);
    expect(pts.movimientos).toEqual([expect.objectContaining({ tipo: 'BIENVENIDA', puntos: 50, saldoDespues: 50 })]);
  });

  it.each([
    ['sin puntos de bienvenida', { ...PROGRAMA, puntosBienvenida: 0 }],
    ['programa apagado', { ...PROGRAMA, activo: false, puntosBienvenida: 50 }],
  ])('%s: no regala nada', async (_n, programa) => {
    const { puntos, pts } = armarServicio(programa);
    await puntos.darBienvenida(EMPRESA, CLIENTE);
    expect(pts.clientes[0].puntos).toBe(0);
  });
});
