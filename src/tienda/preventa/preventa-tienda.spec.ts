/**
 * Preventa y "avísame cuando llegue" (tienda/preventa).
 *
 * Fija que un producto en preventa se pide sin stock (y la línea queda
 * marcada), que sin la función todo sigue igual, el registro del aviso y el
 * envío automático solo cuando vuelve el stock, una sola vez.
 */
import { TiendaService } from '../tienda.service';
import { prismaStockUnaSede } from '../stock-tienda.mock';
import { prismaCupones } from '../cupones/cupones-tienda.mock';
import { PreventaTiendaService, textoAvisoStock } from './preventa-tienda.service';

const SLUG = 'mi-tienda';
const EMPRESA = 85;
const feature = (featureKey: string) => ({ featureKey, enabled: true });
const CON_PREVENTA = { tieneTienda: true, features: [feature('tienePreventaTienda')] };

describe('Pedido con un producto en preventa', () => {
  // Producto agotado (stock 0).
  const PRODUCTO = { id: 501, descripcion: 'Zapatilla Edición', precioUnitario: 200, stock: 0, categoriaId: 3, atributosTecnicos: {} };

  function armar(opts: { preventa?: boolean; plan?: any } = {}) {
    const db = prismaCupones({ cupones: [], productos: [{ id: PRODUCTO.id, empresaId: EMPRESA, categoriaId: 3 }] });
    const prisma: any = Object.assign(db.prisma, prismaStockUnaSede(), {
      empresa: {
        findUnique: jest.fn().mockResolvedValue({
          id: EMPRESA,
          costoEnvioFijo: 0,
          envioGratisDesdeSoles: 0,
          envioACoordinar: false,
          minimoCompra: 0,
          aceptaRecojo: true,
          aceptaEnvio: true,
          tiendaVentaSinStock: false,
          nombreComercial: 'Mi Tienda',
          couriersTienda: [],
          plan: opts.plan ?? CON_PREVENTA,
        }),
      },
      productoCodigoBarras: { findFirst: jest.fn().mockResolvedValue(null) },
      historialEstadoPedido: { create: jest.fn().mockResolvedValue({}) },
    });
    prisma.producto.findFirst = jest.fn(({ where }: any) => Promise.resolve(where.productoPadreId !== undefined ? null : PRODUCTO));
    prisma.producto.findMany = jest.fn(async (args: any) => {
      const ids: number[] = args?.where?.id?.in ?? [];
      if (!ids.includes(PRODUCTO.id)) return [];
      // La consulta de preventa filtra por preventaActiva (o la del padre).
      if (args?.where?.OR?.some((o: any) => 'preventaActiva' in o)) return opts.preventa ? [{ id: PRODUCTO.id }] : [];
      return [{ porcentajeProvision: 0, ...PRODUCTO }];
    });
    const noop: any = new Proxy({}, { get: () => jest.fn() });
    const service = new TiendaService(prisma, noop, noop, noop, noop, noop, noop);
    return { service, prisma, pedidos: db.pedidos };
  }

  const dto = { clienteNombre: 'Cliente', clienteTelefono: '999888777', tipoEntrega: 'RECOJO', medioPago: 'YAPE', items: [{ productoId: 501, cantidad: 1 }] } as any;
  const creado = (prisma: any) => prisma.pedidoTienda.create.mock.calls[0]?.[0]?.data;

  it('agotado y sin preventa: no se puede pedir', async () => {
    const { service, pedidos } = armar();
    await expect(service.crearPedido(SLUG, dto)).rejects.toThrow(/Stock insuficiente/);
    expect(pedidos).toHaveLength(0);
  });

  it('en preventa: se pide sin stock y la línea queda marcada', async () => {
    const { service, prisma } = armar({ preventa: true });
    await service.crearPedido(SLUG, dto);
    expect(creado(prisma).items.create).toEqual([expect.objectContaining({ productoId: 501, esPreventa: true })]);
  });

  it('plan sin la función: la preventa no cuenta', async () => {
    const { service } = armar({ preventa: true, plan: { tieneTienda: true } });
    await expect(service.crearPedido(SLUG, dto)).rejects.toThrow(/Stock insuficiente/);
  });
});

describe('Avísame cuando llegue', () => {
  function armar(opts: { stock?: number; plan?: any } = {}) {
    const avisos: any[] = [];
    let sig = 1;
    const prisma: any = {
      empresa: {
        findUnique: jest.fn(async (args: any) =>
          args?.select?.plan ? { plan: opts.plan ?? CON_PREVENTA } : { nombreComercial: 'Mi Tienda', razonSocial: 'MI', slugTienda: 'mi-tienda', dominioTienda: null, brand: 'krezka' },
        ),
      },
      producto: {
        findFirst: jest.fn(async ({ where }: any) => (where.id === 501 ? { id: 501 } : null)),
        findUnique: jest.fn(async () => ({ descripcion: 'Zapatilla Edición' })),
        findMany: jest.fn(async () => []),
        aggregate: jest.fn(async () => ({ _sum: { stock: 0 } })),
      },
      productoStock: { aggregate: jest.fn(async () => ({ _sum: { stock: opts.stock ?? 0 } })) },
      avisoStockTienda: {
        upsert: jest.fn(async ({ where, create, update }: any) => {
          const a = avisos.find((x) => x.productoId === where.productoId_celular.productoId && x.celular === where.productoId_celular.celular);
          if (a) return Object.assign(a, update);
          const n = { id: sig++, avisadoEn: null, ...create };
          avisos.push(n);
          return n;
        }),
        groupBy: jest.fn(async () => {
          const pend = avisos.filter((a) => !a.avisadoEn);
          return [...new Set(pend.map((a) => a.productoId))].map((productoId) => ({ empresaId: EMPRESA, productoId, _count: { _all: 1 } }));
        }),
        findMany: jest.fn(async ({ where }: any) => avisos.filter((a) => a.productoId === where.productoId && !a.avisadoEn)),
        updateMany: jest.fn(async ({ where, data }: any) => {
          const a = avisos.find((x) => x.id === where.id && !x.avisadoEn);
          if (!a) return { count: 0 };
          Object.assign(a, data);
          return { count: 1 };
        }),
      },
    };
    const whatsapp = { enviarTexto: jest.fn(async () => ({ success: true })) };
    return { service: new PreventaTiendaService(prisma, whatsapp as any), avisos, whatsapp, prisma };
  }

  it('guarda el celular (últimos 9) y pedirlo dos veces no duplica', async () => {
    const { service, avisos } = armar();
    await service.avisame(EMPRESA, 501, '+51 987 654 321', 'Ana');
    await service.avisame(EMPRESA, 501, '987654321');
    expect(avisos).toEqual([expect.objectContaining({ celular: '987654321', nombre: 'Ana', avisadoEn: null })]);
  });

  it('celular inválido, producto ajeno o sin la función: rechazado', async () => {
    const { service } = armar();
    await expect(service.avisame(EMPRESA, 501, '12345')).rejects.toThrow(/9 dígitos/);
    await expect(service.avisame(EMPRESA, 999, '987654321')).rejects.toThrow(/no encontrado/);
    const sin = armar({ plan: { tieneTienda: true } });
    await expect(sin.service.avisame(EMPRESA, 501, '987654321')).rejects.toThrow(/no está disponible/);
  });

  it('sin stock no avisa; con stock avisa una sola vez con el enlace', async () => {
    const sin = armar({ stock: 0 });
    await sin.service.avisame(EMPRESA, 501, '987654321', 'Ana');
    await sin.service.procesarAvisos();
    expect(sin.whatsapp.enviarTexto).not.toHaveBeenCalled();

    const con = armar({ stock: 4 });
    await con.service.avisame(EMPRESA, 501, '987654321', 'Ana');
    await con.service.procesarAvisos();
    await con.service.procesarAvisos();
    expect(con.whatsapp.enviarTexto).toHaveBeenCalledTimes(1);
    expect(con.whatsapp.enviarTexto).toHaveBeenCalledWith('987654321', expect.stringContaining('/producto/501'));
    expect(con.avisos[0].avisadoEn).toBeInstanceOf(Date);
  });

  it('avisar ahora sin stock: lo explica', async () => {
    const { service } = armar({ stock: 0 });
    await expect(service.avisarAhora(EMPRESA, 501)).rejects.toThrow(/todavía no tiene stock/);
  });

  it('texto del aviso', () => {
    expect(textoAvisoStock({ nombre: 'Ana Pérez', producto: 'Zapatilla', tienda: 'Mi Tienda', url: 'https://x/producto/1' })).toBe(
      '¡Hola Ana! Ya llegó Zapatilla a Mi Tienda.\nCómpralo aquí: https://x/producto/1\nTe escribimos porque pediste que te avisáramos.',
    );
  });
});

describe('Cupo de preventa', () => {
  function armar(cupo: number | null, vendidos: number) {
    const prisma: any = {
      producto: {
        findMany: jest.fn(async ({ where }: any) =>
          where?.preventaActiva
            ? [{ id: 501, preventaFechaLlegada: null, preventaNota: null, preventaCupo: cupo }]
            : [
                { id: 501, productoPadreId: null, descripcion: 'Zapatilla', preventaCupo: cupo, productoPadre: null },
                { id: 502, productoPadreId: 501, descripcion: 'Zapatilla 40', preventaCupo: null, productoPadre: { descripcion: 'Zapatilla', preventaCupo: cupo } },
              ].filter((p) => !where?.id?.in || where.id.in.includes(p.id)),
        ),
      },
      empresa: { findUnique: jest.fn(async () => ({ plan: CON_PREVENTA })) },
      $queryRaw: jest.fn(async () => (vendidos ? [{ raiz: 501, unidades: vendidos }] : [])),
    };
    return new PreventaTiendaService(prisma);
  }

  it('sin cupo: no limita', async () => {
    await expect(armar(null, 99).validarCupo(EMPRESA, new Map([[501, 50]]), new Set([501]))).resolves.toBeUndefined();
  });

  it('el pedido no puede pasar lo que queda (el producto y sus variantes juntos)', async () => {
    const s = armar(10, 7);
    await expect(s.validarCupo(EMPRESA, new Map([[501, 2], [502, 1]]), new Set([501, 502]))).resolves.toBeUndefined();
    await expect(s.validarCupo(EMPRESA, new Map([[501, 2], [502, 2]]), new Set([501, 502]))).rejects.toThrow(/quedan 3 en preventa/);
  });

  it('cupo lleno: se agotó y la tienda ya no lo publica en preventa', async () => {
    const s = armar(10, 10);
    await expect(s.validarCupo(EMPRESA, new Map([[501, 1]]), new Set([501]))).rejects.toThrow(/Se agotó la preventa/);
    expect(await s.preventaPublica(EMPRESA)).toEqual([]);
    expect(await armar(10, 4).preventaPublica(EMPRESA)).toEqual([expect.objectContaining({ productoId: 501, quedan: 6 })]);
  });
});
