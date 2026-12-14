/**
 * Gift cards vendidas en la tienda online (fase 2): quedan por pagar y no se
 * pueden usar hasta que el negocio confirma; al confirmar se envían al
 * destinatario (WhatsApp) y se avisa al comprador.
 */
import { GiftCardsTiendaService } from './gift-cards-tienda.service';
import { configVentaDe, motivoMontoVenta, motivoNoUsable } from './gift-card-tienda';

const EMPRESA = 85;
const CON_GIFT = { plan: { tieneTienda: true, features: [{ featureKey: 'tieneGiftCardsTienda', enabled: true }] } };

describe('Reglas de venta', () => {
  it('una gift card por pagar no se puede usar', () => {
    expect(motivoNoUsable({ id: 1, codigo: 'X', saldo: 50, activo: true, pendientePago: true }, new Date())).toMatch(/falta confirmar su pago/);
    expect(motivoNoUsable({ id: 1, codigo: 'X', saldo: 50, activo: true, pendientePago: false }, new Date())).toBeNull();
  });

  it('montos: los ofrecidos, o libre dentro del rango', () => {
    const c = configVentaDe({ activo: true, montos: [100, 50, 50], montoLibre: true, montoMin: 20, montoMax: 500 });
    expect(c.montos).toEqual([50, 100]);
    expect(motivoMontoVenta(c, 50)).toBeNull();
    expect(motivoMontoVenta(c, 75)).toBeNull();
    expect(motivoMontoVenta(c, 10)).toMatch(/S\/ 20 a S\/ 500/);
    expect(motivoMontoVenta(c, 75.5)).toMatch(/enteros/);
    expect(motivoMontoVenta({ ...c, montoLibre: false }, 75)).toMatch(/montos de la tienda/);
  });
});

function armar(opts: { config?: any; plan?: any } = {}) {
  const cards: any[] = [];
  const movimientos: any[] = [];
  const prisma: any = {
    empresa: { findUnique: jest.fn(async () => opts.plan ?? CON_GIFT) },
    configVentaGiftCardTienda: { findUnique: jest.fn(async () => (opts.config === undefined ? { activo: true, montos: [50, 100], montoLibre: true, montoMin: 20, montoMax: 500 } : opts.config)) },
    giftCardTienda: {
      create: jest.fn(async ({ data }: any) => {
        const { movimientos: _m, ...d } = data;
        const c = { id: cards.length + 1, activo: true, fechaVence: null, ...d };
        cards.push(c);
        return { id: c.id, codigo: c.codigo };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const c = cards.find((x) => x.id === where.id && x.pendientePago === where.pendientePago && x.activo === where.activo);
        if (!c) return { count: 0 };
        Object.assign(c, data);
        return { count: 1 };
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => cards.find((c) => c.id === where.id)),
      findUnique: jest.fn(async ({ where }: any) => cards.find((c) => c.id === where.id) ?? null),
      findFirst: jest.fn(async ({ where }: any) => {
        const c = cards.find((x) => x.id === where.id);
        return c
          ? { ...c, saldo: c.saldo, montoInicial: c.montoInicial, empresa: { nombreComercial: 'Mi Tienda', slugTienda: 'mi-tienda', brand: 'krezka' }, movimientos: [] }
          : null;
      }),
    },
    movimientoGiftCard: { create: jest.fn(async ({ data }: any) => movimientos.push(data)) },
    pedidoTienda: { findMany: jest.fn(async () => []) },
  };
  const whatsapp = { enviarTexto: jest.fn(async () => ({ success: true })) };
  const notificaciones = { notificarAdminsEmpresa: jest.fn(async () => undefined) };
  const service = new GiftCardsTiendaService(prisma, whatsapp as any, notificaciones as any);
  return { service, cards, whatsapp, notificaciones };
}

const compra = (d: Record<string, unknown> = {}) =>
  ({ monto: 100, compradorNombre: 'Luis Pérez', compradorCelular: '987 111 222', medioPago: 'YAPE', destinatarioNombre: 'Ana', destinatarioCelular: '987333444', mensaje: 'Feliz cumple', ...d }) as any;

describe('Comprar en la tienda', () => {
  it('queda por pagar, sin mostrar el código, y avisa al negocio', async () => {
    const { service, cards, notificaciones } = armar();
    const r = await service.comprarPublica(EMPRESA, compra());
    expect(r).toEqual({ id: 1, referencia: expect.stringMatching(/^•••• /), monto: 100 });
    expect(cards[0]).toMatchObject({ pendientePago: true, origen: 'TIENDA', compradorCelular: '987111222', medioPagoCompra: 'YAPE', saldo: 100 });
    expect(notificaciones.notificarAdminsEmpresa).toHaveBeenCalledWith(expect.objectContaining({ empresaId: EMPRESA, mensaje: expect.stringContaining('Luis Pérez') }));
  });

  it.each([
    ['monto fuera de rango', compra({ monto: 5 }), /S\/ 20 a S\/ 500/],
    ['sin cómo hacerla llegar', compra({ destinatarioCelular: '', destinatarioEmail: '' }), /celular o el correo/],
    ['celular del comprador incompleto', compra({ compradorCelular: '123' }), /9 dígitos/],
  ])('%s: rechazado', async (_n, dto, motivo) => {
    const { service, cards } = armar();
    await expect(service.comprarPublica(EMPRESA, dto)).rejects.toThrow(motivo);
    expect(cards).toHaveLength(0);
  });

  it('venta apagada o plan sin gift cards: no se vende', async () => {
    await expect(armar({ config: { activo: false } }).service.comprarPublica(EMPRESA, compra())).rejects.toThrow(/no vende gift cards/);
    await expect(armar({ plan: { plan: { tieneTienda: true } } }).service.comprarPublica(EMPRESA, compra())).rejects.toThrow(/no vende gift cards/);
  });
});

describe('Confirmar el pago', () => {
  it('la activa y la envía al destinatario; avisa al comprador; solo una vez', async () => {
    const { service, cards, whatsapp } = armar();
    await service.comprarPublica(EMPRESA, compra());
    const r = await service.confirmarPago(EMPRESA, 1, 9);
    expect(cards[0].pendientePago).toBe(false);
    expect(r.entregas).toEqual({ whatsapp: true, correo: false });
    expect(whatsapp.enviarTexto).toHaveBeenCalledWith('987333444', expect.stringContaining('Ana'), EMPRESA);
    expect(whatsapp.enviarTexto).toHaveBeenCalledWith('987111222', expect.stringContaining('Confirmamos tu pago'), EMPRESA);
    await expect(service.confirmarPago(EMPRESA, 1, 9)).rejects.toThrow(/no está esperando pago/);
  });
});
