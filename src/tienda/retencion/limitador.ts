import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Límite por IP (en memoria, ventana fija) para lo público de la retención:
 * pedir códigos, probarlos, guardar carritos y suscribirse.
 *
 * A diferencia de rate-limit.middleware, NO se salta el loopback: estas rutas
 * mandan mensajes y crean cupones, y la IP real ya la resuelve `clientIp`.
 * Con varias réplicas cada una cuenta la suya; el límite por destino (que es
 * el que protege al comprador de recibir spam) se cuenta en la base.
 * RATE_LIMIT_DISABLED=true lo apaga, igual que el resto.
 */
export class Limitador {
  private readonly cubos = new Map<string, { n: number; hasta: number }>();
  private ultimaLimpieza = 0;

  constructor(private readonly reloj: () => number = Date.now) {}

  private apagado() {
    return String(process.env.RATE_LIMIT_DISABLED || '').toLowerCase() === 'true';
  }

  private limpiar(ahora: number) {
    if (ahora - this.ultimaLimpieza < 60_000) return;
    this.ultimaLimpieza = ahora;
    for (const [k, c] of this.cubos) if (c.hasta <= ahora) this.cubos.delete(k);
  }

  /** Lanza 429 si la clave ya llegó al límite (no suma). */
  revisar(clave: string, limite: number, mensaje: string) {
    if (this.apagado()) return;
    const ahora = this.reloj();
    const c = this.cubos.get(clave);
    if (c && c.hasta > ahora && c.n >= limite) {
      throw new HttpException(
        { message: mensaje, error: 'TooManyRequests', reintentarEnSeg: Math.ceil((c.hasta - ahora) / 1000) },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** Suma un intento a la clave. */
  sumar(clave: string, ventanaMs: number) {
    if (this.apagado()) return;
    const ahora = this.reloj();
    this.limpiar(ahora);
    const c = this.cubos.get(clave);
    if (c && c.hasta > ahora) c.n += 1;
    else this.cubos.set(clave, { n: 1, hasta: ahora + ventanaMs });
  }

  /** Revisar y sumar en un paso (cuentan todos los intentos). */
  consumir(clave: string, limite: number, ventanaMs: number, mensaje: string) {
    this.revisar(clave, limite, mensaje);
    this.sumar(clave, ventanaMs);
  }
}

export const QUINCE_MIN = 15 * 60_000;

export function demasiados(mensaje: string): HttpException {
  return new HttpException({ message: mensaje, error: 'TooManyRequests' }, HttpStatus.TOO_MANY_REQUESTS);
}
