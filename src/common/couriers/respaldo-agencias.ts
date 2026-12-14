import type { PrismaService } from '../../prisma/prisma.service';
import type { Courier } from './disponibilidad-courier';

/**
 * Respaldo de la lista de agencias (tabla CatalogoCourier). La copia en
 * memoria del servicio dura 12 h pero se pierde en cada reinicio/despliegue:
 * si en ese momento Shalom u Olva están caídos, el negocio no podía ni elegir
 * la agencia de destino. Ahora cada lista buena se guarda aquí y se usa cuando
 * el intermediario no responde.
 */
export interface Respaldo<T> {
  data: T[];
  origen: 'guardada' | 'historial';
  guardadoEn: Date | null;
}

export async function guardarAgencias(prisma: PrismaService | undefined, courier: Courier, data: unknown[]) {
  if (!prisma || !Array.isArray(data) || data.length === 0) return;
  await (prisma as any).catalogoCourier.upsert({
    where: { courier },
    create: { courier, data: data as any, total: data.length },
    update: { data: data as any, total: data.length },
  });
}

export async function leerAgencias<T>(prisma: PrismaService | undefined, courier: Courier): Promise<Respaldo<T> | null> {
  if (!prisma) return null;
  const fila = await (prisma as any).catalogoCourier.findUnique({ where: { courier } }).catch(() => null);
  if (!fila || !Array.isArray(fila.data) || fila.data.length === 0) return null;
  return { data: fila.data as T[], origen: 'guardada', guardadoEn: fila.actualizadoEn };
}

/**
 * "CARABAYLLO ESTABLO - LIMA - LIMA" → partes. Así se guardan las agencias en
 * `EnvioDespacho.agenciaDestino` (la etiqueta del selector).
 */
export function agenciaDesdeEtiqueta(terId: string, etiqueta: string) {
  const partes = String(etiqueta ?? '').split(' - ').map((x) => x.trim()).filter(Boolean);
  const nombre = partes[0] ?? '';
  const provincia = partes.length >= 3 ? partes[partes.length - 2] : '';
  const departamento = partes.length >= 2 ? partes[partes.length - 1] : '';
  return {
    terId: String(terId),
    nombre,
    departamento,
    provincia,
    distrito: '',
    estado: '',
    aereo: false,
    label: [nombre, provincia, departamento].filter(Boolean).join(' - '),
  };
}
