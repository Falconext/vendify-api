import { esEstadoDeCaida } from './disponibilidad-courier';

/**
 * Sondeo liviano del intermediario para el aviso del panel. SaludCourier solo
 * se entera de una caída cuando alguien intenta una guía; el aviso tiene que
 * saberlo apenas el negocio entra. Se pide la raíz del intermediario: cualquier
 * respuesta que no sea de caída (incluso 404) significa que está arriba.
 *
 * Va aparte de SaludCourier a propósito: un sondeo fallido no debe poner en
 * pausa la creación real de guías.
 */
export const CADA_CUANTO_SONDEO_MS = 2 * 60_000;
export const TIMEOUT_SONDEO_MS = 8_000;

export interface EstadoSondeo {
  caido: boolean;
  desde: Date | null;
  revisadoEn: Date | null;
}

export class SondeoCourier {
  private estado: EstadoSondeo = { caido: false, desde: null, revisadoEn: null };
  private enCurso: Promise<EstadoSondeo> | null = null;

  constructor(
    private readonly url: () => string,
    private readonly pedir: (url: string, timeoutMs: number) => Promise<{ status: number }> = (u, t) =>
      fetch(u, { method: 'GET', signal: AbortSignal.timeout(t) }),
  ) {}

  /** Estado con como mucho 2 min de antigüedad; varias pestañas comparten el mismo sondeo. */
  revisar(ahora = Date.now()): Promise<EstadoSondeo> {
    const r = this.estado.revisadoEn?.getTime();
    if (r != null && ahora - r < CADA_CUANTO_SONDEO_MS) return Promise.resolve(this.estado);
    if (!this.enCurso) {
      this.enCurso = this.sondear(ahora).finally(() => { this.enCurso = null; });
    }
    return this.enCurso;
  }

  private async sondear(ahora: number): Promise<EstadoSondeo> {
    let caido: boolean;
    try {
      const res = await this.pedir(this.url(), TIMEOUT_SONDEO_MS);
      caido = esEstadoDeCaida(res.status);
    } catch {
      // Sin respuesta (red, timeout, DNS): para el aviso, igual es caída.
      caido = true;
    }
    this.estado = {
      caido,
      desde: caido ? (this.estado.desde ?? new Date(ahora)) : null,
      revisadoEn: new Date(ahora),
    };
    return this.estado;
  }
}
