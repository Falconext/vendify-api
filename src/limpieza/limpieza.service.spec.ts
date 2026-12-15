import {
  DIAS_NOTIFICACION_LEIDA,
  DIAS_NOTIFICACION_SIN_LEER,
  LimpiezaService,
  limpiezaJobsEnabled,
  MAX_LOTES,
  TAMANO_LOTE,
} from './limpieza.service';

const AHORA = new Date('2026-12-13T08:30:00Z');
const DIA = 24 * 60 * 60 * 1000;

/** Una tabla en memoria que entiende los `where` que usa la limpieza. */
function tabla(filas: any[]) {
  const cumple = (f: any, where: any): boolean =>
    Object.entries(where).every(([campo, cond]: [string, any]) => {
      if (campo === 'OR') return cond.some((w: any) => cumple(f, w));
      if (cond && typeof cond === 'object' && 'lt' in cond) return f[campo] < cond.lt;
      if (cond && typeof cond === 'object' && 'in' in cond) return cond.in.includes(f[campo]);
      return f[campo] === cond;
    });
  const modelo = {
    filas,
    findMany: jest.fn(async ({ where, take }: any) =>
      modelo.filas
        .filter((f) => cumple(f, where))
        .sort((a, b) => a.id - b.id)
        .slice(0, take)
        .map((f) => ({ id: f.id })),
    ),
    deleteMany: jest.fn(async ({ where }: any) => {
      const antes = modelo.filas.length;
      modelo.filas = modelo.filas.filter((f) => !cumple(f, where));
      return { count: antes - modelo.filas.length };
    }),
  };
  return modelo;
}

function armar(datos: { idempotencia?: any[]; tokens?: any[]; notificaciones?: any[] } = {}) {
  const prisma = {
    idempotenciaApi: tabla(datos.idempotencia ?? []),
    refreshToken: tabla(datos.tokens ?? []),
    notificacion: tabla(datos.notificaciones ?? []),
  };
  const servicio = new LimpiezaService(prisma as any);
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  (servicio as any).logger = logger;
  return { servicio, prisma, logger };
}

const hace = (dias: number) => new Date(AHORA.getTime() - dias * DIA);

describe('limpieza diaria', () => {
  it('borra solo lo vencido y deja lo vigente', async () => {
    const { servicio, prisma, logger } = armar({
      idempotencia: [
        { id: 1, expiraEn: hace(1) },
        { id: 2, expiraEn: hace(-1) },
      ],
      tokens: [
        { id: 1, expiresAt: hace(10) },
        { id: 2, expiresAt: hace(-7) },
      ],
      notificaciones: [
        { id: 1, leida: true, creadoEn: hace(DIAS_NOTIFICACION_LEIDA + 1) },
        { id: 2, leida: true, creadoEn: hace(DIAS_NOTIFICACION_LEIDA - 1) },
        // Sin leer: se conserva más tiempo.
        { id: 3, leida: false, creadoEn: hace(DIAS_NOTIFICACION_LEIDA + 1) },
        { id: 4, leida: false, creadoEn: hace(DIAS_NOTIFICACION_SIN_LEER + 1) },
      ],
    });
    const r = await servicio.limpiar(AHORA);
    expect(r).toEqual({ idempotencia: 1, refreshTokens: 1, notificaciones: 2 });
    expect(prisma.idempotenciaApi.filas.map((f) => f.id)).toEqual([2]);
    expect(prisma.refreshToken.filas.map((f) => f.id)).toEqual([2]);
    expect(prisma.notificacion.filas.map((f) => f.id)).toEqual([2, 3]);
    expect(logger.log).toHaveBeenCalledWith(expect.stringContaining('1 claves de idempotencia'));
  });

  it('va por lotes hasta terminar', async () => {
    const total = TAMANO_LOTE * 2 + 5;
    const { servicio, prisma } = armar({
      tokens: Array.from({ length: total }, (_, i) => ({ id: i + 1, expiresAt: hace(1) })),
    });
    const r = await servicio.limpiar(AHORA);
    expect(r.refreshTokens).toBe(total);
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledTimes(3);
    for (const [args] of prisma.refreshToken.deleteMany.mock.calls) {
      expect(args.where.id.in.length).toBeLessThanOrEqual(TAMANO_LOTE);
      // La condición se repite al borrar: lo renovado entre leer y borrar se salva.
      expect(args.where.expiresAt).toEqual({ lt: AHORA });
    }
  });

  it('tiene tope por noche y no gira en falso si no logra borrar', async () => {
    const { servicio, prisma } = armar();
    prisma.refreshToken.findMany.mockImplementation(async () =>
      Array.from({ length: TAMANO_LOTE }, (_, i) => ({ id: i + 1 })),
    );
    prisma.refreshToken.deleteMany.mockImplementation(async () => ({ count: 0 }));
    await servicio.limpiar(AHORA);
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledTimes(1);

    prisma.refreshToken.deleteMany.mockClear();
    prisma.refreshToken.deleteMany.mockImplementation(async () => ({ count: TAMANO_LOTE }));
    const r = await servicio.limpiar(AHORA);
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledTimes(MAX_LOTES);
    expect(r.refreshTokens).toBe(MAX_LOTES * TAMANO_LOTE);
  });

  it('una tabla que falla no detiene a las demás', async () => {
    const { servicio, prisma, logger } = armar({
      tokens: [{ id: 1, expiresAt: hace(1) }],
      notificaciones: [{ id: 1, leida: true, creadoEn: hace(200) }],
    });
    prisma.idempotenciaApi.findMany.mockRejectedValue(new Error('sin conexión'));
    const r = await servicio.limpiar(AHORA);
    expect(r).toEqual({ idempotencia: 0, refreshTokens: 1, notificaciones: 1 });
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('IdempotenciaApi'));
  });
});

describe('limpieza diaria: apagado', () => {
  const previo = { ...process.env };
  afterEach(() => {
    process.env = { ...previo };
  });

  it('se apaga con su variable y con la de los jobs de SUNAT', () => {
    expect(limpiezaJobsEnabled({})).toBe(true);
    expect(limpiezaJobsEnabled({ LIMPIEZA_JOBS_ENABLED: 'false' })).toBe(false);
    expect(limpiezaJobsEnabled({ SUNAT_JOBS_ENABLED: 'false' })).toBe(false);
    expect(limpiezaJobsEnabled({ SUNAT_JOBS_ENABLED: 'true', LIMPIEZA_JOBS_ENABLED: 'true' })).toBe(true);
  });

  it('apagado: el cron no toca nada', async () => {
    process.env.SUNAT_JOBS_ENABLED = 'false';
    const { servicio, prisma, logger } = armar({ tokens: [{ id: 1, expiresAt: hace(1) }] });
    await expect(servicio.limpiarCron(AHORA)).resolves.toBeUndefined();
    await servicio.limpiarCron(AHORA);
    expect(prisma.refreshToken.findMany).not.toHaveBeenCalled();
    expect(prisma.refreshToken.filas).toHaveLength(1);
    // El aviso sale una sola vez.
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('encendido: el cron limpia', async () => {
    delete process.env.SUNAT_JOBS_ENABLED;
    delete process.env.LIMPIEZA_JOBS_ENABLED;
    const { servicio, prisma } = armar({ tokens: [{ id: 1, expiresAt: hace(1) }] });
    await expect(servicio.limpiarCron(AHORA)).resolves.toMatchObject({ refreshTokens: 1 });
    expect(prisma.refreshToken.filas).toHaveLength(0);
  });
});
