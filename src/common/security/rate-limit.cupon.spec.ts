import { authRateLimit } from './rate-limit.middleware';

/**
 * Fuerza bruta de cupones en la tienda pública: solo cuentan los intentos
 * con un código que no sirvió (validar responde 200 con `valido: false`, un
 * pedido con cupón que falla responde 400). 20 por IP cada 15 min, para todas
 * las tiendas juntas.
 */
function llamar(
  mw: ReturnType<typeof authRateLimit>,
  path: string,
  ip: string,
  opts: { body?: unknown; rechazado?: boolean; status?: number } = {},
): number {
  let status = 200;
  const finales: (() => void)[] = [];
  const res: any = {
    statusCode: opts.status ?? 200,
    locals: opts.rechazado ? { cuponRechazado: true } : {},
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
    { method: 'POST', path, body: opts.body, headers: { 'x-forwarded-for': ip }, ip } as any,
    res,
    () => {
      siguio = true;
    },
  );
  finales.forEach((cb) => cb());
  return siguio ? 200 : status;
}

const VALIDAR = (slug: string) => `/api/public/store/${slug}/cupon/validar`;

describe('Rate limit de cupones de la tienda', () => {
  it('20 códigos rechazados por IP; el 21.º intento → 429 aunque cambie de tienda', () => {
    const mw = authRateLimit();
    const ip = '198.51.100.20';
    for (let i = 0; i < 20; i += 1) {
      expect(llamar(mw, VALIDAR(`t-${i % 3}`), ip, { rechazado: true })).toBe(200);
    }
    expect(llamar(mw, VALIDAR('otra'), ip)).toBe(429);
    expect(llamar(mw, VALIDAR('otra'), '198.51.100.21')).toBe(200);
  });

  it('los cupones válidos no cuentan', () => {
    const mw = authRateLimit();
    const ip = '198.51.100.30';
    for (let i = 0; i < 40; i += 1) expect(llamar(mw, VALIDAR('t'), ip)).toBe(200);
  });

  it('pedidos con cupón que fallan suman al mismo contador; sin cupón no se miran', () => {
    const mw = authRateLimit();
    const ip = '198.51.100.40';
    const ORDERS = '/api/public/store/t/orders';
    for (let i = 0; i < 20; i += 1) {
      expect(llamar(mw, ORDERS, ip, { body: { cuponCodigo: `X${i}` }, status: 400 })).toBe(200);
    }
    expect(llamar(mw, VALIDAR('t'), ip)).toBe(429);
    expect(llamar(mw, ORDERS, ip, { body: { cuponCodigo: 'OTRO' } })).toBe(429);
    // El pedido sin cupón no pasa por el límite.
    expect(llamar(mw, ORDERS, ip, { body: {} })).toBe(200);
    expect(llamar(mw, ORDERS, ip, { body: { cuponCodigo: '  ' } })).toBe(200);
  });
});
