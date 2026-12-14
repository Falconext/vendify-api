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
    const prisma: any = { envioDespacho: { findMany: jest.fn().mockResolvedValue(lista), update: jest.fn().mockResolvedValue({}) } };
    const shalom: any = {
      guardarTracking: jest.fn(async (_id: number, t: any) => require('../../shalom/shalom.util').derivarEstadoShalom(t)),
      sincronizarEnvio: jest.fn(),
      suscribirEnMathyu: jest.fn(),
    };
    const envioDespacho: any = { update: jest.fn().mockResolvedValue({}) };
    const noop: any = new Proxy({}, { get: () => jest.fn() });
    return { svc: new VerificarEnviosShalomService(prisma, shalom, noop, envioDespacho), prisma, shalom, envioDespacho };
  };

  it('"en destino" pasa el despacho a EN_AGENCIA (y de ahí sale el aviso al cliente)', async () => {
    const { svc, envioDespacho, shalom } = armarConEnvios([envio()]);
    const n = await svc.procesarEventoMathyu(evento(['registrado', 'origen', 'transito', 'destino']) as any);
    expect(n).toBe(1);
    expect(envioDespacho.update).toHaveBeenCalledWith(70, 9, { estado: 'EN_AGENCIA' });
    expect(shalom.guardarTracking.mock.calls[0][1].eventosMathyu).toBe(4);
  });

  it('busca la guía solo por N° de orden y respeta el opt-in de la empresa', async () => {
    const { svc, prisma } = armarConEnvios([]);
    await svc.procesarEventoMathyu(evento(['transito']) as any);
    const { where } = prisma.envioDespacho.findMany.mock.calls[0][0];
    expect(where.nroOrden).toBe('105098265');
    expect(where.comprobante.empresa.shalomAutoTrackingActivo).toBe(true);
    expect(where.shalomEntregado).toBe(false);
  });

  it('un reintento viejo (menos eventos que lo guardado) no pisa nada', async () => {
    const { svc, shalom, envioDespacho } = armarConEnvios([envio({ shalomTrackingJson: { eventosMathyu: 5 } })]);
    await svc.procesarEventoMathyu(evento(['registrado', 'origen', 'transito']) as any);
    expect(shalom.guardarTracking).not.toHaveBeenCalled();
    expect(envioDespacho.update).not.toHaveBeenCalled();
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
      expect(envioDespacho.update).toHaveBeenCalledWith(70, 9, { estado: 'EN_AGENCIA' });
    });

    it('sin historial en la respuesta usa su estado (AT_DESTINATION → En agencia)', async () => {
      const { svc, prisma, shalom, envioDespacho } = armarConEnvios([]);
      prisma.envioDespacho.findMany.mockResolvedValueOnce([envio({ mathyuSuscritoEn: null })]).mockResolvedValueOnce([]);
      shalom.suscribirEnMathyu.mockResolvedValue({ tracking: null, estado: 'destino' });
      await correr(svc);
      expect(shalom.sincronizarEnvio).not.toHaveBeenCalled();
      expect(envioDespacho.update).toHaveBeenCalledWith(70, 9, { estado: 'EN_AGENCIA' });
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

    it('con webhook la corrida de cada 30 min ya no consulta', async () => {
      const { svc, prisma } = armarConEnvios([]);
      await svc.execute();
      expect(prisma.envioDespacho.findMany).not.toHaveBeenCalled();
    });
  });
});
