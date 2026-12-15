/**
 * Selección de envíos para el rastreo automático de Shalom.
 *
 * Un despacho de Shalom se crea ANTES de generar la guía, así que su número de
 * orden y su clave quedan en cadena vacía hasta que el empresario la emite. El
 * filtro pedía `not: null`, que a una cadena vacía la deja pasar: esos envíos
 * entraban a cada corrida, fallaban al consultar Shalom y nunca grababan
 * `shalomSyncAt`. Como la cola ordena "los nunca sincronizados primero", se
 * quedaban de primeros para siempre y copaban las plazas de la corrida, dejando
 * sin revisar a los envíos que sí tenían datos (en producción: 264 rotos contra
 * 230 buenos que nunca se procesaron).
 */
import { esLimiteDeConsultas, VerificarEnviosShalomService } from './verificar-envios-shalom.service';

function armar() {
  const findMany = jest.fn().mockResolvedValue([]);
  const prisma: any = { envioDespacho: { findMany } };
  const noop: any = new Proxy({}, { get: () => jest.fn() });
  const service = new VerificarEnviosShalomService(prisma, noop, noop, noop);
  return { service, findMany };
}

/** Aplana el `where` a una lista de condiciones comparables. */
function condiciones(where: any): string[] {
  const out: string[] = [];
  for (const [campo, valor] of Object.entries(where ?? {})) {
    if (campo === 'AND' && Array.isArray(valor)) {
      valor.forEach((c) => out.push(...condiciones(c)));
    } else {
      out.push(`${campo}=${JSON.stringify(valor)}`);
    }
  }
  return out;
}

describe('Rastreo automático de Shalom · a quién consulta', () => {
  it('exige número de orden con contenido, no solo distinto de null', async () => {
    const { service, findMany } = armar();
    await service.execute();
    const cond = condiciones(findMany.mock.calls[0][0].where);
    expect(cond).toContain('nroOrden={"not":null}');
    expect(cond).toContain('nroOrden={"not":""}');
  });

  it('exige clave con contenido, no solo distinta de null', async () => {
    const { service, findMany } = armar();
    await service.execute();
    const cond = condiciones(findMany.mock.calls[0][0].where);
    expect(cond).toContain('claveOrden={"not":null}');
    expect(cond).toContain('claveOrden={"not":""}');
  });

  it('solo mira couriers de Shalom: el reparto propio no se auto-rastrea', async () => {
    const { service, findMany } = armar();
    await service.execute();
    const { where } = findMany.mock.calls[0][0];
    expect(where.transportista.in).toEqual(
      expect.arrayContaining(['SHALOM_PRO', 'SHALOM_COD']),
    );
    expect(where.transportista.in).not.toContain('PROPIOS');
    expect(where.transportista.in).not.toContain('OLVA');
  });

  it('no vuelve a consultar lo ya entregado', async () => {
    const { service, findMany } = armar();
    await service.execute();
    expect(findMany.mock.calls[0][0].where.shalomEntregado).toBe(false);
  });

  it('respeta el opt-in de la empresa', async () => {
    const { service, findMany } = armar();
    await service.execute();
    const { where } = findMany.mock.calls[0][0];
    expect(where.comprobante.empresa.shalomAutoTrackingActivo).toBe(true);
  });

  it('no rastrea envíos de hace más de 45 días: Shalom ya no los encuentra', async () => {
    const { service, findMany } = armar();
    await service.execute();
    const desde: Date = findMany.mock.calls[0][0].where.creadoEn.gte;
    const dias = (Date.now() - desde.getTime()) / (24 * 3600_000);
    expect(Math.round(dias)).toBe(45);
  });
});

describe('Rastreo automático de Shalom · cuota de consultas', () => {
  it('reconoce el 429 del courier, venga como status o como mensaje', () => {
    expect(esLimiteDeConsultas({ mathyuStatus: 429 })).toBe(true);
    expect(esLimiteDeConsultas({ shalomStatus: 429 })).toBe(true);
    expect(esLimiteDeConsultas(new Error('Too many requests'))).toBe(true);
    expect(esLimiteDeConsultas(new Error('No se encontró la guía con esa clave en Shalom.'))).toBe(false);
  });

  it('al primer 429 deja la corrida: los que faltan van en la próxima', async () => {
    jest.useFakeTimers();
    const envios = [1, 2, 3].map((id) => ({ id, nroOrden: `1050000${id}`, claveOrden: 'ABCD', estado: 'EN_CAMINO', comprobante: { id, empresaId: 9 } }));
    const prisma: any = { envioDespacho: { findMany: jest.fn().mockResolvedValue(envios) } };
    const sincronizarEnvio = jest
      .fn()
      .mockResolvedValueOnce({ derivado: { estado: null } })
      .mockRejectedValueOnce(new Error('Too many requests'));
    const noop: any = new Proxy({}, { get: () => jest.fn() });
    const service = new VerificarEnviosShalomService(prisma, { sincronizarEnvio } as any, noop, noop);
    const corrida = service.execute();
    await jest.runAllTimersAsync();
    await corrida;
    expect(sincronizarEnvio).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });
});

describe('Rastreo automático de Shalom · guías que Shalom no encuentra', () => {
  it('las manda al final de la cola para que no tapen a los demás', async () => {
    jest.useFakeTimers();
    const envios = [1, 2].map((id) => ({ id, nroOrden: `1050000${id}`, claveOrden: 'ABCD', estado: 'EN_CAMINO', comprobante: { id, empresaId: 9 } }));
    const update = jest.fn().mockResolvedValue({});
    const prisma: any = { envioDespacho: { findMany: jest.fn().mockResolvedValue(envios), update } };
    const sincronizarEnvio = jest
      .fn()
      .mockRejectedValueOnce(new Error('No se encontró la guía con esa clave en Shalom.'))
      .mockResolvedValueOnce({ derivado: { estado: null } });
    const noop: any = new Proxy({}, { get: () => jest.fn() });
    const service = new VerificarEnviosShalomService(prisma, { sincronizarEnvio } as any, noop, noop);
    const corrida = service.execute();
    await jest.runAllTimersAsync();
    await corrida;
    expect(sincronizarEnvio).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0].where).toEqual({ id: 1 });
    expect(update.mock.calls[0][0].data.shalomSyncAt).toBeInstanceOf(Date);
    jest.useRealTimers();
  });
});

describe('Rastreo de Shalom con el webhook de Mathyu', () => {
  const envio = (extra: any = {}) => ({
    id: 7, nroOrden: '105098265', claveOrden: 'TDHJ', estado: 'EN_CAMINO', agenciaDestino: 'ATOCONGO',
    mathyuSuscritoEn: new Date(), shalomTrackingJson: null,
    comprobante: { id: 70, serie: 'NV01', correlativo: 5, empresaId: 9 }, ...extra,
  });
  const evento = (rawStatuses: string[]) => ({
    id: 'cmx1', type: 'tracking.updated',
    data: {
      carrier: 'shalom', trackingNumber: '105098265', status: 'AT_DESTINATION', delivered: false, deliveredAt: null,
      events: rawStatuses.map((r, i) => ({ status: 'X', rawStatus: r, at: `2026-11-2${i} 10:00:00` })),
    },
  });
  const armarConEnvios = (lista: any[]) => {
    // Lo que avanza relee el envío por id: se responde con el último que
    // devolvió un findMany (o el de la fixture).
    let vistos: any[] = lista;
    const findMany = jest.fn(async () => vistos);
    const prisma: any = {
      envioDespacho: {
        findMany: jest.fn(async (...a: any[]) => { const r = await findMany(...a); vistos = r.length ? r : vistos; return r; }),
        findFirst: jest.fn(async ({ where }: any) => vistos.find((e) => e.id === where.id) ?? envio({ id: where.id })),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    prisma.envioDespacho.findMany.mockResolvedValueOnce = (v: any) => {
      findMany.mockResolvedValueOnce(v);
      return prisma.envioDespacho.findMany;
    };
    // Igual que ShalomService: guardar una lectura llama al avance registrado.
    let avance: any = null;
    const derivar = require('../../shalom/shalom.util').derivarEstadoShalom;
    const shalom: any = {
      alAvanzarEtapa: jest.fn((fn: any) => { avance = fn; }),
      mathyuActivo: jest.fn(() => true),
      guardarTracking: jest.fn(async (id: number, t: any) => {
        const d = derivar(t);
        return { ...d, avanzo: avance ? await avance(id, d.estado) : false };
      }),
      sincronizarEnvio: jest.fn(),
      suscribirEnMathyu: jest.fn(),
    };
    const envioDespacho: any = { update: jest.fn().mockResolvedValue({}) };
    const noop: any = new Proxy({}, { get: () => jest.fn() });
    const svc = new VerificarEnviosShalomService(prisma, shalom, noop, envioDespacho);
    svc.onModuleInit();
    return { svc, prisma, shalom, envioDespacho };
  };

  it('"en destino" pasa el despacho a EN_AGENCIA (y de ahí sale el aviso al cliente)', async () => {
    const { svc, envioDespacho, shalom } = armarConEnvios([envio()]);
    const n = await svc.procesarEventoMathyu(evento(['registrado', 'origen', 'transito', 'destino']) as any);
    expect(n).toBe(1);
    expect(envioDespacho.update).toHaveBeenCalledWith(70, 9, { estado: 'EN_AGENCIA' }, undefined, undefined, { automatico: true });
    expect(shalom.guardarTracking.mock.calls[0][1].eventosMathyu).toBe(4);
  });

  it('busca la guía solo por N° de orden y respeta el opt-in de la empresa', async () => {
    const { svc, prisma } = armarConEnvios([]);
    await svc.procesarEventoMathyu(evento(['transito']) as any);
    const { where } = prisma.envioDespacho.findMany.mock.calls[0][0];
    expect(where.nroOrden).toEqual({ contains: '105098265' });
    expect(where.comprobante.empresa.shalomAutoTrackingActivo).toBe(true);
  });

  it('encuentra la guía aunque la hayan pegado con espacios o guion', async () => {
    const { svc, envioDespacho } = armarConEnvios([envio({ nroOrden: ' 105-098265 ' })]);
    expect(await svc.procesarEventoMathyu(evento(['registrado', 'transito', 'destino']) as any)).toBe(1);
    expect(envioDespacho.update).toHaveBeenCalledWith(70, 9, { estado: 'EN_AGENCIA' }, undefined, undefined, { automatico: true });
  });

  it('no confunde una guía que solo contiene el número', async () => {
    const { svc, envioDespacho } = armarConEnvios([envio({ nroOrden: '1105098265' })]);
    expect(await svc.procesarEventoMathyu(evento(['destino']) as any)).toBe(0);
    expect(envioDespacho.update).not.toHaveBeenCalled();
  });

  it('un aviso con menos eventos no pisa el snapshot, pero su etapa igual avanza', async () => {
    const { svc, shalom, envioDespacho } = armarConEnvios([envio({ shalomTrackingJson: { eventosMathyu: 5 } })]);
    expect(await svc.procesarEventoMathyu(evento(['registrado', 'origen', 'destino']) as any)).toBe(1);
    expect(shalom.guardarTracking).not.toHaveBeenCalled();
    expect(envioDespacho.update).toHaveBeenCalledWith(70, 9, { estado: 'EN_AGENCIA' }, undefined, undefined, { automatico: true });
  });

  it('nunca retrocede: un aviso viejo de "en tránsito" no baja un En agencia', async () => {
    const { svc, envioDespacho } = armarConEnvios([envio({ estado: 'EN_AGENCIA' })]);
    expect(await svc.procesarEventoMathyu(evento(['registrado', 'transito']) as any)).toBe(0);
    expect(envioDespacho.update).not.toHaveBeenCalled();
  });

  it('aviso y modal a la vez: un solo cambio (un solo WhatsApp)', async () => {
    const { svc, prisma, envioDespacho } = armarConEnvios([envio()]);
    // El primero que avanza deja el envío en EN_AGENCIA; el segundo lo relee.
    envioDespacho.update.mockImplementation(async () => {
      prisma.envioDespacho.findFirst.mockResolvedValue(envio({ estado: 'EN_AGENCIA' }));
      return {};
    });
    const [a, b] = await Promise.all([svc.avanzarEnvio(7, 'destino'), svc.avanzarEnvio(7, 'destino')]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(envioDespacho.update).toHaveBeenCalledTimes(1);
  });

  it('el avance relee el envío con el opt-in de la empresa', async () => {
    const { svc, prisma } = armarConEnvios([envio()]);
    await svc.avanzarEnvio(7, 'destino');
    const { where } = prisma.envioDespacho.findFirst.mock.calls[0][0];
    expect(where.id).toBe(7);
    expect(where.comprobante.empresa.shalomAutoTrackingActivo).toBe(true);
    expect(where.transportista.in).toEqual(expect.arrayContaining(['SHALOM_PRO', 'SHALOM_COD', 'SHALOM']));
  });

  it('ignora avisos que no son de Shalom o que no son tracking.updated', async () => {
    const { svc, prisma } = armarConEnvios([envio()]);
    const olva = evento(['destino']);
    (olva.data as any).carrier = 'olva';
    expect(await svc.procesarEventoMathyu(olva as any)).toBe(0);
    expect(await svc.procesarEventoMathyu({ type: 'webhook.test' } as any)).toBe(0);
    expect(prisma.envioDespacho.findMany).not.toHaveBeenCalled();
  });

  describe('suscripción con MATHYU_WEBHOOK_SECRET (cada 5 min)', () => {
    beforeEach(() => { process.env.MATHYU_WEBHOOK_SECRET = 'whsec_x'; jest.useFakeTimers(); });
    afterEach(() => { delete process.env.MATHYU_WEBHOOK_SECRET; jest.useRealTimers(); });

    const correr = async (svc: any) => { const c = svc.suscribirPendientes(); await jest.runAllTimersAsync(); await c; };

    it('suscribe la guía nueva y usa el estado que trae, sin consultarla otra vez', async () => {
      const { svc, prisma, shalom, envioDespacho } = armarConEnvios([]);
      prisma.envioDespacho.findMany.mockResolvedValueOnce([envio({ mathyuSuscritoEn: null })]).mockResolvedValueOnce([]);
      shalom.suscribirEnMathyu.mockResolvedValue({
        tracking: { search: { data: { entregado: false } }, statuses: { data: { destino: { fecha: '2026-11-25 11:32:50' } } } },
      });
      await correr(svc);
      expect(shalom.suscribirEnMathyu).toHaveBeenCalledWith('105098265', 'TDHJ');
      const datos = prisma.envioDespacho.update.mock.calls.map((c: any) => c[0].data);
      expect(datos.some((d: any) => d.mathyuIntentoEn instanceof Date)).toBe(true);
      expect(datos.some((d: any) => d.mathyuSuscritoEn instanceof Date)).toBe(true);
      expect(shalom.sincronizarEnvio).not.toHaveBeenCalled();
      expect(envioDespacho.update).toHaveBeenCalledWith(70, 9, { estado: 'EN_AGENCIA' }, undefined, undefined, { automatico: true });
    });

    it('sin historial en la respuesta usa su estado (AT_DESTINATION → En agencia)', async () => {
      const { svc, prisma, shalom, envioDespacho } = armarConEnvios([]);
      prisma.envioDespacho.findMany.mockResolvedValueOnce([envio({ mathyuSuscritoEn: null })]).mockResolvedValueOnce([]);
      shalom.suscribirEnMathyu.mockResolvedValue({ tracking: null, estado: 'destino' });
      await correr(svc);
      expect(shalom.sincronizarEnvio).not.toHaveBeenCalled();
      expect(envioDespacho.update).toHaveBeenCalledWith(70, 9, { estado: 'EN_AGENCIA' }, undefined, undefined, { automatico: true });
    });

    it('las más nuevas primero y sin las que fallaron hace menos de 3 h (abrir el modal no las atrasa)', async () => {
      const { svc, prisma } = armarConEnvios([]);
      await correr(svc);
      const q = prisma.envioDespacho.findMany.mock.calls[0][0];
      expect(q.orderBy).toEqual({ creadoEn: 'desc' });
      expect(q.where.mathyuSuscritoEn).toBeNull();
      const or = q.where.AND.find((c: any) => c.OR).OR;
      expect(or).toEqual(expect.arrayContaining([{ mathyuIntentoEn: null }]));
      const lt: Date = or.find((c: any) => c.mathyuIntentoEn?.lt).mathyuIntentoEn.lt;
      expect(Math.round((Date.now() - lt.getTime()) / 3600_000)).toBe(3);
      expect(q.take).toBe(8);
    });

    it('"muchos rastreos en cola" corta la corrida y no cuenta como intento fallido', async () => {
      const { svc, prisma, shalom } = armarConEnvios([]);
      prisma.envioDespacho.findMany
        .mockResolvedValueOnce([envio({ id: 1, mathyuSuscritoEn: null }), envio({ id: 2, mathyuSuscritoEn: null })])
        .mockResolvedValueOnce([]);
      shalom.suscribirEnMathyu.mockRejectedValueOnce(new Error('Hay muchos rastreos de Shalom en cola (Shalom admite unos 20 por minuto)'));
      await correr(svc);
      expect(shalom.suscribirEnMathyu).toHaveBeenCalledTimes(1);
      const ultimo = prisma.envioDespacho.update.mock.calls.at(-1)[0];
      expect(ultimo).toEqual({ where: { id: 1 }, data: { mathyuIntentoEn: null } });
    });

    it('revisa por su cuenta las suscritas: en tránsito cada 30 min, registradas cada 2 h, en destino cada 3 h', async () => {
      const { svc, prisma } = armarConEnvios([]);
      await correr(svc);
      const q = prisma.envioDespacho.findMany.mock.calls[1][0];
      expect(q.where.mathyuSuscritoEn).toEqual({ not: null });
      expect(q.take).toBe(8);
      const ramas = q.where.AND.find((c: any) => c.OR).OR;
      const minutosDe = (rama: any) => {
        const lt: Date = rama.AND[1].OR.find((c: any) => c.shalomSyncAt?.lt).shalomSyncAt.lt;
        return Math.round((Date.now() - lt.getTime()) / 60_000);
      };
      expect(ramas[0].AND[0]).toEqual({ shalomEstado: { in: ['origen', 'transito'] } });
      expect(minutosDe(ramas[0])).toBe(30);
      expect(ramas[1].AND[0]).toEqual({ shalomEstado: 'destino' });
      expect(minutosDe(ramas[1])).toBe(180);
      expect(minutosDe(ramas[2])).toBe(120);
    });

    it('la revisión propia que ve "destino" avanza el pedido aunque Mathyu no avise', async () => {
      const { svc, prisma, shalom, envioDespacho } = armarConEnvios([]);
      prisma.envioDespacho.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([envio({ estado: 'EN_CAMINO' })]);
      shalom.sincronizarEnvio.mockImplementation(async (id: number) => ({
        derivado: await shalom.guardarTracking(id, { search: { data: { entregado: false } }, statuses: { data: { destino: { fecha: '2026-11-26 12:31:30' } } } }),
      }));
      await correr(svc);
      expect(shalom.sincronizarEnvio).toHaveBeenCalledWith(7, '105098265', 'TDHJ', 9);
      expect(envioDespacho.update).toHaveBeenCalledWith(70, 9, { estado: 'EN_AGENCIA' }, undefined, undefined, { automatico: true });
    });

    it('al tercer intento fallido avisa al negocio que revise N° y clave (una sola vez)', async () => {
      const { svc, prisma, shalom } = armarConEnvios([]);
      const notificarAdminsEmpresa = jest.fn().mockResolvedValue(undefined);
      (svc as any).notificaciones = { notificarAdminsEmpresa };
      shalom.suscribirEnMathyu.mockRejectedValue(new Error('No se encontró la guía con esa clave en Shalom.'));
      for (const previos of [0, 1, 2, 3]) {
        prisma.envioDespacho.findMany
          .mockResolvedValueOnce([envio({ mathyuSuscritoEn: null, mathyuIntentosFallidos: previos })])
          .mockResolvedValueOnce([]);
        await correr(svc);
      }
      const intentos = prisma.envioDespacho.update.mock.calls.map((c: any) => c[0].data.mathyuIntentosFallidos).filter(Boolean);
      expect(intentos).toEqual([1, 2, 3, 4]);
      expect(notificarAdminsEmpresa).toHaveBeenCalledTimes(1);
      const aviso = notificarAdminsEmpresa.mock.calls[0][0];
      expect(aviso.empresaId).toBe(9);
      expect(aviso.titulo).toContain('NV01-00000005');
      expect(aviso.mensaje).toContain('105098265');
      expect(aviso.mensaje).toContain('Editar despacho');
    });

    it('con webhook la corrida de cada 30 min ya no consulta', async () => {
      const { svc, prisma } = armarConEnvios([]);
      await svc.execute();
      expect(prisma.envioDespacho.findMany).not.toHaveBeenCalled();
    });

    it('si Mathyu no está configurado, la corrida de 30 min vuelve a consultar ella misma', async () => {
      const { svc, prisma, shalom } = armarConEnvios([]);
      shalom.mathyuActivo.mockReturnValue(false);
      await svc.execute();
      expect(prisma.envioDespacho.findMany).toHaveBeenCalled();
      await correr(svc);
      expect(shalom.suscribirEnMathyu).not.toHaveBeenCalled();
    });
  });
});
