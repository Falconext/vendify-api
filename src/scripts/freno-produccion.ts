/**
 * Freno de producción para los scripts que ESCRIBEN en la base.
 *
 * El `.env` del repositorio apunta a la base de producción en Railway, así que
 * `npx ts-node scripts/lo-que-sea.ts` sin más corre contra los datos reales de
 * todos los clientes. Varios scripts viejos (poner el stock en 50, vaciar
 * tablas maestras, sembrar datos de prueba) no preguntaban nada.
 *
 * Uso, apenas terminan los imports del script:
 *
 *   import { frenoProduccion } from '../src/scripts/freno-produccion';
 *   frenoProduccion();
 *
 * - Siempre imprime a qué base apunta DATABASE_URL (sin la clave).
 * - Si no es localhost / 127.0.0.1 (o un archivo SQLite), se detiene sin tocar
 *   nada, salvo que se pase `--si-es-produccion` en la línea de comando.
 * - Los scripts con modo "solo mostrar" lo llaman con `{ escribe: false }`
 *   mientras no se pida aplicar: avisa a dónde apunta, pero no frena.
 */
import { existsSync } from 'fs';
import { resolve } from 'path';

export const FLAG_PRODUCCION = '--si-es-produccion';

const HOSTS_LOCALES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export interface DestinoBase {
  /** Lo que se muestra: host:puerto/base, nunca usuario ni clave. */
  etiqueta: string;
  local: boolean;
}

export function destinoDeLaBase(url: string | undefined): DestinoBase {
  const valor = String(url ?? '').trim();
  if (!valor) return { etiqueta: '(DATABASE_URL vacía)', local: false };
  if (/^file:/i.test(valor)) return { etiqueta: `archivo SQLite ${valor.slice(5)}`, local: true };
  try {
    const u = new URL(valor);
    const etiqueta = `${u.hostname}${u.port ? `:${u.port}` : ''}${u.pathname}`;
    return { etiqueta, local: HOSTS_LOCALES.has(u.hostname.toLowerCase()) };
  } catch {
    return { etiqueta: '(DATABASE_URL ilegible)', local: false };
  }
}

/** Prisma lee el `.env` recién al crear el cliente; acá hace falta antes. */
function cargarEnvSiFalta(env: NodeJS.ProcessEnv): void {
  if (env !== process.env || env.DATABASE_URL) return;
  const cargar = (process as unknown as { loadEnvFile?: (ruta: string) => void }).loadEnvFile;
  if (typeof cargar !== 'function') return;
  for (const ruta of [resolve(process.cwd(), '.env'), resolve(__dirname, '../../.env')]) {
    if (!existsSync(ruta)) continue;
    try {
      cargar(ruta);
    } catch {
      // Un .env que no se puede leer se trata como si no hubiera base.
    }
    if (env.DATABASE_URL) return;
  }
}

export interface OpcionesFreno {
  /** false = esta corrida solo lee (modo "mostrar"): avisa pero no frena. */
  escribe?: boolean;
  argv?: string[];
  env?: NodeJS.ProcessEnv;
  salir?: (codigo: number) => void;
  log?: (mensaje: string) => void;
}

export function frenoProduccion(opciones: OpcionesFreno = {}): DestinoBase {
  const argv = opciones.argv ?? process.argv;
  const env = opciones.env ?? process.env;
  const log = opciones.log ?? ((m: string) => console.error(m));
  const salir = opciones.salir ?? ((codigo: number) => process.exit(codigo));
  cargarEnvSiFalta(env);

  const destino = destinoDeLaBase(env.DATABASE_URL);
  log(`🗄️  Base de datos: ${destino.etiqueta}${destino.local ? ' (local)' : ' — NO es local'}`);
  if (destino.local || opciones.escribe === false) return destino;

  if (argv.includes(FLAG_PRODUCCION)) {
    log(`⚠️  ${FLAG_PRODUCCION}: este script va a ESCRIBIR en esa base.`);
    return destino;
  }
  log(
    [
      '⛔ Este script ESCRIBE en la base y DATABASE_URL no apunta a localhost ni a 127.0.0.1.',
      '   Se detuvo sin tocar nada. El .env del repositorio apunta a PRODUCCIÓN.',
      '   · Para una base local:  DATABASE_URL=postgresql://…@localhost:5432/mi_db npx ts-node <script>',
      `   · Si de verdad quieres correrlo contra esa base, agrega ${FLAG_PRODUCCION}`,
    ].join('\n'),
  );
  salir(1);
  return destino;
}

/**
 * `--empresa=<id>` (o `--empresa <id>`) obligatorio: para los scripts que
 * nunca deben correr sobre todas las empresas a la vez.
 */
export function exigirEmpresa(opciones: Pick<OpcionesFreno, 'argv' | 'salir' | 'log'> = {}): number {
  const argv = opciones.argv ?? process.argv;
  const log = opciones.log ?? ((m: string) => console.error(m));
  const salir = opciones.salir ?? ((codigo: number) => process.exit(codigo));
  const i = argv.findIndex((a) => a === '--empresa' || a.startsWith('--empresa='));
  const crudo = i < 0 ? '' : argv[i].includes('=') ? argv[i].split('=')[1] : (argv[i + 1] ?? '');
  const id = /^\d+$/.test(crudo) ? Number(crudo) : 0;
  if (id > 0) return id;
  log('⛔ Falta --empresa=<id>. Este script trabaja sobre UNA empresa, nunca sobre todas.');
  salir(1);
  return 0;
}
