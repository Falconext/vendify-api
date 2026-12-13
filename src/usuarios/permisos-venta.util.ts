import { ForbiddenException } from '@nestjs/common';
import { verificarPuedeVenderEnSede } from './puede-vender-en-sede.util';
import { verificarSinDescuentos } from './sin-descuentos.util';

/** Qué permiso del cajero frenó la venta (lo lee la app al sincronizar). */
export type MotivoVentaNoPermitida = 'SEDE_SIN_VENTA' | 'DESCUENTO_BLOQUEADO';

/**
 * Mismo 403 y mismo texto de siempre, con el motivo a mano: el sync offline
 * lo devuelve para que la venta rechazada se entienda sin parsear el mensaje.
 */
export class VentaNoPermitidaException extends ForbiddenException {
  constructor(
    message: string,
    readonly motivo: MotivoVentaNoPermitida,
  ) {
    super(message);
    // El envelope del ERP expone `error: exception.name`: en línea sigue
    // saliendo "ForbiddenException", como antes de esta subclase.
    this.name = 'ForbiddenException';
  }
}

/** Corre una regla y etiqueta su 403 con el motivo. */
function conMotivo(motivo: MotivoVentaNoPermitida, regla: () => void) {
  try {
    regla();
  } catch (e) {
    if (e instanceof ForbiddenException && !(e instanceof VentaNoPermitidaException)) {
      throw new VentaNoPermitidaException(e.message, motivo);
    }
    throw e;
  }
}

/**
 * Los permisos del cajero sobre una venta informal (sede donde no vende y
 * `bloquearDescuentos`), en ese orden. Es la misma regla de
 * `POST /comprobante/informal`, para que la venta hecha sin señal pase por lo
 * mismo que la hecha con señal. `user.sedeId` es la sede donde se vendió.
 */
export function verificarPermisosVenta(
  user:
    | {
        rol?: string;
        bloquearDescuentos?: boolean;
        sedeId?: number | null;
        sedesSinVenta?: number[];
      }
    | undefined,
  dto: any,
) {
  conMotivo('SEDE_SIN_VENTA', () =>
    verificarPuedeVenderEnSede(user ?? {}, dto?.tipoDoc, dto?.sedeId),
  );
  conMotivo('DESCUENTO_BLOQUEADO', () => verificarSinDescuentos(user, dto));
}
