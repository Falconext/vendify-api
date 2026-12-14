/**
 * PromocionesTiendaService: validaciones del panel, borrar solo sin pedidos,
 * promos públicas (insignias) y reactivar un pedido con promo agotada.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { expandirSubcategorias, PromocionesTiendaService } from './promociones-tienda.service';

const EMPRESA = 7;

function armar(opts: { promos?: any[]; pedidos?: Array<{ promocionIds: number[]; estado?: string }>; categorias?: any[]; productos?: number[] } = {}) {
  const promos = [...(opts.promos ?? [])];
  const pedidos = opts.pedidos ?? [];
  const categorias = opts.categorias ?? [{ id: 1, empresaId: EMPRESA, padreId: null }, { id: 2, empresaId: EMPRESA, padreId: 1 }, { id: 3, empresaId: EMPRESA, padreId: 2 }];
  const productos = opts.productos ?? [10, 11];
  const prisma: any = {
    promocionTienda: {
      findMany: jest.fn(async ({ where }: any) => promos.filter((p) => p.empresaId === where.empresaId && (where.activo == null || p.activo === where.activo))),
      findFirst: jest.fn(async ({ where }: any) => promos.find((p) => p.id === where.id && p.empresaId === where.empresaId) ?? null),
      create: jest.fn(async ({ data }: any) => {
        const nueva = { id: promos.length + 1, creadoEn: new Date(), ...data };
        promos.push(nueva);
        return nueva;
      }),
      update: jest.fn(async ({ where, data }: any) => Object.assign(promos.find((p) => p.id === where.id), data)),
      delete: jest.fn(async () => ({})),
    },
    pedidoTienda: {
      count: jest.fn(async ({ where }: any) =>
        pedidos.filter((p) => p.promocionIds.includes(where.promocionIds.has) && (!where.estado || (p.estado ?? 'PENDIENTE') !== where.estado.not)).length,
      ),
    },
    categoria: {
      count: jest.fn(async ({ where }: any) => categorias.filter((c) => where.id.in.includes(c.id) && c.empresaId === where.empresaId).length),
      findMany: jest.fn(async () => categorias),
    },
    producto: { count: jest.fn(async ({ where }: any) => where.id.in.filter((id: number) => productos.includes(id)).length) },
    $queryRaw: jest.fn(async () => []),
  };
  return { service: new PromocionesTiendaService(prisma), prisma, promos };
}

const base = {
  nombre: '2x1 polos',
  tipo: 'COMPRA_X_LLEVA_Y' as const,
  alcance: 'PRODUCTOS' as const,
  productoIds: [10],
  cantidadCompra: 1,
  cantidadLleva: 1,
  beneficio: 'GRATIS' as const,
};

describe('PromocionesTiendaService · panel', () => {
  it('crea un 2x1 con fechas de Lima y la etiqueta para la lista', async () => {
    const { service, prisma } = armar();
    const r: any = await service.crear(EMPRESA, { ...base, fechaInicio: '2026-12-01', fechaFin: '2026-12-31' });
    const data = prisma.promocionTienda.create.mock.calls[0][0].data;
    expect(data.fechaInicio.toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(data.fechaFin.toISOString()).toBe('2027-01-01T04:59:59.999Z');
    expect(data).toMatchObject({ valor: 0, llevaIgualCompra: true, empresaId: EMPRESA, combinableConCupon: false });
    expect(r).toMatchObject({ etiqueta: '2x1', fechaInicio: '2026-12-01', fechaFin: '2026-12-31', usos: 0 });
  });

  it.each([
    ['porcentaje fuera de rango', { tipo: 'AUTOMATICO_PORCENTAJE', valor: 120, alcance: 'TODO' }, 'entre 1 y 100'],
    ['monto en 0', { tipo: 'AUTOMATICO_MONTO', valor: 0, alcance: 'TODO' }, 'mayor a 0'],
    ['2do al % sin valor', { beneficio: 'PORCENTAJE', valor: 0 }, 'entre 1 y 100'],
    ['fin antes del inicio', { fechaInicio: '2026-12-10', fechaFin: '2026-12-01' }, 'anterior'],
    ['producto de otra empresa', { productoIds: [999] }, 'no es de tu tienda'],
    ['sin productos', { productoIds: [] }, 'al menos un producto'],
    ['regalo sin producto de regalo', { llevaIgualCompra: false, llevaAlcance: 'PRODUCTOS', llevaProductoIds: [] }, 'lo que se lleva'],
  ])('rechaza %s', async (_n, cambio, mensaje) => {
    const { service } = armar();
    await expect(service.crear(EMPRESA, { ...base, ...(cambio as any) })).rejects.toThrow(mensaje);
  });

  it('automático no guarda datos de compra X lleva Y', async () => {
    const { service, prisma } = armar();
    await service.crear(EMPRESA, { nombre: '-15%', tipo: 'AUTOMATICO_PORCENTAJE', valor: 15, alcance: 'CATEGORIAS', categoriaIds: [2], cantidadCompra: 5, maxAplicaciones: 3 } as any);
    expect(prisma.promocionTienda.create.mock.calls[0][0].data).toMatchObject({ cantidadCompra: 1, cantidadLleva: 1, maxAplicaciones: null, beneficio: 'GRATIS' });
  });

  it('editar o borrar una de otra empresa → no encontrada', async () => {
    const { service } = armar({ promos: [{ id: 1, empresaId: 99, ...base, valor: 0, activo: true }] });
    await expect(service.actualizar(EMPRESA, 1, base)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.eliminar(EMPRESA, 1)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('borrar solo sin pedidos (incluso cancelados cuentan como historial)', async () => {
    const promo = { id: 1, empresaId: EMPRESA, ...base, valor: 0, activo: true };
    const conPedido = armar({ promos: [promo], pedidos: [{ promocionIds: [1], estado: 'CANCELADO' }] });
    await expect(conPedido.service.eliminar(EMPRESA, 1)).rejects.toBeInstanceOf(BadRequestException);
    const sinPedido = armar({ promos: [promo] });
    await expect(sinPedido.service.eliminar(EMPRESA, 1)).resolves.toEqual({ eliminado: true });
  });
});

describe('PromocionesTiendaService · tienda pública', () => {
  it('solo vigentes, con la categoría y sus subcategorías', async () => {
    const { service } = armar({
      promos: [
        { id: 1, empresaId: EMPRESA, nombre: '-15% ropa', tipo: 'AUTOMATICO_PORCENTAJE', valor: 15, activo: true, alcance: 'CATEGORIAS', categoriaIds: [1], usosMaximos: null },
        { id: 2, empresaId: EMPRESA, nombre: 'Agotada', tipo: 'AUTOMATICO_PORCENTAJE', valor: 5, activo: true, alcance: 'TODO', usosMaximos: 1 },
      ],
      pedidos: [{ promocionIds: [2] }],
    });
    const r = await service.publicas(EMPRESA, new Date('2026-11-20T12:00:00Z'));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ id: 1, etiqueta: '-15%', categoriaIds: [1, 2, 3], productoIds: [], lleva: null });
    expect(r[0]).not.toHaveProperty('usosMaximos');
  });

  it('expandirSubcategorias no se cuelga con ciclos', () => {
    expect(expandirSubcategorias([1], [{ id: 1, padreId: 2 }, { id: 2, padreId: 1 }])).toEqual([1, 2]);
  });
});

describe('PromocionesTiendaService · reactivar pedido', () => {
  it('con la promo agotada devuelve su nombre; con cupo, null', async () => {
    const promo = { id: 4, empresaId: EMPRESA, nombre: 'Taza gratis', usosMaximos: 1 };
    const agotada = armar({ promos: [promo], pedidos: [{ promocionIds: [4] }] });
    await expect(agotada.service.motivoParaReactivar(agotada.prisma, EMPRESA, [4])).resolves.toBe('Taza gratis');
    const libre = armar({ promos: [promo] });
    await expect(libre.service.motivoParaReactivar(libre.prisma, EMPRESA, [4])).resolves.toBeNull();
  });
});

describe('PromocionesTiendaService · monto fijo por pedido', () => {
  const porPedido = { nombre: 'S/ 20 desde S/ 150', tipo: 'AUTOMATICO_MONTO_PEDIDO' as const, valor: 20, montoMinimo: 150 };

  it('se guarda sin alcance por producto y sumándose a las de línea por defecto', async () => {
    const { service, prisma } = armar();
    const r: any = await service.crear(EMPRESA, { ...porPedido, alcance: 'PRODUCTOS', productoIds: [10] } as any);
    expect(prisma.promocionTienda.create.mock.calls[0][0].data).toMatchObject({
      alcance: 'TODO',
      productoIds: [],
      valor: 20,
      montoMinimo: 150,
      combinableConPromociones: true,
    });
    expect(r.etiqueta).toBe('-S/ 20.00 en tu pedido');
  });

  it('puede no sumarse a las de línea', async () => {
    const { service, prisma } = armar();
    await service.crear(EMPRESA, { ...porPedido, combinableConPromociones: false } as any);
    expect(prisma.promocionTienda.create.mock.calls[0][0].data.combinableConPromociones).toBe(false);
  });

  it('monto > 0 y menor que la compra mínima', async () => {
    const { service } = armar();
    await expect(service.crear(EMPRESA, { ...porPedido, valor: 0 } as any)).rejects.toThrow(/mayor a 0/);
    await expect(service.crear(EMPRESA, { ...porPedido, valor: 150 } as any)).rejects.toThrow(/menor que la compra mínima/);
  });
});

describe('PromocionesTiendaService · reporte', () => {
  it('rango de Lima, filas por promoción con etiqueta y unidades con promo', async () => {
    const { service, prisma } = armar({ promos: [{ id: 3, empresaId: EMPRESA, nombre: '2x1', tipo: 'COMPRA_X_LLEVA_Y', activo: true, valor: 0, cantidadCompra: 1, cantidadLleva: 1, beneficio: 'GRATIS', llevaIgualCompra: true }] });
    prisma.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
      const t = strings.join('?');
      if (t.includes('/* reporte-promociones */')) return [{ id: 3, pedidos: 4, unidades: 10, unidadesPromo: 4, brutas: '400', descuento: '120', netas: '280' }];
      if (t.includes('/* reporte-promociones-total */')) return [{ pedidos: 8, conPromo: 4, brutas: '400', descuento: '120', netas: '280', unidades: 10 }];
      return [];
    });
    const r = await service.reporte(EMPRESA, { desde: '2026-11-01', hasta: '2026-11-02' });
    expect(r.resumen).toMatchObject({ pedidosDelRango: 8, pedidos: 4, tasaUso: 0.5, ticketPromedio: 70 });
    expect(r.promociones[0]).toMatchObject({ nombre: '2x1', etiqueta: '2x1', unidadesPromocion: 4, descuento: 120, ventasNetas: 280 });
    expect(r.serie.map((s) => s.fecha)).toEqual(['2026-11-01', '2026-11-02']);
    const csv = (await service.reporteCsv(EMPRESA, { desde: '2026-11-01', hasta: '2026-11-02' })).csv;
    expect(csv.split('\r\n')[1]).toBe('2x1,2x1,4,4,10,400.00,120.00,280.00,70.00,50.00');
  });

  it('rango inválido: 400', async () => {
    await expect(armar().service.reporte(EMPRESA, { desde: '2026-11-03', hasta: '2026-11-02' })).rejects.toBeInstanceOf(BadRequestException);
  });
});
