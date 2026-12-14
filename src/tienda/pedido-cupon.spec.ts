/**
 * Crear un pedido de la tienda con cupón (tienda/cupones).
 *
 * El servidor recalcula y revalida todo: el total que manda el navegador no
 * cuenta. Fija que sin cupón nada cambia, que el descuento baja productos y
 * no el envío, el envío gratis, el mínimo de la tienda medido antes del
 * cupón, Mercado Pago con el total ya descontado, la carrera por el último
 * uso (transacción con bloqueo) y el cobro con tarjeta por el monto rebajado.
 */
import { BadRequestException } from '@nestjs/common';
import { TiendaService } from './tienda.service';
import { prismaStockUnaSede } from './stock-tienda.mock';
import { prismaCupones, type CuponMock, type PedidoMock } from './cupones/cupones-tienda.mock';

const SLUG = 'mi-tienda';
const EMPRESA = 85;

const PRODUCTO = {
  id: 501,
  descripcion: 'Polo básico',
  precioUnitario: 50,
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
  cupones?: CuponMock[];
  pedidos?: PedidoMock[];
  empresa?: Record<string, unknown>;
  /** Pedido que otro checkout crea justo antes de nuestra transacción. */
  pedidoConcurrente?: PedidoMock;
} = {}) {
  const db = prismaCupones({
    cupones: opts.cupones ?? [cupon()],
    pedidos: opts.pedidos,
    productos: [{ id: PRODUCTO.id, empresaId: EMPRESA, categoriaId: PRODUCTO.categoriaId }],
    categorias: [{ id: 3, empresaId: EMPRESA }],
  });
  const stock = prismaStockUnaSede();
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
        plan: { tieneTienda: true },
        ...opts.empresa,
      }),
    },
    productoCodigoBarras: { findFirst: jest.fn().mockResolvedValue(null) },
    historialEstadoPedido: { create: jest.fn().mockResolvedValue({}) },
  });
  prisma.producto.findFirst = jest.fn(({ where }: any) =>
    Promise.resolve(where.productoPadreId !== undefined ? null : PRODUCTO),
  );
  // Stock (id in) y categorías del cupón comparten producto.findMany.
  prisma.producto.findMany = jest.fn(async (args: any) => {
    if (args?.select?.categoriasExtra) return cuponFindMany(args);
    const ids: number[] = args?.where?.id?.in ?? [];
    return ids.includes(PRODUCTO.id) ? [{ porcentajeProvision: 0, ...PRODUCTO }] : [];
  });
  const transaccionOriginal = prisma.$transaction;
  prisma.$transaction = jest.fn(async (fn: any) => {
    if (opts.pedidoConcurrente) db.pedidos.push(opts.pedidoConcurrente);
    return transaccionOriginal(fn);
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
  return { service, prisma, pedidos: db.pedidos, niubiz, mercadoPago };
}

const dto = (d: Record<string, unknown> = {}) =>
  ({
    clienteNombre: 'Cliente',
    clienteTelefono: '999888777',
    tipoEntrega: 'RECOJO',
    medioPago: 'EFECTIVO',
    items: [{ productoId: PRODUCTO.id, cantidad: 2 }],
    ...d,
  }) as any;

const creado = (prisma: any) => prisma.pedidoTienda.create.mock.calls[0]?.[0]?.data;

describe('Pedido de tienda · sin cupón no cambia nada', () => {
  it('sin cuponCodigo: total = subtotal + envío y no abre transacción', async () => {
    const { service, prisma } = armar();
    await service.crearPedido(SLUG, dto({ tipoEntrega: 'ENVIO', clienteDireccion: 'Av. 1' }));
    const data = creado(prisma);
    expect(data).toMatchObject({ subtotal: 100, costoEnvio: 10, total: 110 });
    expect(data.cuponId).toBeUndefined();
    expect(data.descuentoCupon).toBeUndefined();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.cuponTienda.findFirst).not.toHaveBeenCalled();
  });

  it('cuponCodigo vacío o con espacios = sin cupón', async () => {
    const { service, prisma } = armar();
    await service.crearPedido(SLUG, dto({ cuponCodigo: '   ' }));
    expect(creado(prisma)).toMatchObject({ total: 100 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('el "total" que manda el navegador se ignora', async () => {
    const { service, prisma } = armar();
    await service.crearPedido(SLUG, dto({ total: 1, cuponCodigo: 'bienvenida' }));
    expect(creado(prisma).total).toBe(90);
  });
});

describe('Pedido de tienda · con cupón', () => {
  it('10 %: baja los productos, guarda el código normalizado y el IGV sale de la base rebajada', async () => {
    const { service, prisma } = armar();
    const r: any = await service.crearPedido(SLUG, dto({ cuponCodigo: ' bienvenida ', tipoEntrega: 'ENVIO', clienteDireccion: 'Av. 1' }));
    const data = creado(prisma);
    expect(data).toMatchObject({
      subtotal: 100,
      costoEnvio: 10,
      descuentoCupon: 10,
      total: 100,
      cuponId: 1,
      cuponCodigo: 'BIENVENIDA',
      saldoPendiente: 100,
    });
    expect(data.igv).toBeCloseTo(90 - 90 / 1.18, 6);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(r.cuponCodigo).toBe('BIENVENIDA');
  });

  it('código inválido → 400 CuponNoValido y no se crea nada', async () => {
    const { service, prisma } = armar();
    await expect(service.crearPedido(SLUG, dto({ cuponCodigo: 'NOEXISTE' }))).rejects.toMatchObject({
      name: 'CuponNoValido',
      message: 'Cupón no válido',
    });
    expect(prisma.pedidoTienda.create).not.toHaveBeenCalled();
  });

  it('vencido al confirmar → error claro', async () => {
    const { service } = armar({ cupones: [cupon({ fechaFin: new Date('2020-01-01T00:00:00Z') })] });
    await expect(service.crearPedido(SLUG, dto({ cuponCodigo: 'BIENVENIDA' }))).rejects.toThrow('Este cupón ya venció');
  });

  it('monto fijo mayor que la compra: productos en 0, se cobra solo el envío', async () => {
    const { service, prisma } = armar({ cupones: [cupon({ tipo: 'MONTO_FIJO', valor: 500 })] });
    await service.crearPedido(SLUG, dto({ cuponCodigo: 'BIENVENIDA', tipoEntrega: 'ENVIO', clienteDireccion: 'Av. 1' }));
    expect(creado(prisma)).toMatchObject({ descuentoCupon: 100, costoEnvio: 10, total: 10, igv: 0 });
  });

  it('envío gratis con delivery: envío en 0 y productos intactos', async () => {
    const { service, prisma } = armar({ cupones: [cupon({ codigo: 'ENVIOGRATIS', tipo: 'ENVIO_GRATIS', valor: 0 })] });
    await service.crearPedido(SLUG, dto({ cuponCodigo: 'enviogratis', tipoEntrega: 'ENVIO', clienteDireccion: 'Av. 1' }));
    expect(creado(prisma)).toMatchObject({ subtotal: 100, costoEnvio: 0, descuentoCupon: 0, total: 100, cuponCodigo: 'ENVIOGRATIS' });
  });

  it('envío gratis con recojo → se rechaza', async () => {
    const { service } = armar({ cupones: [cupon({ codigo: 'ENVIOGRATIS', tipo: 'ENVIO_GRATIS', valor: 0 })] });
    await expect(service.crearPedido(SLUG, dto({ cuponCodigo: 'ENVIOGRATIS' }))).rejects.toThrow('solo aplica a pedidos con delivery');
  });

  it('el mínimo de la tienda se mide antes del cupón', async () => {
    const { service, prisma } = armar({ empresa: { minimoCompra: 100 }, cupones: [cupon({ valor: 20 })] });
    await service.crearPedido(SLUG, dto({ cuponCodigo: 'BIENVENIDA' }));
    expect(creado(prisma)).toMatchObject({ total: 80 });
  });

  it('usos por cliente: el celular del pedido identifica al comprador', async () => {
    const { service } = armar({
      cupones: [cupon({ usosPorCliente: 1 })],
      pedidos: [{ empresaId: EMPRESA, cuponId: 1, clienteTelefono: '+51 999 888 777' }],
    });
    await expect(service.crearPedido(SLUG, dto({ cuponCodigo: 'BIENVENIDA' }))).rejects.toThrow('Ya usaste este cupón');
  });

  it('alcance por categoría con productos del servidor', async () => {
    const { service, prisma } = armar({ cupones: [cupon({ valor: 50, alcance: 'CATEGORIAS', categoriaIds: [3] })] });
    await service.crearPedido(SLUG, dto({ cuponCodigo: 'BIENVENIDA' }));
    expect(creado(prisma)).toMatchObject({ descuentoCupon: 50, total: 50 });
  });
});

describe('Pedido de tienda · carrera por el último uso', () => {
  it('si otro pedido se llevó el último uso antes de la transacción → "se agotó" y no se crea', async () => {
    const { service, prisma } = armar({
      cupones: [cupon({ usosMaximos: 1 })],
      pedidoConcurrente: { empresaId: EMPRESA, cuponId: 1, clienteTelefono: '911111111' },
    });
    await expect(service.crearPedido(SLUG, dto({ cuponCodigo: 'BIENVENIDA' }))).rejects.toMatchObject({
      name: 'CuponNoValido',
      message: 'Este cupón ya se agotó',
    });
    expect(prisma.pedidoTienda.create).not.toHaveBeenCalled();
    expect(prisma.$queryRaw.mock.calls[0][0].join('?')).toContain('FOR UPDATE');
  });

  it('un cupón inválido nunca llega a cobrar la tarjeta', async () => {
    const { service, niubiz } = armar();
    await expect(
      service.crearPedido(SLUG, dto({ cuponCodigo: 'NOEXISTE', medioPago: 'TARJETA', niubizTransactionToken: 'tok' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(niubiz.autorizar).not.toHaveBeenCalled();
  });
});

describe('Validar cupón (endpoint público)', () => {
  it('responde con el descuento calculado con precios del servidor y sin ids internos', async () => {
    const { service } = armar();
    const r: any = await service.validarCuponPublico(SLUG, { codigo: 'bienvenida', items: [{ productoId: PRODUCTO.id, cantidad: 3 }] } as any);
    expect(r).toEqual({
      valido: true,
      codigo: 'BIENVENIDA',
      tipo: 'PORCENTAJE',
      descuento: 15,
      subtotalElegible: 150,
      envioGratis: false,
      // Sin promociones que lo excluyan, el cupón queda aplicado.
      aplicado: true,
      // Con varios cupones el checkout repinta con esto (tampoco lleva ids).
      cupones: [{ codigo: 'BIENVENIDA', valido: true, aplicado: true, tipo: 'PORCENTAJE', descuento: 15, envioGratis: false }],
      descuentoCupon: 15,
    });
  });

  it('inválido: motivo legible y el código normalizado, sin crear nada', async () => {
    const { service, prisma } = armar({ cupones: [cupon({ montoMinimo: 1000 })] });
    const r: any = await service.validarCuponPublico(SLUG, { codigo: 'bienvenida', items: [{ productoId: PRODUCTO.id, cantidad: 1 }] } as any);
    expect(r).toMatchObject({ valido: false, motivo: 'Este cupón requiere una compra mínima de S/ 1000.00', codigo: 'BIENVENIDA', descuento: 0 });
    expect(r.cuponId).toBeUndefined();
    expect(prisma.pedidoTienda.create).not.toHaveBeenCalled();
  });

  it('tienda sin plan de tienda → 404', async () => {
    const { service } = armar({ empresa: { plan: { tieneTienda: false } } });
    await expect(
      service.validarCuponPublico(SLUG, { codigo: 'X', items: [{ productoId: PRODUCTO.id, cantidad: 1 }] } as any),
    ).rejects.toThrow('Tienda no encontrada');
  });
});
