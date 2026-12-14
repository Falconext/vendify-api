import { authRateLimit } from './rate-limit.middleware';

/** Llama al middleware como lo haría express y devuelve el status final. */
function llamar(
  mw: ReturnType<typeof authRateLimit>,
  method: string,
  path: string,
  ip: string,
): number {
  let status = 200;
  const finales: (() => void)[] = [];
  const res: any = {
    statusCode: 200,
    setHeader: () => undefined,
    status(c: number) {
      status = c;
      this.statusCode = c;
      return this;
    },
    json: () => undefined,
    on: (_: string, cb: () => void) => finales.push(cb),
  };
  let siguio = false;
  mw(
    { method, path, headers: { 'x-forwarded-for': ip }, ip } as any,
    res,
    () => {
      siguio = true;
    },
  );
  finales.forEach((cb) => cb());
  return siguio ? 200 : status;
}

describe('Rate limit de la encuesta de satisfacción pública', () => {
  it('20 respuestas por IP; la 21.ª → 429 aunque cambie de token', () => {
    const mw = authRateLimit();
    const ip = '203.0.113.60';
    for (let i = 0; i < 20; i += 1) {
      expect(llamar(mw, 'POST', `/api/encuesta/token-${i}`, ip)).toBe(200);
    }
    expect(llamar(mw, 'POST', '/api/encuesta/otro-token', ip)).toBe(429);
    // Otra IP sigue pudiendo.
    expect(llamar(mw, 'POST', '/api/encuesta/otro-token', '203.0.113.61')).toBe(200);
  });

  it('abrir la encuesta (GET) no se limita', () => {
    const mw = authRateLimit();
    const ip = '203.0.113.62';
    for (let i = 0; i < 40; i += 1) {
      expect(llamar(mw, 'GET', '/api/encuesta/un-token', ip)).toBe(200);
    }
  });

  it('no toca el panel (`/api/encuestas/...`)', () => {
    const mw = authRateLimit();
    const ip = '203.0.113.63';
    for (let i = 0; i < 40; i += 1) {
      expect(llamar(mw, 'POST', '/api/encuestas/comprobante/5/enlace', ip)).toBe(200);
    }
  });
});
