import { agenciaShalomDesdeMathyu, trackingShalomDesdeMathyu, MathyuClient } from './mathyu.client';
import { derivarEstadoShalom } from '../../shalom/shalom.util';

const agencia = {
  code: '108', name: 'CARABAYLLO  ESTABLO', department: 'LIMA', province: 'LIMA', district: 'CARABAYLLO',
  address: 'AV. TUPAC AMARU 441', ubigeo: '150106', latitude: -11.9, longitude: -77.03,
  airService: true, receivesShipments: true, sendsShipments: true,
};

describe('agenciaShalomDesdeMathyu', () => {
  it('misma forma que la agencia de .lat (terId = code, label nombre - prov - dep)', () => {
    expect(agenciaShalomDesdeMathyu(agencia)).toMatchObject({
      terId: '108', nombre: 'CARABAYLLO ESTABLO', departamento: 'LIMA', provincia: 'LIMA', distrito: 'CARABAYLLO',
      estado: 'ACTIVO', aereo: true, label: 'CARABAYLLO ESTABLO - LIMA - LIMA', latitud: '-11.9',
    });
  });
  it('agencia que no recibe envíos queda INACTIVA', () => {
    expect(agenciaShalomDesdeMathyu({ ...agencia, receivesShipments: false }).estado).toBe('INACTIVO');
  });
});

describe('trackingShalomDesdeMathyu', () => {
  const enTransito = {
    carrier: 'shalom', trackingNumber: '104431633', status: 'IN_TRANSIT', delivered: false, deliveredAt: null,
    events: [
      { status: 'REGISTERED', rawStatus: 'registrado', at: '2026-11-19 17:50:56' },
      { status: 'REGISTERED', rawStatus: 'origen', at: '2026-11-18 17:50:56' },
      { status: 'IN_TRANSIT', rawStatus: 'transito', at: '2026-11-18 21:09:05' },
    ],
  };
  it('arma statuses por etapa y derivarEstadoShalom lo entiende', () => {
    const t = trackingShalomDesdeMathyu(enTransito);
    expect(t.statuses.data).toEqual({
      registrado: { fecha: '2026-11-19 17:50:56' },
      origen: { fecha: '2026-11-18 17:50:56' },
      transito: { fecha: '2026-11-18 21:09:05' },
    });
    expect(derivarEstadoShalom(t)).toEqual({ estado: 'transito', entregado: false, oseId: null });
  });
  it('entregado por bandera aunque falte el evento', () => {
    const t = trackingShalomDesdeMathyu({ ...enTransito, delivered: true, deliveredAt: '2026-11-20 10:00:00' });
    expect(derivarEstadoShalom(t)).toMatchObject({ estado: 'entregado', entregado: true });
    expect(t.statuses.data.entregado).toEqual({ fecha: '2026-11-20 10:00:00' });
  });
  it('solo registrado', () => {
    const t = trackingShalomDesdeMathyu({ ...enTransito, events: [enTransito.events[0]] });
    expect(derivarEstadoShalom(t).estado).toBe('registrado');
  });
});

describe('MathyuClient', () => {
  const conEnv = (fn: () => Promise<void>) => async () => {
    const antes = process.env.MATHYU_API_KEY;
    process.env.MATHYU_API_KEY = 'sk_test';
    try { await fn(); } finally { process.env.MATHYU_API_KEY = antes; }
  };
  it('sin MATHYU_API_KEY no está activo', () => {
    const antes = process.env.MATHYU_API_KEY; delete process.env.MATHYU_API_KEY;
    expect(new MathyuClient().activo).toBe(false);
    process.env.MATHYU_API_KEY = antes;
  });
  it('manda la key y traduce la lista', conEnv(async () => {
    const pedir = jest.fn(async (url: string, init: RequestInit) => ({ ok: true, json: async () => [agencia] }) as any);
    const c = new MathyuClient(pedir);
    const r = await c.agenciasShalom();
    expect(r[0].terId).toBe('108');
    expect(pedir.mock.calls[0][0]).toMatch(/\/shalom\/agencies$/);
    expect((pedir.mock.calls[0][1].headers as any)['x-api-key']).toBe('sk_test');
  }));
  it('un 5xx de Mathyu se marca como caída; un 400 no', conEnv(async () => {
    const con = (status: number) => new MathyuClient(async () => ({ ok: false, status, text: async () => '{"message":"x"}' }) as any);
    await expect(con(503).trackShalom('1', 'A')).rejects.toMatchObject({ courierCaido: true, mathyuStatus: 503 });
    await expect(con(400).trackShalom('1', 'A')).rejects.toMatchObject({ courierCaido: false, mathyuStatus: 400 });
  }));
});

import { paqueteMathyu } from './mathyu.client';

describe('paqueteMathyu', () => {
  it('traduce los tamaños del despacho', () => {
    expect(['SOBRE', 'XXS', 'XS', 'S', 'M', 'L', null, 'raro'].map(paqueteMathyu))
      .toEqual(['envelope', 'xxs', 'xs', 's', 'm', 'l', 'xs', 'xs']);
  });
});

describe('MathyuClient — keys y cuenta Pro', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });

  it('una key por producto, con MATHYU_API_KEY de comodín', () => {
    delete process.env.MATHYU_API_KEY; delete process.env.MATHYU_SHALOM_API_KEY; delete process.env.MATHYU_OLVA_API_KEY;
    const c = new MathyuClient();
    expect(c.activoPara('shalom')).toBe(false);
    process.env.MATHYU_OLVA_API_KEY = 'sk_olva';
    expect(c.activoPara('olva')).toBe(true);
    expect(c.activoPara('shalom')).toBe(false);
    process.env.MATHYU_API_KEY = 'sk_todas';
    expect(c.key('shalom')).toBe('sk_todas');
    expect(c.key('olva')).toBe('sk_olva');
  });

  it('conecta la cuenta del negocio antes de crear la guía y no la reconecta si es la misma', async () => {
    process.env.MATHYU_SHALOM_API_KEY = 'sk';
    const llamadas: string[] = [];
    const pedir = jest.fn(async (url: string, init: RequestInit) => {
      llamadas.push(`${init.method} ${url.replace(/.*\/v1/, '')}`);
      return { ok: true, json: async () => ({ orderNumber: '1', orderCode: 'ABCD', oseId: '9' }), headers: new Headers() } as any;
    });
    const c = new MathyuClient(pedir);
    const a = { email: 'a@x.com', password: 'p' }, b = { email: 'b@x.com', password: 'q' };
    const input: any = { origin: '1', destination: '2', package: 'xs', payer: 'sender', recipient: {} };
    // Dos negocios a la vez: van en fila y la cuenta se cambia entre medio.
    await Promise.all([c.crearGuiaShalom(a, input), c.crearGuiaShalom(b, input), c.crearGuiaShalom(b, input)]);
    expect(llamadas).toEqual([
      'PUT /shalom/pro/account', 'POST /shalom/shipments',
      'PUT /shalom/pro/account', 'POST /shalom/shipments',
      'POST /shalom/shipments',
    ]);
  });

  it('un 400 de validación devuelve el detalle por campo', async () => {
    process.env.MATHYU_SHALOM_API_KEY = 'sk';
    const c = new MathyuClient(async () => ({
      ok: false, status: 400,
      text: async () => JSON.stringify({ message: 'Los datos enviados no son válidos', errors: [{ path: 'recipient.phone', message: 'debe ser un celular de 9 dígitos' }] }),
    }) as any);
    await expect(c.trackShalom('1', 'ABCD')).rejects.toThrow('debe ser un celular de 9 dígitos');
  });
});
