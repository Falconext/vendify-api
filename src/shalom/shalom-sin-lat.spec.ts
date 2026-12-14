import { ShalomLatService } from './shalom-lat.service';
import { ShalomService } from './shalom.service';
import { esLatSinPlan, mensajeDocumentoNoDisponible } from './respaldo-lat';

/**
 * 06-12: shalom-api.lat responde 403 "El plan ha expirado" a todo y el negocio
 * ya no trabaja con .lat. Nada debe depender de él ni mostrar ese texto.
 */
const json = (data: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => data,
  text: async () => JSON.stringify(data),
  headers: new Map([['content-type', 'application/pdf']]),
  arrayBuffer: async () => new ArrayBuffer(3),
});
const PLAN_EXPIRADO = { error: 'El plan ha expirado' };
const agenciaMathyu = (code: string, name: string) => ({ code, name, department: 'LIMA', province: 'LIMA', district: 'LIMA' });
const esLat = (url: string) => url.includes('shalom-api.lat');

describe('esLatSinPlan / mensajeDocumentoNoDisponible', () => {
  it('reconoce el 403 de plan expirado y nada más', () => {
    expect(esLatSinPlan({ shalomStatus: 403, message: 'El plan ha expirado' })).toBe(true);
    expect(esLatSinPlan({ latNoDisponible: true })).toBe(true);
    expect(esLatSinPlan({ shalomStatus: 403, message: 'Tu plan permite 0 instancias' })).toBe(false);
    expect(esLatSinPlan({ shalomStatus: 404, message: 'expirado' })).toBe(false);
  });

  it('dice dónde bajar el documento a mano', () => {
    expect(mensajeDocumentoNoDisponible('ticket', '106722228', 'DWKH')).toBe(
      'Shalom no entregó el comprobante ahora. Descárgalo en pro.shalom.pe con la orden 106722228 y clave DWKH.',
    );
    expect(mensajeDocumentoNoDisponible('label', '106722228', 'DWKH')).toMatch(/^Shalom no entregó el rótulo ahora/);
  });
});

describe('ShalomLatService sin .lat (plan expirado, 06-12)', () => {
  const original = global.fetch;
  const envAntes = { ...process.env };
  beforeEach(() => {
    process.env.MATHYU_SHALOM_API_KEY = 'k-test';
    process.env.SHALOM_LAT_API_KEY = 'lat-test';
    delete process.env.SHALOM_LAT;
  });
  afterEach(() => {
    global.fetch = original;
    process.env = { ...envAntes };
    jest.useRealTimers();
  });

  /** Prisma mínimo con la tabla CatalogoCourier en memoria. */
  const prismaCon = (fila: { data: any[]; actualizadoEn: Date } | null) => {
    const tabla: Record<string, any> = fila ? { SHALOM: { courier: 'SHALOM', ...fila } } : {};
    return {
      tabla,
      catalogoCourier: {
        findUnique: jest.fn(async ({ where }) => tabla[where.courier] ?? null),
        upsert: jest.fn(async ({ where, create }) => {
          tabla[where.courier] = { ...create, actualizadoEn: new Date() };
        }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
  };
  const servicio = (prisma?: any) => {
    const s: any = new ShalomLatService(prisma);
    s.pausaReintentoAgenciasMs = () => 1;
    return s;
  };

  it('agencias: Mathyu 500 y .lat sin plan → la lista guardada, sin "El plan ha expirado"', async () => {
    const hace2dias = new Date(Date.now() - 48 * 3_600_000);
    const prisma = prismaCon({ data: [agenciaMathyu('7', 'LIMA CENTRO')], actualizadoEn: hace2dias });
    const f = jest.fn(async (url: string) => (esLat(url) ? json(PLAN_EXPIRADO, 403) : json({ message: 'Ocurrió un error inesperado' }, 500)));
    global.fetch = f as any;
    const s = servicio(prisma);
    const r = await s.getAgencias();
    expect(r.success).toBe(true);
    expect(r.data).toHaveLength(1);
    expect(r.respaldo).toMatchObject({ origen: 'guardada' });
    expect(JSON.stringify(r)).not.toMatch(/plan ha expirado/i);
    // 3 intentos a Mathyu (reintento con backoff) y 1 a .lat, que queda en pausa.
    expect(f.mock.calls.filter(([u]) => !esLat(u))).toHaveLength(3);
    expect(f.mock.calls.filter(([u]) => esLat(u))).toHaveLength(1);
    expect(s.latDisponible()).toBe(false);
  });

  it('agencias: tras una lista buena de Mathyu, si Mathyu cae se sigue mostrando esa lista al instante', async () => {
    const prisma = prismaCon(null);
    let mathyuArriba = true;
    const f = jest.fn(async (url: string) => {
      if (esLat(url)) return json(PLAN_EXPIRADO, 403);
      return mathyuArriba ? json([agenciaMathyu('7', 'LIMA CENTRO'), agenciaMathyu('582', 'CUSCO')]) : json({ message: 'caído' }, 503);
    });
    global.fetch = f as any;
    const s = servicio(prisma);
    expect((await s.getAgencias()).total).toBe(2);
    await new Promise((r) => setImmediate(r));
    expect(prisma.catalogoCourier.upsert).toHaveBeenCalledTimes(1);

    // Reinicio del servidor 13 h después (la lista guardada ya no es "fresca") con Mathyu caído.
    prisma.tabla.SHALOM.actualizadoEn = new Date(Date.now() - 13 * 3_600_000);
    mathyuArriba = false;
    const reiniciado = servicio(prisma);
    const r = await reiniciado.getAgencias();
    expect(r.data.map((a: any) => a.terId)).toEqual(['7', '582']);
    expect(r.respaldo).toMatchObject({ origen: 'guardada' });
    expect(r.caida?.caido).toBe(true);

    // El siguiente pedido no vuelve a esperar a Mathyu: responde ya con la lista.
    const antes = f.mock.calls.length;
    const t0 = Date.now();
    const r2 = await reiniciado.getAgencias();
    expect(r2.total).toBe(2);
    expect(Date.now() - t0).toBeLessThan(200);
    // (el reintento en segundo plano puede haber salido, pero no se esperó)
    expect(f.mock.calls.length - antes).toBeLessThanOrEqual(3);
  });

  it('agencias: lista guardada de menos de 12 h tras reiniciar → no se pide a Mathyu', async () => {
    const prisma = prismaCon({ data: [agenciaMathyu('7', 'LIMA CENTRO')], actualizadoEn: new Date(Date.now() - 3_600_000) });
    const f = jest.fn();
    global.fetch = f as any;
    const r = await servicio(prisma).getAgencias();
    expect(r).toMatchObject({ success: true, total: 1 });
    expect(r.respaldo).toBeUndefined();
    expect(f).not.toHaveBeenCalled();
  });

  it('agencias: si Mathyu se cuelga, con lista guardada responde antes del corte del panel (12 s)', async () => {
    const prisma = prismaCon({ data: [agenciaMathyu('7', 'LIMA CENTRO')], actualizadoEn: new Date(Date.now() - 48 * 3_600_000) });
    global.fetch = jest.fn(() => new Promise(() => undefined)) as any; // nunca responde
    const s = servicio(prisma);
    s.ESPERA_CON_RESPALDO_MS = 50;
    const r = await s.getAgencias();
    expect(r).toMatchObject({ success: true, total: 1, respaldo: { origen: 'guardada' } });
  });

  it('agencias: un éxito de Mathyu después de una caída renueva la lista guardada', async () => {
    const prisma = prismaCon({ data: [agenciaMathyu('7', 'VIEJA')], actualizadoEn: new Date(Date.now() - 48 * 3_600_000) });
    let llamadas = 0;
    global.fetch = jest.fn(async (url: string) => {
      if (esLat(url)) return json(PLAN_EXPIRADO, 403);
      llamadas++;
      return llamadas <= 3 ? json({ message: 'x' }, 500) : json([agenciaMathyu('7', 'NUEVA'), agenciaMathyu('8', 'OTRA')]);
    }) as any;
    const s = servicio(prisma);
    expect((await s.getAgencias()).respaldo).toBeDefined();
    s.agenciasPausaHasta = 0; // pasó el minuto de pausa
    const r = await s.getAgencias();
    expect(r.respaldo).toBeUndefined();
    expect(r.total).toBe(2);
    await new Promise((res) => setImmediate(res));
    expect(prisma.tabla.SHALOM.total).toBe(2);
  });

  it('rastreo: Mathyu 503 y .lat sin plan → el mensaje es el de Mathyu, no "El plan ha expirado"', async () => {
    global.fetch = jest.fn(async (url: string) =>
      esLat(url) ? json(PLAN_EXPIRADO, 403) : json({ message: 'Shalom está limitando las consultas' }, 503),
    ) as any;
    const s = servicio();
    const e1: any = await s.track('106722228', 'DWKH').catch((e: any) => e);
    expect(e1.getStatus()).toBe(503);
    expect(e1.getResponse().message).toMatch(/Shalom está limitando las consultas/);
    expect(e1.getResponse().message).not.toMatch(/plan ha expirado/i);
    // Con .lat ya en pausa ni se le pregunta.
    const f = global.fetch as jest.Mock;
    f.mockClear();
    const e2: any = await s.track('106722228', 'DWKH').catch((e: any) => e);
    expect(e2.getResponse().message).toMatch(/limitando/);
    expect(f.mock.calls.some(([u]) => esLat(u))).toBe(false);
  });

  it('documento por .lat sin plan → error "no disponible" (lo traduce ShalomService)', async () => {
    global.fetch = jest.fn().mockResolvedValue(json(PLAN_EXPIRADO, 403)) as any;
    const e: any = await servicio().ticketImage('106722228', 'DWKH', 'inst-1').catch((x: any) => x);
    expect(e.latNoDisponible).toBe(true);
    expect(String(e.message)).not.toMatch(/plan ha expirado/i);
  });

  it('cotización por .lat sin plan → mensaje propio, no el de .lat', async () => {
    global.fetch = jest.fn().mockResolvedValue(json(PLAN_EXPIRADO, 403)) as any;
    const e: any = await servicio().quote(7, 582).catch((x: any) => x);
    expect(e.message).not.toMatch(/plan ha expirado/i);
    expect(e.message).toMatch(/cotización/);
  });

  it('SHALOM_LAT=off lo apaga sin llamarlo', async () => {
    process.env.SHALOM_LAT = 'off';
    const f = jest.fn();
    global.fetch = f as any;
    await servicio().quote(7, 582).catch(() => undefined);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('ShalomService · comprobante y rótulo sin .lat (ELEINN 106722228, 06-12)', () => {
  const pdf = { buffer: Buffer.from('%PDF'), contentType: 'application/pdf' };
  const build = (opts: { envio?: any; latDisponible?: boolean; documento?: jest.Mock } = {}) => {
    const mathyu = { activo: true, documentoShalom: opts.documento ?? jest.fn().mockResolvedValue(pdf) };
    const lat: any = {
      mathyuCliente: mathyu,
      latDisponible: jest.fn().mockReturnValue(opts.latDisponible ?? false),
      ticketImage: jest.fn().mockRejectedValue(Object.assign(new Error('no disponible'), { latNoDisponible: true })),
      label: jest.fn().mockRejectedValue(Object.assign(new Error('no disponible'), { latNoDisponible: true })),
    };
    const prisma: any = {
      empresa: {
        findUnique: jest.fn().mockResolvedValue({ id: 86, shalomEmail: 'eleinn@correo.com', shalomPassword: 'x', shalomInstanceId: 'inst-86' }),
      },
      envioDespacho: {
        findFirst: jest.fn().mockResolvedValue(opts.envio === undefined ? { id: 4701, shalomOseId: null, shalomTrackingJson: { respaldo: 'mathyu', ose_id: null } } : opts.envio),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    return { svc: new ShalomService(prisma, lat), lat, mathyu, prisma };
  };

  it('guía sin ose_id (hecha a mano en Shalom Pro) → dónde bajarla, sin llamar a .lat sin plan', async () => {
    const { svc, lat, mathyu } = build();
    await expect(svc.ticketImage('106722228', 'DWKH', 86)).rejects.toThrow(
      'Shalom no entregó el comprobante ahora. Descárgalo en pro.shalom.pe con la orden 106722228 y clave DWKH.',
    );
    await expect(svc.label('106722228', 'DWKH', 86)).rejects.toThrow(/Shalom no entregó el rótulo ahora\. Descárgalo en pro\.shalom\.pe/);
    expect(mathyu.documentoShalom).not.toHaveBeenCalled();
    expect(lat.ticketImage).not.toHaveBeenCalled();
  });

  it('si .lat parecía disponible pero responde sin plan → el mismo mensaje claro', async () => {
    const { svc, lat } = build({ latDisponible: true });
    const e: any = await svc.ticketImage('106722228', 'DWKH', 86).catch((x) => x);
    expect(lat.ticketImage).toHaveBeenCalled();
    expect(e.message).toMatch(/pro\.shalom\.pe con la orden 106722228 y clave DWKH/);
    expect(e.message).not.toMatch(/plan ha expirado/i);
  });

  it('ose_id que dejó un rastreo viejo → baja por Mathyu y queda guardado en el despacho', async () => {
    const { svc, mathyu, prisma } = build({ envio: { id: 4701, shalomOseId: null, shalomTrackingJson: { ose_id: '9876543' } } });
    const r = await svc.ticketImage('106722228', 'DWKH', 86);
    expect(r).toBe(pdf);
    expect(mathyu.documentoShalom).toHaveBeenCalledWith(expect.objectContaining({ cuenta: 'emp-86' }), '9876543', 'ticket');
    expect(prisma.envioDespacho.update).toHaveBeenCalledWith({ where: { id: 4701 }, data: { shalomOseId: '9876543' } });
  });

  it('ose_id que manda el panel → baja por Mathyu y se guarda si sirvió', async () => {
    const { svc, mathyu, prisma } = build();
    await svc.label('106722228', 'DWKH', 86, '5550001');
    expect(mathyu.documentoShalom).toHaveBeenCalledWith(expect.anything(), '5550001', 'label');
    expect(prisma.envioDespacho.update).toHaveBeenCalledWith({ where: { id: 4701 }, data: { shalomOseId: '5550001' } });
  });

  it('con el ose_id ya guardado no se vuelve a escribir', async () => {
    const { svc, prisma } = build({ envio: { id: 4701, shalomOseId: '111', shalomTrackingJson: null } });
    await svc.ticketImage('106722228', 'DWKH', 86);
    expect(prisma.envioDespacho.update).not.toHaveBeenCalled();
  });

  it('Mathyu 500 al bajar el documento y .lat sin plan → mensaje claro, no se guarda el ose', async () => {
    const documento = jest.fn().mockRejectedValue(Object.assign(new Error('Ocurrió un error inesperado'), { mathyuStatus: 500, courierCaido: true }));
    const { svc, prisma } = build({ documento, envio: { id: 4701, shalomOseId: null, shalomTrackingJson: null } });
    await expect(svc.ticketImage('106722228', 'DWKH', 86, '222')).rejects.toThrow(/Descárgalo en pro\.shalom\.pe/);
    expect(prisma.envioDespacho.update).not.toHaveBeenCalled();
  });

  it('sin cuenta Shalom Pro conectada pide conectarla', async () => {
    const { svc, prisma } = build();
    prisma.empresa.findUnique.mockResolvedValue({ id: 86, shalomEmail: null, shalomPassword: null, shalomInstanceId: null });
    await expect(svc.ticketImage('106722228', 'DWKH', 86)).rejects.toThrow(/Conecta tu cuenta Shalom Pro/);
  });
});
