/**
 * Analítica de la tienda (tienda/analitica): lo que manda el navegador se
 * limpia (tipos, ids, un paso por sesión), solo se guarda con la función del
 * plan y solo con productos de la tienda; el rango es en días de Lima.
 */
import { AnaliticaTiendaService } from './analitica-tienda.service';
import { diasDelRango, limpiarEventos, normalizarOrigen, rangoLima, rangoMesLima, tasa } from './analitica-tienda';

const V = 'visitante_12345678';
const S = 'sesion_12345678';
const ev = (e: Record<string, unknown>) => ({ visitanteId: V, sesionId: S, origen: 'instagram', dispositivo: 'MOVIL', ...e });

describe('limpiarEventos', () => {
  it('normaliza y descarta lo que no cuadra', () => {
    const r = limpiarEventos([
      ev({ tipo: 'VISITA' }),
      ev({ tipo: 'VISITA' }), // repetido en la sesión
      ev({ tipo: 'VER_PRODUCTO', productoId: 5 }),
      ev({ tipo: 'VER_PRODUCTO', productoId: 6 }),
      ev({ tipo: 'VER_PRODUCTO' }), // sin producto
      ev({ tipo: 'COMPRA' }), // la compra sale de los pedidos
      ev({ tipo: 'VISITA', visitanteId: 'x' }), // id inválido
      ev({ tipo: 'INICIAR_CHECKOUT', productoId: 9, origen: 'myspace', dispositivo: 'TV' }),
    ]);
    expect(r.map((e) => `${e.tipo}:${e.productoId ?? ''}`)).toEqual(['VISITA:', 'VER_PRODUCTO:5', 'VER_PRODUCTO:6', 'INICIAR_CHECKOUT:']);
    expect(r[3]).toMatchObject({ origen: 'otro', dispositivo: 'ESCRITORIO', clave: `${S}:INICIAR_CHECKOUT:` });
  });

  it('no es una lista o viene de más: a lo sumo 25', () => {
    expect(limpiarEventos('x')).toEqual([]);
    const muchos = Array.from({ length: 40 }, (_, i) => ev({ tipo: 'VER_PRODUCTO', productoId: i + 1 }));
    expect(limpiarEventos(muchos)).toHaveLength(25);
  });

  it('origen conocido o "otro"', () => {
    expect(normalizarOrigen('Facebook')).toBe('facebook');
    expect(normalizarOrigen('')).toBe('otro');
  });
});

describe('rango en días de Lima', () => {
  const ahora = new Date('2026-11-16T03:00:00Z'); // 15-nov 22:00 en Lima

  it('por defecto los últimos 30 días hasta hoy (Lima)', () => {
    const r = rangoLima(undefined, undefined, ahora);
    expect(r.dias).toBe(30);
    expect(r.hasta.toISOString()).toBe('2026-11-16T05:00:00.000Z');
    const dias = diasDelRango(r.desde, r.hasta);
    expect(dias[0]).toBe('2026-10-17');
    expect(dias[dias.length - 1]).toBe('2026-11-15');
  });

  it('un día y el tope de un año', () => {
    expect(rangoLima('2026-11-10', '2026-11-10', ahora).dias).toBe(1);
    expect(rangoLima('2020-01-01', '2026-11-10', ahora).dias).toBe(366);
  });

  it('tasa con un decimal', () => {
    expect(tasa(1, 3)).toBe(33.3);
    expect(tasa(5, 0)).toBe(0);
  });
});

describe('registrar', () => {
  function armar(plan: any = { tieneTienda: true, features: [{ featureKey: 'tieneAnaliticaTienda', enabled: true }] }) {
    const prisma: any = {
      empresa: {
        findFirst: jest.fn(async () => ({ id: 85 })),
        findUnique: jest.fn(async () => ({ plan })),
      },
      producto: { findMany: jest.fn(async () => [{ id: 5 }]) },
      eventoTienda: { createMany: jest.fn(async ({ data }: any) => ({ count: data.length })) },
    };
    return { service: new AnaliticaTiendaService(prisma), prisma };
  }

  it('guarda los eventos de productos propios, sin duplicar', async () => {
    const { service, prisma } = armar();
    const r = await service.registrar('t', [ev({ tipo: 'VISITA' }), ev({ tipo: 'VER_PRODUCTO', productoId: 5 }), ev({ tipo: 'VER_PRODUCTO', productoId: 999 })]);
    expect(r).toEqual({ guardados: 2 });
    const { data, skipDuplicates } = prisma.eventoTienda.createMany.mock.calls[0][0];
    expect(skipDuplicates).toBe(true);
    expect(data.map((d: any) => d.productoId)).toEqual([null, 5]);
    expect(data[0]).toMatchObject({ empresaId: 85, origen: 'instagram', dispositivo: 'MOVIL' });
  });

  it('sin la función del plan también guarda (12-12: datos para la muestra y para cuando suba)', async () => {
    const { service, prisma } = armar({ tieneTienda: true });
    await expect(service.registrar('t', [ev({ tipo: 'VISITA' })])).resolves.toEqual({ guardados: 1 });
    expect(prisma.eventoTienda.createMany).toHaveBeenCalled();
  });
});

describe('muestra del mes', () => {
  it('rangoMesLima: el mes de Lima, aunque en UTC ya sea el siguiente', () => {
    // 1-1 a las 02:00 UTC = 31-12 21:00 en Lima → diciembre.
    const { desde, hasta } = rangoMesLima(new Date('2027-01-01T02:00:00Z'));
    expect(desde.toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(hasta.toISOString()).toBe('2027-01-01T05:00:00.000Z');
  });

  it('visitantes y pedidos del mes, con la marca de si tiene la analítica', async () => {
    const prisma: any = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ n: BigInt(340) }])
        .mockResolvedValueOnce([{ n: BigInt(3), ventas: '512.5' }]),
      empresa: { findUnique: jest.fn(async () => ({ plan: { tieneTienda: true } })) },
    };
    const r = await new AnaliticaTiendaService(prisma).muestra(85, new Date('2026-12-12T15:00:00Z'));
    expect(r).toEqual({ mes: '2026-12', visitantes: 340, pedidos: 3, ventas: 512.5, tieneAnalitica: false });
  });
});
