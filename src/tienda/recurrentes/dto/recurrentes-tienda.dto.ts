import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CANTIDAD_MAXIMA, DESCUENTO_MAXIMO, FRECUENCIAS, MEDIOS_RECURRENTES } from '../recurrentes-tienda';

// ── Panel ───────────────────────────────────────────────────────────────────

export class ListarProductosRecurrentesDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;
}

export class GuardarPlanRecurrenteDto {
  @IsBoolean()
  activo: boolean;

  @IsArray()
  @ArrayMinSize(1, { message: 'Elige al menos una frecuencia' })
  @ArrayMaxSize(FRECUENCIAS.length)
  @IsIn(FRECUENCIAS as unknown as string[], { each: true, message: 'Frecuencia no válida' })
  frecuencias: string[];

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(DESCUENTO_MAXIMO, { message: `El descuento puede ser hasta ${DESCUENTO_MAXIMO} %` })
  descuentoPct: number;
}

export class ListarSuscripcionesDto {
  @IsOptional()
  @IsIn(['ACTIVA', 'PAUSADA', 'CANCELADA'])
  estado?: 'ACTIVA' | 'PAUSADA' | 'CANCELADA';

  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pagina?: number;
}

export class CambiarEstadoSuscripcionDto {
  @IsIn(['ACTIVA', 'PAUSADA', 'CANCELADA'])
  estado: 'ACTIVA' | 'PAUSADA' | 'CANCELADA';
}

// ── Comprador ───────────────────────────────────────────────────────────────

export class SuscribirseDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productoId: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  varianteId?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(CANTIDAD_MAXIMA)
  cantidad: number;

  @IsIn(FRECUENCIAS as unknown as string[], { message: 'Frecuencia no válida' })
  frecuencia: string;

  @IsIn(['RECOJO', 'ENVIO'])
  tipoEntrega: 'RECOJO' | 'ENVIO';

  /** Dirección guardada en la cuenta (solo con envío). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  direccionId?: number;

  /** Distrito (ubigeo) si la tienda cobra el envío por zonas. */
  @IsOptional()
  @Matches(/^\d{6}$/, { message: 'El distrito de entrega no es válido.' })
  ubigeoEnvio?: string;

  @IsIn(MEDIOS_RECURRENTES as unknown as string[], { message: 'Elige cómo vas a pagar' })
  medioPago: string;

  /** AAAA-MM-DD (Lima). Sin ella, la primera entrega es hoy. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'La fecha debe ser AAAA-MM-DD' })
  primeraFecha?: string;

  /** Sede donde compra (tiendas que dejan elegir sede). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sedeId?: number;
}

export class ActualizarSuscripcionDto {
  @IsOptional()
  @IsIn(FRECUENCIAS as unknown as string[], { message: 'Frecuencia no válida' })
  frecuencia?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(CANTIDAD_MAXIMA)
  cantidad?: number;

  @IsOptional()
  @IsIn(MEDIOS_RECURRENTES as unknown as string[], { message: 'Elige cómo vas a pagar' })
  medioPago?: string;
}

export class AccionSuscripcionDto {
  @IsIn(['pausar', 'reanudar', 'saltar', 'cancelar'])
  accion: 'pausar' | 'reanudar' | 'saltar' | 'cancelar';
}
