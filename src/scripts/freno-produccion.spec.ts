import { destinoDeLaBase, exigirEmpresa, frenoProduccion } from './freno-produccion';

const PROD = 'postgresql://postgres:secreto@shinkansen.proxy.rlwy.net:57169/railway';
const LOCAL = 'postgresql://postgres:developer@localhost:5432/sistema_mype?schema=public';

function correr(url: string | undefined, argv: string[] = [], escribe?: boolean) {
  const salir = jest.fn();
  const lineas: string[] = [];
  const destino = frenoProduccion({
    env: { DATABASE_URL: url } as NodeJS.ProcessEnv,
    argv: ['node', 'script.ts', ...argv],
    salir,
    log: (m) => lineas.push(m),
    escribe,
  });
  return { salir, texto: lineas.join('\n'), destino };
}

describe('frenoProduccion', () => {
  it('frena si la base no es local y no se pasó el flag', () => {
    const r = correr(PROD);
    expect(r.salir).toHaveBeenCalledWith(1);
    expect(r.texto).toContain('shinkansen.proxy.rlwy.net:57169/railway');
    expect(r.texto).toContain('--si-es-produccion');
  });

  it('nunca imprime el usuario ni la clave', () => {
    expect(correr(PROD).texto).not.toMatch(/secreto|postgres:/);
    expect(correr(LOCAL).texto).not.toContain('developer');
  });

  it('deja pasar localhost, 127.0.0.1, ::1 y SQLite', () => {
    for (const url of [LOCAL, 'postgresql://u:c@127.0.0.1:5446/qa', 'postgresql://u:c@[::1]:5432/qa', 'file:./dev.db']) {
      const r = correr(url);
      expect(r.salir).not.toHaveBeenCalled();
      expect(r.destino.local).toBe(true);
    }
  });

  it('con --si-es-produccion pasa, y lo avisa', () => {
    const r = correr(PROD, ['--si-es-produccion']);
    expect(r.salir).not.toHaveBeenCalled();
    expect(r.texto).toContain('ESCRIBIR');
  });

  it('un host que solo contiene "localhost" no engaña al freno', () => {
    expect(correr('postgresql://u:c@localhost.evil.com:5432/x').salir).toHaveBeenCalledWith(1);
    expect(correr('postgresql://localhost:c@prod.rlwy.net:5432/localhost').salir).toHaveBeenCalledWith(1);
  });

  it('sin DATABASE_URL o con una ilegible, frena', () => {
    expect(correr(undefined).salir).toHaveBeenCalledWith(1);
    expect(correr('no es una url').salir).toHaveBeenCalledWith(1);
  });

  it('en modo solo lectura avisa a dónde apunta pero no frena', () => {
    const r = correr(PROD, [], false);
    expect(r.salir).not.toHaveBeenCalled();
    expect(r.texto).toContain('NO es local');
  });
});

describe('destinoDeLaBase', () => {
  it('arma host:puerto/base', () => {
    expect(destinoDeLaBase(LOCAL)).toEqual({ etiqueta: 'localhost:5432/sistema_mype', local: true });
  });
});

describe('exigirEmpresa', () => {
  const pedir = (argv: string[]) => {
    const salir = jest.fn();
    const id = exigirEmpresa({ argv: ['node', 's.ts', ...argv], salir, log: () => undefined });
    return { id, salir };
  };

  it('acepta --empresa=12 y --empresa 12', () => {
    expect(pedir(['--empresa=12']).id).toBe(12);
    expect(pedir(['--empresa', '12']).id).toBe(12);
  });

  it('sin empresa, con 0 o con texto, se detiene', () => {
    for (const argv of [[], ['--empresa=0'], ['--empresa=todas'], ['--empresa'], ['--empresa=1 or 1=1']]) {
      expect(pedir(argv).salir).toHaveBeenCalledWith(1);
    }
  });
});
