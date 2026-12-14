import { SondeoCourier, CADA_CUANTO_SONDEO_MS } from './sondeo-courier';

describe('SondeoCourier', () => {
  it('404 cuenta como arriba; 522 y timeout como caído', async () => {
    expect((await new SondeoCourier(() => 'u', async () => ({ status: 404 })).revisar()).caido).toBe(false);
    expect((await new SondeoCourier(() => 'u', async () => ({ status: 522 })).revisar()).caido).toBe(true);
    const timeout = Object.assign(new Error('t'), { name: 'TimeoutError' });
    expect((await new SondeoCourier(() => 'u', async () => { throw timeout; }).revisar()).caido).toBe(true);
  });

  it('reusa el resultado 2 min y conserva "desde" mientras siga caído', async () => {
    const pedir = jest.fn(async () => ({ status: 525 }));
    const s = new SondeoCourier(() => 'u', pedir);
    const a = await s.revisar(1_000);
    await s.revisar(1_000 + CADA_CUANTO_SONDEO_MS - 1);
    expect(pedir).toHaveBeenCalledTimes(1);
    const b = await s.revisar(1_000 + CADA_CUANTO_SONDEO_MS);
    expect(pedir).toHaveBeenCalledTimes(2);
    expect(b.desde).toEqual(a.desde);
  });

  it('al volver limpia "desde"', async () => {
    let status = 525;
    const s = new SondeoCourier(() => 'u', async () => ({ status }));
    await s.revisar(0);
    status = 200;
    const r = await s.revisar(CADA_CUANTO_SONDEO_MS);
    expect(r).toMatchObject({ caido: false, desde: null });
  });

  it('pedidos simultáneos comparten un solo sondeo', async () => {
    const pedir = jest.fn(async () => ({ status: 200 }));
    const s = new SondeoCourier(() => 'u', pedir);
    await Promise.all([s.revisar(0), s.revisar(0), s.revisar(0)]);
    expect(pedir).toHaveBeenCalledTimes(1);
  });
});
