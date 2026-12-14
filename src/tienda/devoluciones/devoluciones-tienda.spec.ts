/**
 * Devoluciones y cambios de la tienda (tienda/devoluciones).
 *
 * Fija qué se puede devolver (lo pagado por unidad con los descuentos, lo que
 * no está ya pedido), quién puede pedirla (su cuenta o el celular del pedido),
 * el plazo desde la entrega, el flujo de estados y la resolución: saldo a
 * favor como gift card y el stock que vuelve una sola vez.
 */
import { DevolucionesTiendaService } from './devoluciones-tienda.service';
import {
  armarItems,
  devolvibles,
  diasRestantes,
  generarCodigoDevolucion,
  montoDe,
  politicaDe,
  puedePasar,
} from './devolucion-tienda';

const EMPRESA = 85;
const DIA = 86_400_000;
const AHORA = new Date('2026-11-20T15:00:00Z');

describe('Reglas de devolución', () => {
  const pedido = {
    total: 140, // 100 + 60 − 30 de cupón + 10 de envío
    costoEnvio: 10,
    items: [
      { id: 1, productoId: 11, cantidad: 2, subtotal: 100, descripcion: 'Polo' },
      { id: 2, productoId: 12, cantidad: 1, subtotal: 60, descuentoPromocion: 0, descripcion: 'Gorra' },
    ],
  };

  it('lo pagado por unidad reparte el cupón en proporción y deja fuera el envío', () => {
    const d = devolvibles(pedido, []);
    // Pagó 130 de 160 en productos → factor 0.8125.
    expect(d.map((x) => x.montoUnitario)).toEqual([40.63, 48.75]);
    expect(d.map((x) => x.disponible)).toEqual([2, 1]);
  });

  it('lo ya pedido no se vuelve a pedir; lo rechazado sí', () => {
    const previas = [
      { estado: 'SOLICITADA', items: [{ itemPedidoId: 1, cantidad: 1 }] },
      { estado: 'RECHAZADA', items: [{ itemPedidoId: 2, cantidad: 1 }] },
    ];
    expect(devolvibles(pedido, previas).map((x) => x.disponible)).toEqual([1, 1]);
  });

  it('armarItems: junta repetidos y explica el exceso', () => {
    const d = devolvibles(pedido, []);
    const ok = armarItems([{ itemPedidoId: 1, cantidad: 1 }, { itemPedidoId: 1, cantidad: 1 }], d);
    expect(ok).toMatchObject({ ok: true, items: [{ itemPedidoId: 1, cantidad: 2, montoUnitario: 40.63 }] });
    expect(montoDe((ok as any).items)).toBe(81.26);
    expect(armarItems([{ itemPedidoId: 1, cantidad: 3 }], d)).toMatchObject({ ok: false, motivo: expect.stringMatching(/hasta 2/) });
    expect(armarItems([{ itemPedidoId: 9, cantidad: 1 }], d)).toMatchObject({ ok: false, motivo: expect.stringMatching(/no está/) });
    expect(armarItems([], d)).toMatchObject({ ok: false });
  });

  it('días restantes desde la entrega', () => {
    expect(diasRestantes(new Date(AHORA.getTime() - 2 * DIA), 7, AHORA)).toBe(5);
    expect(diasRestantes(new Date(AHORA.getTime() - 60_000), 7, AHORA)).toBe(7); // recién entregado
    expect(diasRestantes(new Date(AHORA.getTime() - 7 * DIA + 60_000), 7, AHORA)).toBe(1); // último minuto
    expect(diasRestantes(new Date(AHORA.getTime() - 8 * DIA), 7, AHORA)).toBeLessThan(0);
  });

  it('estados: rechazada y resuelta son finales', () => {
    expect(puedePasar('SOLICITADA', 'APROBADA')).toBe(true);
    expect(puedePasar('SOLICITADA', 'RESUELTA')).toBe(false);
    expect(puedePasar('APROBADA', 'RESUELTA')).toBe(true);
    expect(puedePasar('RECHAZADA', 'APROBADA')).toBe(false);
    expect(puedePasar('RESUELTA', 'RECIBIDA')).toBe(false);
  });

  it('política por defecto apagada; días acotados', () => {
    expect(politicaDe(null)).toMatchObject({ activo: false, diasParaPedir: 7 });
    expect(politicaDe({ activo: true, diasParaPedir: 999 } as any).diasParaPedir).toBe(365);
  });

  it('código DV- con 6 caracteres sin confundibles', () => {
    expect(generarCodigoDevolucion(() => 0)).toBe('DV-AAAAAA');
    expect(generarCodigoDevolucion((n) => n - 1)).toBe('DV-999999');
  });
});

// ─── Servicio ────────────────────────────────────────────────────────────────

const CON_DEVOLUCIONES = {
  plan: { tieneTienda: true, features: [{ featureKey: 'tieneDevolucionesTienda', enabled: true }, { featureKey: 'tieneGiftCardsTienda', enabled: true }] },
};

function armar(opts: { pedido?: Record<string, unknown>; politica?: Record<string, unknown> | null; entregadoHace?: number; plan?: any } = {}) {
  const pedido = {
    id: 50,
    empresaId: EMPRESA,
    codigoSeguimiento: 'PT-1',
    estado: 'ENTREGADO',
    estadoEntrega: 'ENTREGADO_COMPLETADO',
    estadoEnvio: 'NO_APLICA',
    total: 100,
    costoEnvio: 0,
    clienteNombre: 'Ana Pérez',
    clienteTelefono: '+51 987 654 321',
    clienteTiendaId: 7,
    sedeId: 3,
    comprobanteId: null,
    creadoEn: new Date(AHORA.getTime() - 10 * DIA),
    actualizadoEn: AHORA,
    items: [
      { id: 1, productoId: 11, cantidad: 2, subtotal: 100, descuentoPromocion: 0, esCombo: false, producto: { descripcion: 'Polo' } },
    ],
    ...opts.pedido,
  };
  const devoluciones: any[] = [];
  const movimientosKardex: any[] = [];
  const prisma: any = {
    pedidoTienda: { findFirst: jest.fn(async () => pedido) },
    empresa: { findUnique: jest.fn(async () => opts.plan ?? CON_DEVOLUCIONES) },
    configDevolucionesTienda: {
      findUnique: jest.fn(async () => (opts.politica === undefined ? { activo: true, diasParaPedir: 7 } : opts.politica)),
    },
    historialEstadoPedido: {
      findFirst: jest.fn(async () => ({ creadoEn: new Date(AHORA.getTime() - (opts.entregadoHace ?? 2) * DIA) })),
    },
    devolucionTienda: {
      findMany: jest.fn(async () => devoluciones),
      create: jest.fn(async ({ data }: any) => {
        const d = { id: devoluciones.length + 1, estado: 'SOLICITADA', stockReingresado: false, montoResuelto: null, giftCardId: null, creadoEn: AHORA, ...data };
        devoluciones.push(d);
        return d;
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        const d = devoluciones.find((x) => x.id === where.id);
        return d ? { ...d, pedido } : null;
      }),
      update: jest.fn(async ({ where, data }: any) => Object.assign(devoluciones.find((x) => x.id === where.id), data)),
    },
    itemPedidoTienda: { findMany: jest.fn(async () => []) },
    sede: { findFirst: jest.fn(async () => ({ id: 1 })) },
    comprobante: { findFirst: jest.fn(async () => null) },
    giftCardTienda: { findFirst: jest.fn(async () => null) },
  };
  const s3 = { uploadImage: jest.fn(async (_b: any, key: string) => `https://s3/${key}.webp`) };
  const whatsapp = { enviarTexto: jest.fn(async () => ({ success: true })) };
  const kardex = { registrarMovimiento: jest.fn(async (m: any) => movimientosKardex.push(m)) };
  const service = new DevolucionesTiendaService(prisma, s3 as any, whatsapp as any, kardex as any);
  const giftCards = { crear: jest.fn(async () => ({ id: 77, codigo: 'ABCD-EFGH-JKMN-PQRS' })) };
  (service as any).giftCardsInstancia = giftCards;
  return { service, prisma, devoluciones, movimientosKardex, s3, whatsapp, giftCards, pedido };
}

const solicitud = (d: Record<string, unknown> = {}) =>
  ({ tipo: 'DEVOLUCION', motivo: 'TALLA', celular: '987654321', items: [{ itemPedidoId: 1, cantidad: 1 }], ...d }) as any;

describe('Pedir una devolución', () => {
  it('con el celular del pedido: crea la solicitud con lo que pagó y sube las fotos', async () => {
    const { service, devoluciones, s3 } = armar();
    const r = await service.solicitar('t', 'pt-1', solicitud(), [{ buffer: Buffer.from('x'), mimetype: 'image/jpeg' } as any], null, AHORA);
    expect(r).toMatchObject({ estado: 'SOLICITADA', tipo: 'DEVOLUCION' });
    expect(devoluciones[0]).toMatchObject({ montoSugerido: 50, motivo: 'TALLA', fotos: [expect.stringContaining('devoluciones/85/DV-')] });
    expect(s3.uploadImage).toHaveBeenCalledTimes(1);
  });

  it('una foto que no sube no frena la solicitud', async () => {
    const { service, devoluciones, s3 } = armar();
    s3.uploadImage.mockRejectedValueOnce(new Error('S3 no está configurado'));
    await service.solicitar('t', 'PT-1', solicitud(), [{ buffer: Buffer.from('x'), mimetype: 'image/png' } as any], null, AHORA);
    expect(devoluciones[0].fotos).toEqual([]);
  });

  it('con su cuenta no necesita el celular', async () => {
    const { service } = armar();
    await expect(service.solicitar('t', 'PT-1', solicitud({ celular: undefined }), [], 7, AHORA)).resolves.toMatchObject({ estado: 'SOLICITADA' });
  });

  it('celular que no coincide (o sesión de otra cuenta): rechazado', async () => {
    const { service } = armar();
    await expect(service.solicitar('t', 'PT-1', solicitud({ celular: '911111111' }), [], null, AHORA)).rejects.toThrow(/celular no coincide/);
    await expect(service.solicitar('t', 'PT-1', solicitud({ celular: undefined }), [], 99, AHORA)).rejects.toThrow(/celular no coincide/);
  });

  it.each([
    ['sin entregar', { pedido: { estado: 'CONFIRMADO', estadoEntrega: 'EN_TRANSITO' } }, /cuando recibas/],
    ['fuera de plazo', { entregadoHace: 9 }, /plazo/],
    ['política apagada', { politica: { activo: false } }, /no recibe solicitudes/],
    ['plan sin la función', { plan: { plan: { tieneTienda: true } } }, /no recibe solicitudes/],
  ])('%s: no se puede', async (_n, o, motivo) => {
    const { service, devoluciones } = armar(o as any);
    await expect(service.solicitar('t', 'PT-1', solicitud(), [], null, AHORA)).rejects.toThrow(motivo);
    expect(devoluciones).toHaveLength(0);
  });

  it('cambio cuando la tienda no hace cambios: rechazado', async () => {
    const { service } = armar({ politica: { activo: true, permiteCambio: false } });
    await expect(service.solicitar('t', 'PT-1', solicitud({ tipo: 'CAMBIO' }), [], null, AHORA)).rejects.toThrow(/no hace cambios/);
  });

  it('opciones públicas: sin datos del cliente, con lo devolvible y los días', async () => {
    const { service } = armar();
    const o = await service.opcionesPublicas('t', 'PT-1', AHORA);
    expect(o).toMatchObject({ disponible: true, diasRestantes: 5, items: [{ itemPedidoId: 1, disponible: 2, montoUnitario: 50 }] });
    expect(JSON.stringify(o)).not.toMatch(/987654321|Ana/);
  });
});

describe('Resolver una devolución desde el panel', () => {
  async function conSolicitud(o: Parameters<typeof armar>[0] = {}) {
    const ctx = armar(o);
    await ctx.service.solicitar('t', 'PT-1', solicitud(), [], null, AHORA);
    return ctx;
  }

  it('rechazar exige el motivo (lo ve el cliente) y avisa por WhatsApp', async () => {
    const { service, whatsapp } = await conSolicitud();
    await expect(service.cambiarEstado(EMPRESA, 1, { estado: 'RECHAZADA' } as any)).rejects.toThrow(/motivo del rechazo/);
    await service.cambiarEstado(EMPRESA, 1, { estado: 'RECHAZADA', respuesta: 'Producto usado' } as any);
    await new Promise((r) => setImmediate(r));
    expect(whatsapp.enviarTexto).toHaveBeenCalledWith('987654321', expect.stringContaining('Producto usado'));
  });

  it('no se salta pasos (solicitada → resuelta)', async () => {
    const { service } = await conSolicitud();
    await expect(service.cambiarEstado(EMPRESA, 1, { estado: 'RESUELTA', resolucion: 'REEMBOLSO' } as any)).rejects.toThrow(/No se puede pasar/);
  });

  it('recibida con reingreso: el stock vuelve una sola vez a la sede del pedido', async () => {
    const { service, movimientosKardex } = await conSolicitud();
    await service.cambiarEstado(EMPRESA, 1, { estado: 'APROBADA' } as any);
    await service.cambiarEstado(EMPRESA, 1, { estado: 'RECIBIDA', reingresarStock: true } as any);
    await service.cambiarEstado(EMPRESA, 1, { estado: 'RESUELTA', resolucion: 'REEMBOLSO', reingresarStock: true } as any);
    expect(movimientosKardex).toEqual([expect.objectContaining({ productoId: 11, cantidad: 1, tipoMovimiento: 'INGRESO', sedeId: 3, concepto: expect.stringMatching(/^Devolución tienda DV-/) })]);
  });

  it('saldo a favor: emite una gift card por el monto y la avisa', async () => {
    const { service, giftCards, devoluciones, whatsapp } = await conSolicitud();
    await service.cambiarEstado(EMPRESA, 1, { estado: 'APROBADA' } as any);
    const r = await service.cambiarEstado(EMPRESA, 1, { estado: 'RESUELTA', resolucion: 'SALDO_A_FAVOR', monto: 45 } as any, 9);
    expect(giftCards.crear).toHaveBeenCalledWith(EMPRESA, expect.objectContaining({ monto: 45, destinatarioCelular: '987654321' }), 9);
    expect(devoluciones[0]).toMatchObject({ estado: 'RESUELTA', resolucion: 'SALDO_A_FAVOR', montoResuelto: 45, giftCardId: 77 });
    expect(r.giftCardEmitida).toMatchObject({ codigo: 'ABCD-EFGH-JKMN-PQRS' });
    await new Promise((r2) => setImmediate(r2));
    expect(whatsapp.enviarTexto).toHaveBeenLastCalledWith('987654321', expect.stringContaining('ABCD-EFGH-JKMN-PQRS'));
  });

  it('saldo a favor sin gift cards en el plan: pide otra resolución', async () => {
    const { service } = await conSolicitud({ plan: { plan: { tieneTienda: true, features: [{ featureKey: 'tieneDevolucionesTienda', enabled: true }] } } });
    await service.cambiarEstado(EMPRESA, 1, { estado: 'APROBADA' } as any);
    await expect(service.cambiarEstado(EMPRESA, 1, { estado: 'RESUELTA', resolucion: 'SALDO_A_FAVOR' } as any)).rejects.toThrow(/no incluye gift cards/);
  });

  it('reembolso por el monto sugerido si no se escribe otro', async () => {
    const { service, devoluciones } = await conSolicitud();
    await service.cambiarEstado(EMPRESA, 1, { estado: 'APROBADA' } as any);
    await service.cambiarEstado(EMPRESA, 1, { estado: 'RESUELTA', resolucion: 'REEMBOLSO' } as any);
    expect(devoluciones[0]).toMatchObject({ resolucion: 'REEMBOLSO', montoResuelto: 50 });
  });
});

describe('DTO por multipart', () => {
  it('items llega como texto JSON y queda como lista', async () => {
    const { plainToInstance } = await import('class-transformer');
    const { validate } = await import('class-validator');
    const { SolicitarDevolucionDto } = await import('./dto/devolucion-tienda.dto');
    const dto = plainToInstance(SolicitarDevolucionDto, {
      tipo: 'DEVOLUCION',
      motivo: 'TALLA',
      items: JSON.stringify([{ itemPedidoId: 4, cantidad: 2 }]),
    });
    expect(dto.items).toEqual([{ itemPedidoId: 4, cantidad: 2 }]);
    expect(await validate(dto, { whitelist: true })).toEqual([]);
  });
});
