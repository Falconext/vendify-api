import { mediosVinculablesValidos } from './medios-pago';

/**
 * Resuelve la cuenta bancaria vinculada a un medio de pago digital de la
 * empresa (Yape, Plin, Izipay, Niubiz POS, Mercado Pago, BBVA QR). Esos medios
 * abonan directo a la cuenta bancaria asociada, así que todo pago con esos medios se atribuye automáticamente a esa cuenta —
 * queda trazable en reportes/conciliación y fuera del flujo manual de depósitos
 * de caja (que solo maneja efectivo).
 *
 * Devuelve el id de la cuenta activa vinculada, o null si el medio no es
 * vinculable o la empresa no configuró el vínculo.
 */
export async function resolverCuentaVinculada(
  prisma: {
    cuentaBancaria: {
      findFirst: (args: any) => Promise<{ id: number } | null>;
    };
  },
  empresaId: number,
  medioPago?: string | null,
): Promise<number | null> {
  const [medio] = mediosVinculablesValidos([medioPago]);
  if (!medio) return null;
  const cuenta = await prisma.cuentaBancaria.findFirst({
    where: {
      empresaId,
      activo: true,
      // La lista nueva; el campo viejo, por si quedó algo sin migrar.
      OR: [{ mediosPagoVinculados: { has: medio } }, { medioPagoVinculado: medio }],
    },
    select: { id: true },
  });
  return cuenta?.id ?? null;
}
