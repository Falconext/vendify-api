import { authRateLimit } from './rate-limit.middleware';

/**
 * Pedidos públicos de la tienda: antes solo se limitaban si traían cupón, así
 * que se podían crear pedidos sin fin (cada uno aparta stock y avisa al
 * negocio). Ahora: 10 pedidos creados cada 15 min por IP, y aparte por el
 * correo y el celular del pedido.
 */
function llamar(
  mw: ReturnType<typeof authRateLimit>,
  ip: string,
  body: Record<string, unknown> = {},
  opts: { status?: number; slug?: string; method?: string } = {},
): number {
  let status = 200;
  const finales: (() => void)[] = [];
  const res: any = {
    statusCode: opts.status ?? 201,
    locals: {},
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
    {
      method: opts.method ?? 'POST',
      path: `/api/public/store/${opts.slug ?? 't'}/orders`,
      body,
      headers: {},
      ip,
    } as any,
    res,
    () => {
      siguio = true;
    },
  );
  finales.forEach((cb) => cb());
  return siguio ? 200 : status;
}

describe('Rate limit de pedidos de la tienda', () => {
  it('10 pedidos por IP; el 11.º → 429 aunque cambie de tienda y de datos', () => {
    const mw = authRateLimit();
    const ip = '198.51.100.60';
    for (let i = 0; i < 10; i += 1) {
      expect(llamar(mw, ip, { clienteTelefono: `90000000${i}` }, { slug: `t-${i % 2}` })).toBe(200);
    }
    expect(llamar(mw, ip, { clienteTelefono: '911111111' }, { slug: 'otra' })).toBe(429);
    expect(llamar(mw, '198.51.100.61', { clienteTelefono: '922222222' })).toBe(200);
  });

  it('por celular: cambiar de IP no abre otra cuota (con o sin +51 y espacios)', () => {
    const mw = authRateLimit();
    for (let i = 0; i < 10; i += 1) {
      const tel = i % 2 ? '+51 987 654 321' : '987654321';
      expect(llamar(mw, `203.0.113.${i + 1}`, { clienteTelefono: tel })).toBe(200);
    }
    expect(llamar(mw, '203.0.113.99', { clienteTelefono: '987-654-321' })).toBe(429);
    expect(llamar(mw, '203.0.113.99', { clienteTelefono: '987654322' })).toBe(200);
  });

  it('por correo, sin distinguir mayúsculas', () => {
    const mw = authRateLimit();
    for (let i = 0; i < 10; i += 1) {
      expect(
        llamar(mw, `203.0.114.${i + 1}`, { clienteEmail: 'Ana@Correo.com', clienteTelefono: `9330000${10 + i}` }),
      ).toBe(200);
    }
    expect(llamar(mw, '203.0.114.99', { clienteEmail: ' ana@correo.com ' })).toBe(429);
  });

  it('los pedidos rechazados no gastan cuota', () => {
    const mw = authRateLimit();
    const ip = '198.51.100.70';
    for (let i = 0; i < 30; i += 1) {
      expect(llamar(mw, ip, { clienteTelefono: '944444444' }, { status: 400 })).toBe(200);
    }
    expect(llamar(mw, ip, { clienteTelefono: '944444444' })).toBe(200);
  });

  it('con cupón también cuenta como pedido', () => {
    const mw = authRateLimit();
    const ip = '198.51.100.80';
    for (let i = 0; i < 10; i += 1) {
      expect(llamar(mw, ip, { cuponCodigo: 'PROMO', clienteTelefono: `95500000${i}` })).toBe(200);
    }
    expect(llamar(mw, ip, { clienteTelefono: '955999999' })).toBe(429);
  });

  it('leer pedidos (GET) no se limita', () => {
    const mw = authRateLimit();
    for (let i = 0; i < 30; i += 1) {
      expect(llamar(mw, '198.51.100.90', {}, { method: 'GET' })).toBe(200);
    }
  });
});
