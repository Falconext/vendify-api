import express from 'express';
import request from 'supertest';
import {
  authRateLimit,
  clientIp,
  detrasDeRailway,
  saltosDeProxy,
} from './rate-limit.middleware';

/**
 * La IP de los límites anti fuerza bruta no la puede elegir el cliente:
 * detrás de Railway sale de X-Real-IP (la escribe su edge); sin proxy, de la
 * conexión. Un X-Forwarded-For inventado no abre cuotas nuevas.
 */
const RAILWAY = { RAILWAY_ENVIRONMENT_NAME: 'production' } as NodeJS.ProcessEnv;
const LOCAL = {} as NodeJS.ProcessEnv;

const req = (headers: Record<string, string>, ip = '10.0.0.5') =>
  ({ headers, ip, socket: { remoteAddress: ip } }) as any;

describe('clientIp', () => {
  it('Railway: X-Real-IP manda aunque el cliente falsifique X-Forwarded-For', () => {
    expect(
      clientIp(req({ 'x-real-ip': '181.65.1.2', 'x-forwarded-for': '1.2.3.4, 181.65.1.2' }), RAILWAY),
    ).toBe('181.65.1.2');
  });

  it('Railway sin X-Real-IP: el primer X-Forwarded-For (lo reescribe el edge)', () => {
    expect(clientIp(req({ 'x-forwarded-for': '181.65.1.2, 100.64.0.9' }), RAILWAY)).toBe('181.65.1.2');
  });

  it('Railway: valores que no son IP se ignoran', () => {
    expect(clientIp(req({ 'x-real-ip': 'hola', 'x-forwarded-for': '<script>' }), RAILWAY)).toBe('10.0.0.5');
  });

  it('fuera de Railway no se leen las cabeceras: req.ip (trust proxy de Express)', () => {
    expect(clientIp(req({ 'x-real-ip': '9.9.9.9', 'x-forwarded-for': '8.8.8.8' }), LOCAL)).toBe('10.0.0.5');
  });

  it('detecta Railway por sus variables', () => {
    expect(detrasDeRailway(RAILWAY)).toBe(true);
    expect(detrasDeRailway({ RAILWAY_PROJECT_ID: 'x' } as NodeJS.ProcessEnv)).toBe(true);
    expect(detrasDeRailway(LOCAL)).toBe(false);
  });

  it('saltos de proxy: 1 en Railway, 0 en local, TRUST_PROXY_HOPS manda', () => {
    expect(saltosDeProxy(RAILWAY)).toBe(1);
    expect(saltosDeProxy(LOCAL)).toBe(0);
    expect(saltosDeProxy({ TRUST_PROXY_HOPS: '2' } as NodeJS.ProcessEnv)).toBe(2);
    expect(saltosDeProxy({ ...RAILWAY, TRUST_PROXY_HOPS: '0' })).toBe(0);
    expect(saltosDeProxy({ TRUST_PROXY_HOPS: 'abc' } as NodeJS.ProcessEnv)).toBe(0);
  });
});

/** App express real, como main.ts: trust proxy + el middleware. */
function app(env: NodeJS.ProcessEnv) {
  const a = express();
  a.set('trust proxy', saltosDeProxy(env));
  a.use(express.json());
  const mw = authRateLimit();
  a.use((rq, rs, next) => {
    // supertest conecta por loopback, que el límite deja pasar: se simula
    // una conexión externa, como la del edge de Railway.
    Object.defineProperty(rq.socket, 'remoteAddress', { value: '100.64.0.2', configurable: true });
    mw(rq, rs, next);
  });
  a.post('/api/public/store/:slug/cupon/validar', (rq, rs) => {
    rs.locals.cuponRechazado = true;
    rs.json({ valido: false, ip: clientIp(rq, env) });
  });
  a.get('/ip', (rq, rs) => rs.json({ ip: rq.ip }));
  return a;
}

describe('rate limit con X-Forwarded-For falsificado (express real)', () => {
  const OLD = process.env;
  afterEach(() => {
    process.env = OLD;
  });

  it('Railway: cambiar X-Forwarded-For en cada intento no evita el 429', async () => {
    const a = app(RAILWAY);
    process.env = { ...OLD, ...RAILWAY };
    const codigos: number[] = [];
    for (let i = 0; i < 21; i += 1) {
      const r = await request(a)
        .post('/api/public/store/t/cupon/validar')
        .set('X-Forwarded-For', `203.0.113.${i}, 181.65.1.2`)
        .set('X-Real-IP', '181.65.1.2')
        .send({ codigo: `PRUEBA${i}` });
      codigos.push(r.status);
    }
    expect(codigos.slice(0, 20).every((c) => c === 200)).toBe(true);
    expect(codigos[20]).toBe(429);
    // Otro cliente real (otra X-Real-IP) sigue pasando.
    const otro = await request(a)
      .post('/api/public/store/t/cupon/validar')
      .set('X-Real-IP', '181.65.9.9')
      .send({ codigo: 'X' });
    expect(otro.status).toBe(200);
  });

  it('local sin proxy: X-Forwarded-For inventado no cambia req.ip', async () => {
    const a = app(LOCAL);
    process.env = { ...OLD };
    delete process.env.RAILWAY_ENVIRONMENT_NAME;
    delete process.env.RAILWAY_ENVIRONMENT;
    delete process.env.RAILWAY_PROJECT_ID;
    const r = await request(a).get('/ip').set('X-Forwarded-For', '8.8.8.8');
    // La conexión (simulada como externa), no lo que dijo el cliente.
    expect(r.body.ip).toBe('100.64.0.2');
  });

  it('servidor sin proxy expuesto: X-Forwarded-For distinto en cada intento igual llega al 429', async () => {
    const a = app(LOCAL);
    process.env = { ...OLD };
    delete process.env.RAILWAY_ENVIRONMENT_NAME;
    delete process.env.RAILWAY_ENVIRONMENT;
    delete process.env.RAILWAY_PROJECT_ID;
    let ultimo = 0;
    for (let i = 0; i < 21; i += 1) {
      const r = await request(a)
        .post('/api/public/store/t/cupon/validar')
        .set('X-Forwarded-For', `203.0.113.${i}`)
        .send({ codigo: `P${i}` });
      ultimo = r.status;
    }
    expect(ultimo).toBe(429);
  });
});
