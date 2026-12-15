import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { ConCandado } from '../common/utils/candado-job';

/**
 * Limpieza diaria de tablas que solo crecían.
 *
 * - `IdempotenciaApi`: claves vencidas (guardan la respuesta completa de cada
 *   llamada; 83 MB en 22 mil filas que ya nadie puede reusar).
 * - `RefreshToken`: sesiones vencidas. `auth.refresh` ya las rechaza; solo se
 *   borraban si alguien intentaba usarlas.
 * - `Notificacion`: las leídas de más de 90 días y las no leídas de más de 180.
 *   La campana muestra las últimas 20 y los "ya avisé" de los jobs miran el día
 *   o el ciclo en curso, así que nada depende de las antiguas.
 *
 * Por lotes, para no sostener un DELETE largo: cada lote es una transacción
 * corta y, si la corrida se corta, la siguiente noche sigue donde quedó.
 *
 * Se apaga con LIMPIEZA_JOBS_ENABLED=false. También con SUNAT_JOBS_ENABLED=false,
 * que es lo que ya lleva todo backend de desarrollo apuntado a la base de
 * producción: desde ahí no se borra nada.
 */
export const limpiezaJobsEnabled = (env: NodeJS.ProcessEnv = process.env): boolean =>
  env.LIMPIEZA_JOBS_ENABLED !== 'false' && env.SUNAT_JOBS_ENABLED !== 'false';

export const TAMANO_LOTE = 1000;
/** Tope por tabla y por noche: 200 mil filas. Lo que sobre sale la noche siguiente. */
export const MAX_LOTES = 200;
export const DIAS_NOTIFICACION_LEIDA = 90;
export const DIAS_NOTIFICACION_SIN_LEER = 180;

const DIA_MS = 24 * 60 * 60 * 1000;

interface ModeloBorrable {
  findMany: (args: any) => Promise<Array<{ id: number }>>;
  deleteMany: (args: any) => Promise<{ count: number }>;
}

export interface ResultadoLimpieza {
  idempotencia: number;
  refreshTokens: number;
  notificaciones: number;
}

@Injectable()
export class LimpiezaService {
  private readonly logger = new Logger(LimpiezaService.name);
  private apagadoAvisado = false;

  constructor(private readonly prisma: PrismaService) {}

  // 3:30 a. m. de Lima: sin ventas ni cierres de caja en curso.
  @Cron('30 3 * * *', { name: 'limpieza-diaria', timeZone: 'America/Lima' })
  @ConCandado('limpieza-diaria')
  async limpiarCron(ahora: Date = new Date()): Promise<ResultadoLimpieza | undefined> {
    if (!limpiezaJobsEnabled()) {
      if (!this.apagadoAvisado) {
        this.apagadoAvisado = true;
        this.logger.warn('⏸️ Limpieza diaria deshabilitada (LIMPIEZA_JOBS_ENABLED=false o SUNAT_JOBS_ENABLED=false).');
      }
      return undefined;
    }
    return this.limpiar(ahora);
  }

  async limpiar(ahora: Date = new Date()): Promise<ResultadoLimpieza> {
    const hace = (dias: number) => new Date(ahora.getTime() - dias * DIA_MS);
    const resultado: ResultadoLimpieza = {
      idempotencia: await this.borrarPorLotes('IdempotenciaApi', (this.prisma as any).idempotenciaApi, {
        expiraEn: { lt: ahora },
      }),
      refreshTokens: await this.borrarPorLotes('RefreshToken', (this.prisma as any).refreshToken, {
        expiresAt: { lt: ahora },
      }),
      notificaciones: await this.borrarPorLotes('Notificacion', (this.prisma as any).notificacion, {
        OR: [
          { leida: true, creadoEn: { lt: hace(DIAS_NOTIFICACION_LEIDA) } },
          { creadoEn: { lt: hace(DIAS_NOTIFICACION_SIN_LEER) } },
        ],
      }),
    };
    this.logger.log(
      `🧹 Limpieza diaria: ${resultado.idempotencia} claves de idempotencia vencidas, ` +
        `${resultado.refreshTokens} sesiones vencidas, ${resultado.notificaciones} notificaciones antiguas.`,
    );
    return resultado;
  }

  /** Una tabla que falla no detiene a las demás: se registra y se sigue. */
  private async borrarPorLotes(tabla: string, modelo: ModeloBorrable, where: any): Promise<number> {
    let borradas = 0;
    try {
      for (let lote = 0; lote < MAX_LOTES; lote++) {
        const filas = await modelo.findMany({
          where,
          select: { id: true },
          orderBy: { id: 'asc' },
          take: TAMANO_LOTE,
        });
        if (filas.length === 0) break;
        // Se repite la condición: una fila que cambió entre leer y borrar (una
        // clave renovada) ya no se borra.
        const { count } = await modelo.deleteMany({
          where: { id: { in: filas.map((f) => f.id) }, ...where },
        });
        borradas += count;
        if (filas.length < TAMANO_LOTE) break;
        // Lote entero sin borrar nada: algo las retiene; no dar vueltas en falso.
        if (count === 0) break;
      }
    } catch (error: any) {
      this.logger.error(
        `[Limpieza] ${tabla}: falló tras borrar ${borradas} fila(s): ${error?.message || 'Error desconocido'}`,
      );
    }
    return borradas;
  }
}
