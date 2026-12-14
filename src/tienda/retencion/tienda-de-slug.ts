import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { exigirFuncionPublica, funcionesDePlan, SELECT_FEATURES_PLAN } from '../funciones-tienda';

export interface TiendaRetencion {
  id: number;
  nombre: string;
  slug: string;
}

/**
 * La tienda pública de ese slug (con plan de tienda) o 404. Por defecto exige
 * además la función del plan `tieneRetencionTienda` (cuenta, carrito guardado,
 * popup): sin ella responde 404 como si no existiera. La baja de avisos pasa
 * `exigirRetencion: false`: quien recibió un recordatorio siempre puede darse
 * de baja, aunque luego hayan apagado la función (cumplimiento).
 */
export async function tiendaDeSlug(
  prisma: Pick<PrismaService, 'empresa'>,
  slug: string,
  opts: { exigirRetencion?: boolean } = {},
): Promise<TiendaRetencion> {
  const limpio = String(slug ?? '').trim();
  if (!limpio || limpio.length > 120) throw new NotFoundException('Tienda no encontrada');
  const e = await prisma.empresa.findUnique({
    where: { slugTienda: limpio },
    select: { id: true, nombreComercial: true, razonSocial: true, slugTienda: true, plan: { select: { tieneTienda: true, ...SELECT_FEATURES_PLAN } } },
  });
  if (!e || !e.plan?.tieneTienda) throw new NotFoundException('Tienda no encontrada');
  if (opts.exigirRetencion !== false) exigirFuncionPublica(funcionesDePlan(e.plan), 'retencion');
  return { id: e.id, nombre: e.nombreComercial || e.razonSocial || 'la tienda', slug: e.slugTienda || limpio };
}

/** Base pública de los enlaces (igual que el correo de confirmación del pedido). */
export function urlTienda(slug: string, ruta: string): string {
  const base = (process.env.STORE_URL || process.env.APP_URL || process.env.FRONTEND_URL || 'https://app.vendify.pe').replace(/\/$/, '');
  return `${base}/tienda/${encodeURIComponent(slug)}${ruta}`;
}
