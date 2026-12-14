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

  // i-Touch 10-12: Mathyu empezó a mandar en_destino sin `at`; el pedido se
  // quedaba en "registrado" y no salía el aviso de llegada.
  it.each([
    ['en_destino', 'destino'],
    ['en_transito', 'transito'],
    ['en_origen', 'origen'],
    ['EN DESTINO', 'destino'],
  ])('rawStatus %s sin fecha cuenta como %s', (rawStatus, etapa) => {
    const t = trackingShalomDesdeMathyu({
      carrier: 'shalom', trackingNumber: '1', status: '', delivered: false, deliveredAt: null,
      events: [{ status: '', rawStatus } as any],
    });
    expect(derivarEstadoShalom(t).estado).toBe(etapa);
  });

  it('en_destino con fecha conserva la fecha', () => {
    const t = trackingShalomDesdeMathyu({
      ...enTransito,
      events: [...enTransito.events, { status: 'AT_DESTINATION', rawStatus: 'en_destino', at: '2026-12-10 12:00:00' }],
    });
    expect(t.statuses.data.destino).toEqual({ fecha: '2026-12-10 12:00:00' });
    expect(derivarEstadoShalom(t).estado).toBe('destino');
  });

  it('un rawStatus desconocido usa el status normalizado del evento', () => {
    const t = trackingShalomDesdeMathyu({
      carrier: 'shalom', trackingNumber: '1', status: '', delivered: false, deliveredAt: null,
      events: [{ status: 'AT_DESTINATION', rawStatus: 'llego_agencia', at: '2026-12-10 12:00:00' }],
    });
    expect(derivarEstadoShalom(t).estado).toBe('destino');
  });

  it('sin eventos, el estado general de la guía', () => {
    const t = trackingShalomDesdeMathyu({
      carrier: 'shalom', trackingNumber: '1', status: 'AT_DESTINATION', delivered: false, deliveredAt: null, events: [],
    });
    expect(derivarEstadoShalom(t).estado).toBe('destino');
  });

  it('una etapa con fecha no se pisa con la misma etapa sin fecha', () => {
    const t = trackingShalomDesdeMathyu({
      ...enTransito,
      events: [{ status: '', rawStatus: 'transito', at: '2026-11-18 21:09:05' }, { status: '', rawStatus: 'en_transito' } as any],
    });
    expect(t.statuses.data.transito).toEqual({ fecha: '2026-11-18 21:09:05' });
  });

  it('demora no es una etapa', () => {
    const t = trackingShalomDesdeMathyu({ ...enTransito, events: [...enTransito.events, { status: '', rawStatus: 'demora' } as any] });
    expect(derivarEstadoShalom(t).estado).toBe('transito');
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

  it('pregunta qué cuenta está conectada y solo la cambia si es otra', async () => {
    process.env.MATHYU_SHALOM_API_KEY = 'sk';
    let conectada: string | null = null;
    const llamadas: string[] = [];
    const pedir = jest.fn(async (url: string, init: RequestInit) => {
      const ruta = `${init.method} ${url.replace(/.*\/v1/, '')}`;
      llamadas.push(ruta);
      if (ruta === 'GET /shalom/pro/account') {
        return conectada
          ? ({ ok: true, json: async () => ({ email: conectada }) } as any)
          : ({ ok: false, status: 404, text: async () => '{"message":"Primero conecta tu cuenta"}' } as any);
      }
      if (ruta === 'PUT /shalom/pro/account') conectada = JSON.parse(String(init.body)).email;
      return { ok: true, json: async () => ({ orderNumber: '1', orderCode: 'ABCD', oseId: '9' }), headers: new Headers() } as any;
    });
    const c = new MathyuClient(pedir);
    const a = { email: 'a@x.com', password: 'p' }, b = { email: 'b@x.com', password: 'q' };
    const input: any = { origin: '1', destination: '2', package: 'xs', payer: 'sender', recipient: {} };
    await Promise.all([c.crearGuiaShalom(a, input), c.crearGuiaShalom(b, input), c.crearGuiaShalom(b, input)]);
    expect(llamadas).toEqual([
      'GET /shalom/pro/account', 'PUT /shalom/pro/account', 'POST /shalom/shipments',
      'GET /shalom/pro/account', 'PUT /shalom/pro/account', 'POST /shalom/shipments',
      'GET /shalom/pro/account', 'POST /shalom/shipments',
    ]);
    // Otro servidor cambió la cuenta por detrás: se detecta y se vuelve a conectar.
    conectada = 'otro@x.com';
    llamadas.length = 0;
    await c.crearGuiaShalom(b, input);
    expect(llamadas).toEqual(['GET /shalom/pro/account', 'PUT /shalom/pro/account', 'POST /shalom/shipments']);
  });

  it('plan Plataforma: cada negocio usa su cuenta y solo la conecta la primera vez', async () => {
    process.env.MATHYU_SHALOM_API_KEY = 'sk';
    const cuentas: Record<string, string> = {};
    const llamadas: string[] = [];
    const cuerpos: any[] = [];
    const pedir = jest.fn(async (url: string, init: RequestInit) => {
      const ruta = `${init.method} ${url.replace(/.*\/v1/, '')}`;
      llamadas.push(ruta);
      if (ruta === 'GET /shalom/pro/accounts') {
        return { ok: true, json: async () => Object.entries(cuentas).map(([account, email]) => ({ account, email })) } as any;
      }
      const m = /^PUT \/shalom\/pro\/accounts\/(.+)$/.exec(ruta);
      if (m) cuentas[m[1]] = JSON.parse(String(init.body)).email;
      if (ruta === 'POST /shalom/shipments') cuerpos.push(JSON.parse(String(init.body)));
      return { ok: true, json: async () => ({ orderNumber: '1', orderCode: 'ABCD', oseId: '9' }), arrayBuffer: async () => new ArrayBuffer(1), headers: new Headers() } as any;
    });
    const c = new MathyuClient(pedir);
    const a = { email: 'a@x.com', password: 'p', cuenta: 'emp-21' }, b = { email: 'b@x.com', password: 'q', cuenta: 'emp-89' };
    const input: any = { origin: '1', destination: '2', package: 'xs', payer: 'sender', recipient: {} };
    await c.crearGuiaShalom(a, input);
    await c.crearGuiaShalom(b, input);
    await c.crearGuiaShalom(a, input);
    expect(llamadas).toEqual([
      'GET /shalom/pro/accounts', 'PUT /shalom/pro/accounts/emp-21', 'POST /shalom/shipments',
      'GET /shalom/pro/accounts', 'PUT /shalom/pro/accounts/emp-89', 'POST /shalom/shipments',
      // La de A ya estaba conectada: no se vuelve a ingresar a Shalom.
      'GET /shalom/pro/accounts', 'POST /shalom/shipments',
    ]);
    expect(cuerpos.map((x) => x.account)).toEqual(['emp-21', 'emp-89', 'emp-21']);
    // Nunca toca la cuenta única de antes.
    expect(llamadas.some((l) => / \/shalom\/pro\/account$/.test(l))).toBe(false);

    // El negocio cambió de correo de Shalom Pro: se reconecta su cuenta.
    llamadas.length = 0;
    await c.crearGuiaShalom({ ...a, email: 'nuevo@x.com' }, input);
    expect(llamadas).toEqual(['GET /shalom/pro/accounts', 'PUT /shalom/pro/accounts/emp-21', 'POST /shalom/shipments']);

    // Al guardar la contraseña se ingresa siempre, aunque el correo sea el mismo.
    llamadas.length = 0;
    await c.conectarCuentaShalom(b);
    expect(llamadas).toEqual(['GET /shalom/pro/accounts', 'PUT /shalom/pro/accounts/emp-89']);

    // El rótulo se pide con la cuenta del negocio.
    llamadas.length = 0;
    await c.documentoShalom(b, '777', 'label');
    expect(llamadas).toEqual(['GET /shalom/pro/accounts', 'GET /shalom/shipments/777/label?account=emp-89']);
  });

  it('con MATHYU_MULTICUENTA=off vuelve a la cuenta única', async () => {
    process.env.MATHYU_SHALOM_API_KEY = 'sk';
    process.env.MATHYU_MULTICUENTA = 'off';
    const llamadas: string[] = [];
    const cuerpos: any[] = [];
    const c = new MathyuClient(async (url: string, init: RequestInit) => {
      llamadas.push(`${init.method} ${url.replace(/.*\/v1/, '')}`);
      if (init.method === 'POST') cuerpos.push(JSON.parse(String(init.body)));
      return { ok: true, json: async () => ({ email: 'a@x.com', orderNumber: '1' }), headers: new Headers() } as any;
    });
    try {
      await c.crearGuiaShalom({ email: 'a@x.com', password: 'p', cuenta: 'emp-21' }, { origin: '1' } as any);
    } finally {
      delete process.env.MATHYU_MULTICUENTA;
    }
    expect(llamadas).toEqual(['GET /shalom/pro/account', 'POST /shalom/shipments']);
    expect(cuerpos[0].account).toBeUndefined();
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
