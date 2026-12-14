import { ConflictException } from '@nestjs/common';
import { conCandadoDeConversion, idsDeOrigen } from './candado-conversion';

describe('candado de conversión', () => {
  const urlOriginal = process.env.DATABASE_URL;
  afterEach(() => {
    process.env.DATABASE_URL = urlOriginal;
  });

  const prismaCon = (tomado: boolean) => {
    const consultas: unknown[] = [];
    return {
      consultas,
      $transaction: async (fn: (tx: any) => Promise<any>) =>
        fn({
          $queryRaw: async (...args: unknown[]) => {
            consultas.push(args);
            return [{ tomado }];
          },
        }),
    };
  };

  it('junta los ids de origen sin repetidos ni basura', () => {
    expect(idsDeOrigen(7, [3, '7', null, 'x', 0, -2])).toEqual([3, 7]);
    expect(idsDeOrigen(undefined, [])).toEqual([]);
  });

  it('sin origen no toma candado ni abre transacción', async () => {
    const prisma = { $transaction: jest.fn() };
    await expect(conCandadoDeConversion(prisma as any, [], async () => 'ok')).resolves.toBe('ok');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('dos conversiones del mismo documento a la vez: pasa una sola', async () => {
    process.env.DATABASE_URL = 'postgresql://x/y';
    const prisma = prismaCon(true);
    let soltar!: () => void;
    const primera = conCandadoDeConversion(prisma, [10], () => new Promise<string>((r) => (soltar = () => r('primera'))));
    await expect(conCandadoDeConversion(prisma, [10], async () => 'segunda')).rejects.toBeInstanceOf(ConflictException);
    // Otro documento no se bloquea.
    await expect(conCandadoDeConversion(prisma, [11], async () => 'otra')).resolves.toBe('otra');
    await Promise.resolve();
    soltar();
    await expect(primera).resolves.toBe('primera');
    // Terminada la primera, el documento queda libre (lo frenará la validación de "ya convertido").
    await expect(conCandadoDeConversion(prisma, [10], async () => 'después')).resolves.toBe('después');
  });

  it('si otra instancia tiene el candado en Postgres, avisa y no ejecuta', async () => {
    process.env.DATABASE_URL = 'postgresql://x/y';
    const trabajo = jest.fn(async () => 'no');
    await expect(conCandadoDeConversion(prismaCon(false), [20], trabajo)).rejects.toBeInstanceOf(ConflictException);
    expect(trabajo).not.toHaveBeenCalled();
    // Y lo libera en memoria para el siguiente intento.
    await expect(conCandadoDeConversion(prismaCon(true), [20], async () => 'sí')).resolves.toBe('sí');
  });

  it('si el trabajo falla, el candado se suelta', async () => {
    process.env.DATABASE_URL = 'postgresql://x/y';
    const prisma = prismaCon(true);
    await expect(conCandadoDeConversion(prisma, [30], async () => { throw new Error('sin stock'); })).rejects.toThrow('sin stock');
    await expect(conCandadoDeConversion(prisma, [30], async () => 'ok')).resolves.toBe('ok');
  });

  it('en el escritorio (SQLite) basta el candado en memoria', async () => {
    process.env.DATABASE_URL = 'file:./dev.db';
    const prisma = { $transaction: jest.fn() };
    await expect(conCandadoDeConversion(prisma as any, [40], async () => 'ok')).resolves.toBe('ok');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
