import { Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Candado de tareas programadas: un `@Cron` corre en UNA sola instancia a la vez.
 *
 * Con el deploy sin corte la versión vieja y la nueva conviven unos minutos, y
 * las dos disparan sus tareas en el mismo segundo. Los seguros en memoria
 * (`this.corriendo`) no ven a la otra instancia: las dos leían las mismas filas
 * pendientes y mandaban el mismo WhatsApp, reintentaban el mismo comprobante o
 * emitían el mismo cobro.
 *
 * El candado es de SESIÓN (`pg_try_advisory_lock`), no de transacción como el
 * de `comprobante/candado-conversion.ts`. Allá el trabajo dura segundos y hay
 * uno a la vez; acá son ~50 tareas, varias arrancan en el mismo segundo y
 * algunas tardan minutos. Con transacción cada tarea retendría una conexión
 * del pool mientras trabaja (a las :00 se agotaba el pool y las tareas se
 * quedaban esperando conexiones entre sí) y, al vencer el timeout de la
 * transacción, el candado se soltaba a mitad del trabajo.
 *
 * Un candado de sesión pide que tomar y soltar vayan por la MISMA conexión, y
 * el pool de Prisma no lo garantiza. Por eso los candados usan un cliente
 * aparte con `connection_limit=1`: una sola conexión por instancia, que no se
 * recicla por inactividad. Si esa conexión se cae, Postgres suelta solo los
 * candados (no queda nada trabado); si el proceso muere, igual.
 *
 * - No espera: si otra instancia lo tiene, la tarea se salta en silencio.
 * - Se retiene un mínimo (20 s) aunque el trabajo termine antes: una tarea que
 *   acaba en milisegundos soltaba el candado antes de que la otra instancia
 *   llegara a pedirlo, y corría dos veces seguidas en el mismo minuto.
 * - Si el candado mismo falla (no hay conexión), la tarea CORRE sin candado y
 *   queda un error en el log: es el comportamiento de antes, y es preferible a
 *   que una falla del candado apague todas las tareas programadas.
 * - En el escritorio (SQLite) y en las pruebas queda solo el seguro en memoria.
 * - Se apaga con CANDADO_JOBS_ENABLED=false.
 */
const CLASE_CANDADO = 7412;
const RETENCION_MS = 20_000;
const ESPERA_CANDADO_MS = 8_000;

const logger = new Logger('CandadoJob');
const enCurso = new Set<string>();

export interface ClienteDeCandados {
  $queryRaw: (...args: any[]) => Promise<any>;
}

export interface OpcionesCandado {
  /** Tiempo mínimo que se retiene el candado desde que se tomó. */
  retenerMs?: number;
  /** Cliente a usar (pruebas). Debe ir siempre por la misma conexión. */
  cliente?: ClienteDeCandados;
}

const esPostgres = () => /^postgres(ql)?:/i.test(String(process.env.DATABASE_URL ?? ''));

/** La misma base, pero con una sola conexión que no se cierra por inactividad. */
export function urlDeCandados(url: string): string {
  const u = new URL(url);
  u.searchParams.set('connection_limit', '1');
  u.searchParams.set('max_idle_connection_lifetime', '0');
  return u.toString();
}

let clientePropio: ClienteDeCandados | null = null;
function clienteDeCandados(): ClienteDeCandados {
  if (!clientePropio) {
    clientePropio = new PrismaClient({
      datasources: { db: { url: urlDeCandados(String(process.env.DATABASE_URL)) } },
    });
  }
  return clientePropio;
}

function candadoEncendido(opciones: OpcionesCandado): boolean {
  if (opciones.cliente) return true;
  if (process.env.CANDADO_JOBS_ENABLED === 'false') return false;
  // Las pruebas llaman a las tareas con un Prisma falso: no hay base.
  if (process.env.NODE_ENV === 'test') return false;
  return esPostgres();
}

const conLimite = <T>(promesa: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const reloj = setTimeout(() => reject(new Error(`sin respuesta en ${ms} ms`)), ms);
    promesa.then(
      (v) => (clearTimeout(reloj), resolve(v)),
      (e) => (clearTimeout(reloj), reject(e)),
    );
  });

async function soltar(cliente: ClienteDeCandados, nombre: string): Promise<void> {
  try {
    await cliente.$queryRaw`SELECT pg_advisory_unlock(${CLASE_CANDADO}::int, hashtext(${nombre}))`;
  } catch (error: any) {
    // Si la conexión se cayó, Postgres ya lo soltó.
    logger.warn(`No se pudo soltar el candado de "${nombre}": ${error?.message ?? error}`);
  }
}

/** Devuelve true si lo tomó, false si lo tiene otra instancia. Lanza si el candado no responde. */
async function tomar(cliente: ClienteDeCandados, nombre: string): Promise<boolean> {
  const pedido: Promise<Array<{ tomado: boolean }>> = cliente.$queryRaw`
    SELECT pg_try_advisory_lock(${CLASE_CANDADO}::int, hashtext(${nombre})) AS tomado`;
  try {
    const filas = await conLimite(pedido, ESPERA_CANDADO_MS);
    return Boolean(filas?.[0]?.tomado);
  } catch (error) {
    // Si la respuesta llega tarde y sí lo tomó, se devuelve para no dejarlo colgado.
    pedido.then((filas) => (filas?.[0]?.tomado ? soltar(cliente, nombre) : undefined)).catch(() => undefined);
    throw error;
  }
}

/**
 * Corre `trabajo` solo si nadie más (ni esta instancia ni otra) está corriendo
 * la tarea `nombre`. Si está tomada devuelve `undefined` sin correr nada.
 */
export async function conCandado<T>(
  nombre: string,
  trabajo: () => Promise<T> | T,
  opciones: OpcionesCandado = {},
): Promise<T | undefined> {
  if (enCurso.has(nombre)) {
    logger.debug(`"${nombre}" sigue corriendo en esta instancia: se salta.`);
    return undefined;
  }
  enCurso.add(nombre);
  let cliente: ClienteDeCandados | null = null;
  let tomadoEn = 0;
  try {
    if (candadoEncendido(opciones)) {
      try {
        const c = opciones.cliente ?? clienteDeCandados();
        if (!(await tomar(c, nombre))) {
          logger.debug(`"${nombre}" está corriendo en otra instancia: se salta.`);
          return undefined;
        }
        cliente = c;
        tomadoEn = Date.now();
      } catch (error: any) {
        logger.error(`El candado de "${nombre}" no respondió (${error?.message ?? error}): corre sin candado.`);
      }
    }
    return await trabajo();
  } finally {
    enCurso.delete(nombre);
    if (cliente) {
      const c = cliente;
      const falta = (opciones.retenerMs ?? RETENCION_MS) - (Date.now() - tomadoEn);
      if (falta <= 0) await soltar(c, nombre);
      else setTimeout(() => void soltar(c, nombre), falta).unref?.();
    }
  }
}

/**
 * Lo mismo como decorador, para los `@Cron`:
 *
 *   @Cron('* * * * *')
 *   @ConCandado('leads-envios-masivos')
 *   async ejecutar() { ... }
 *
 * Copia la metadata del método original, así funciona encima o debajo de
 * `@Cron`. Si la tarea está tomada, el método devuelve `undefined`.
 */
export function ConCandado(nombre: string, opciones: OpcionesCandado = {}): MethodDecorator {
  return (_clase, _metodo, descriptor: PropertyDescriptor) => {
    const original = descriptor.value as (...args: any[]) => any;
    const envuelto = function (this: unknown, ...args: any[]) {
      return conCandado(nombre, () => original.apply(this, args), opciones);
    };
    Object.defineProperty(envuelto, 'name', { value: original.name });
    for (const clave of Reflect.getMetadataKeys(original)) {
      Reflect.defineMetadata(clave, Reflect.getMetadata(clave, original), envuelto);
    }
    descriptor.value = envuelto;
    return descriptor;
  };
}
