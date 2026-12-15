import { readFileSync } from 'fs';
import { join } from 'path';
import { authRateLimit } from './rate-limit.middleware';

/**
 * Rastreo público por código: se podían probar códigos sin límite. Solo
 * cuentan los que fallan (30 por IP cada 15 min); la página de seguimiento,
 * que se refresca sola con un código bueno, no gasta cuota.
 */
function llamar(mw: ReturnType<typeof authRateLimit>, path: string, ip: string, status = 200): number {
  let codigo = 200;
  const finales: (() => void)[] = [];
  const res: any = {
    statusCode: status,
    locals: {},
    setHeader: () => undefined,
    status(c: number) {
      codigo = c;
      this.statusCode = c;
      return this;
    },
    json: () => undefined,
    on: (_: string, cb: () => void) => finales.push(cb),
  };
  let siguio = false;
  mw({ method: 'GET', path, headers: {}, ip } as any, res, () => {
    siguio = true;
  });
  finales.forEach((cb) => cb());
  return siguio ? 200 : codigo;
}

const TRACK = (c: string) => `/api/public/store/track/${c}`;

describe('Rate limit del rastreo por código', () => {
  it('30 códigos que no existen por IP; después 429', () => {
    const mw = authRateLimit();
    const ip = '198.51.100.110';
    for (let i = 0; i < 30; i += 1) expect(llamar(mw, TRACK(`PT-X-${i}`), ip, 404)).toBe(200);
    expect(llamar(mw, TRACK('PT-BUENO-1'), ip)).toBe(429);
    expect(llamar(mw, TRACK('PT-BUENO-1'), '198.51.100.111')).toBe(200);
  });

  it('consultar un código bueno muchas veces no bloquea', () => {
    const mw = authRateLimit();
    for (let i = 0; i < 200; i += 1) expect(llamar(mw, TRACK('PT-BUENO-1'), '198.51.100.120')).toBe(200);
  });
});

describe('Código de seguimiento del pedido web', () => {
  it('la parte al azar ya no sale de Math.random', () => {
    const fuente = readFileSync(join(__dirname, '../../tienda/tienda.service.ts'), 'utf8');
    const linea = fuente.split('\n').find((l) => l.includes('`PT-${'));
    expect(linea).toContain('randomBytes(');
    expect(linea).not.toContain('Math.random');
  });
});
