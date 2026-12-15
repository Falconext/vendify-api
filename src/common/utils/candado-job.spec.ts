import 'reflect-metadata';
import { SetMetadata } from '@nestjs/common';
import { ConCandado, conCandado, urlDeCandados } from './candado-job';

/**
 * Postgres falso: un candado por nombre, compartido entre "instancias" (cada
 * cliente es una sesión distinta). Igual que el real, la misma sesión puede
 * tomarlo varias veces y debe soltarlo otras tantas.
 */
function baseFalsa() {
  const candados = new Map<string, { sesion: number; veces: number }>();
  let sesiones = 0;
  const cliente = () => {
    const sesion = ++sesiones;
    const $queryRaw = jest.fn(async (partes: TemplateStringsArray, ...valores: any[]) => {
      const sql = partes.join('?');
      const nombre = String(valores[1]);
      const actual = candados.get(nombre);
      if (sql.includes('pg_try_advisory_lock')) {
        if (actual && actual.sesion !== sesion) return [{ tomado: false }];
        candados.set(nombre, { sesion, veces: (actual?.veces ?? 0) + 1 });
        return [{ tomado: true }];
      }
      if (actual?.sesion === sesion) {
        if (--actual.veces === 0) candados.delete(nombre);
        return [{ pg_advisory_unlock: true }];
      }
      return [{ pg_advisory_unlock: false }];
    });
    return { $queryRaw };
  };
  return { cliente, candados };
}

/** Otra copia del módulo: el seguro en memoria de otra instancia del backend. */
function otraInstancia(): typeof conCandado {
  let copia!: typeof conCandado;
  jest.isolateModules(() => {
    copia = require('./candado-job').conCandado;
  });
  return copia;
}

describe('conCandado', () => {
  it('corre el trabajo, devuelve su resultado y suelta el candado', async () => {
    const { cliente, candados } = baseFalsa();
    const c = cliente();
    const r = await conCandado('job-a', async () => 'listo', { cliente: c, retenerMs: 0 });
    expect(r).toBe('listo');
    expect(c.$queryRaw).toHaveBeenCalledTimes(2);
    expect(candados.size).toBe(0);
  });

  it('si otra instancia lo tiene, se salta sin correr y sin soltar nada', async () => {
    const { cliente, candados } = baseFalsa();
    const a = cliente();
    const b = cliente();
    let terminar!: () => void;
    const trabajoA = jest.fn(() => new Promise<void>((r) => (terminar = r)));
    const corridaA = conCandado('job-b', trabajoA, { cliente: a, retenerMs: 0 });
    await new Promise((r) => setImmediate(r));

    const conCandadoB = otraInstancia();
    const trabajoB = jest.fn(async () => 'no debería');
    expect(await conCandadoB('job-b', trabajoB, { cliente: b, retenerMs: 0 })).toBeUndefined();
    expect(trabajoB).not.toHaveBeenCalled();
    expect(b.$queryRaw).toHaveBeenCalledTimes(1);
    expect(candados.get('job-b')?.sesion).toBe(1);

    terminar();
    await corridaA;
    expect(candados.size).toBe(0);
    // Ya libre, la otra instancia sí puede.
    expect(await conCandadoB('job-b', trabajoB, { cliente: b, retenerMs: 0 })).toBe('no debería');
  });

  it('tareas distintas no se estorban', async () => {
    const { cliente } = baseFalsa();
    const a = cliente();
    const b = cliente();
    let terminar!: () => void;
    const corridaA = conCandado('job-c1', () => new Promise<void>((r) => (terminar = r)), { cliente: a, retenerMs: 0 });
    await new Promise((r) => setImmediate(r));
    expect(await conCandado('job-c2', async () => 2, { cliente: b, retenerMs: 0 })).toBe(2);
    terminar();
    await corridaA;
  });

  it('en la misma instancia no se pisa consigo misma (ni consulta la base)', async () => {
    const { cliente } = baseFalsa();
    const c = cliente();
    let terminar!: () => void;
    const primera = conCandado('job-d', () => new Promise<void>((r) => (terminar = r)), { cliente: c, retenerMs: 0 });
    await new Promise((r) => setImmediate(r));
    const segunda = jest.fn();
    expect(await conCandado('job-d', segunda, { cliente: c, retenerMs: 0 })).toBeUndefined();
    expect(segunda).not.toHaveBeenCalled();
    expect(c.$queryRaw).toHaveBeenCalledTimes(1);
    terminar();
    await primera;
  });

  it('si el trabajo falla, propaga el error y suelta el candado', async () => {
    const { cliente, candados } = baseFalsa();
    const c = cliente();
    await expect(
      conCandado('job-e', async () => { throw new Error('boom'); }, { cliente: c, retenerMs: 0 }),
    ).rejects.toThrow('boom');
    expect(candados.size).toBe(0);
    expect(await conCandado('job-e', async () => 1, { cliente: c, retenerMs: 0 })).toBe(1);
  });

  it('retiene el candado un mínimo: la otra instancia no corre apenas termina la primera', async () => {
    jest.useFakeTimers();
    try {
      const { cliente, candados } = baseFalsa();
      const a = cliente();
      const b = cliente();
      expect(await conCandado('job-f', async () => 'a', { cliente: a, retenerMs: 20_000 })).toBe('a');
      expect(candados.has('job-f')).toBe(true);
      expect(await conCandado('job-f', async () => 'b', { cliente: b, retenerMs: 0 })).toBeUndefined();
      // La misma instancia sí puede volver a correr (su próximo disparo).
      expect(await conCandado('job-f', async () => 'a2', { cliente: a, retenerMs: 0 })).toBe('a2');
      await jest.advanceTimersByTimeAsync(20_001);
      expect(candados.has('job-f')).toBe(false);
      expect(await conCandado('job-f', async () => 'b', { cliente: b, retenerMs: 0 })).toBe('b');
    } finally {
      jest.useRealTimers();
    }
  });

  it('si el candado no responde, la tarea corre igual (como antes de tener candado)', async () => {
    const c = { $queryRaw: jest.fn().mockRejectedValue(new Error("Can't reach database server")) };
    expect(await conCandado('job-g', async () => 'corrió', { cliente: c })).toBe('corrió');
    // No intenta soltar lo que no tomó.
    expect(c.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('en pruebas (sin cliente) no toca ninguna base: solo el seguro en memoria', async () => {
    expect(await conCandado('job-h', async () => 7)).toBe(7);
  });

  it('pide el candado por nombre, con la clase reservada para tareas', async () => {
    const { cliente } = baseFalsa();
    const c = cliente();
    await conCandado('leads-envios-masivos', async () => undefined, { cliente: c, retenerMs: 0 });
    const [partes, clase, nombre] = c.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, number, string];
    expect(partes.join('?')).toContain('pg_try_advisory_lock(?::int, hashtext(?))');
    expect(clase).toBe(7412);
    expect(nombre).toBe('leads-envios-masivos');
  });
});

describe('urlDeCandados', () => {
  it('deja una sola conexión que no se cierra por inactividad y respeta lo demás', () => {
    const u = new URL(urlDeCandados('postgresql://u:p%40ss@host:5432/db?schema=public&connection_limit=20'));
    expect(u.searchParams.get('connection_limit')).toBe('1');
    expect(u.searchParams.get('max_idle_connection_lifetime')).toBe('0');
    expect(u.searchParams.get('schema')).toBe('public');
    expect(u.password).toBe('p%40ss');
    expect(u.host).toBe('host:5432');
  });
});

describe('@ConCandado', () => {
  const Marca = (v: string) => SetMetadata('marca-de-cron', v);

  class Tarea {
    veces = 0;
    @Marca('arriba')
    @ConCandado('deco-arriba')
    async conMarcaArriba(x: number) {
      this.veces++;
      return x * 2;
    }

    @ConCandado('deco-abajo')
    @Marca('abajo')
    async conMarcaAbajo() {
      return 'ok';
    }
  }

  it('conserva `this`, los argumentos y el resultado', async () => {
    const t = new Tarea();
    expect(await t.conMarcaArriba(21)).toBe(42);
    expect(t.veces).toBe(1);
  });

  // @nestjs/schedule encuentra las tareas por la metadata del método: si el
  // decorador la perdiera, el cron dejaría de correr sin ningún error.
  it('no pierde la metadata de @Cron, vaya encima o debajo', () => {
    expect(Reflect.getMetadata('marca-de-cron', Tarea.prototype.conMarcaArriba)).toBe('arriba');
    expect(Reflect.getMetadata('marca-de-cron', Tarea.prototype.conMarcaAbajo)).toBe('abajo');
    expect(Tarea.prototype.conMarcaAbajo.name).toBe('conMarcaAbajo');
  });
});
