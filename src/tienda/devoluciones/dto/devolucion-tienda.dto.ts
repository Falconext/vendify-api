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
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { MOTIVOS_DEVOLUCION } from '../devolucion-tienda';

const ESTADOS = ['SOLICITADA', 'APROBADA', 'RECHAZADA', 'RECIBIDA', 'RESUELTA'] as const;

export class ItemSolicitudDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  itemPedidoId: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  cantidad: number;
}

/**
 * Llega como multipart (con las fotos): `items` viene como texto JSON y se
 * convierte aquí antes de validar.
 */
export class SolicitarDevolucionDto {
  @IsIn(['DEVOLUCION', 'CAMBIO'])
  tipo: 'DEVOLUCION' | 'CAMBIO';

  @IsIn(Object.keys(MOTIVOS_DEVOLUCION))
  motivo: string;

  @IsOptional()
  @IsString()
  @MaxLength(600)
  comentario?: string;

  /** Celular del pedido (sin sesión de su cuenta). */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  celular?: string;

  // Se lee del texto original (`obj`): con @Type el JSON llegaba ya convertido
  // en objetos vacíos. Cada ítem lo valida el servicio (armarItems).
  @Transform(({ obj, value }) => {
    const crudo = obj?.items;
    if (typeof crudo !== 'string') return value;
    try {
      return JSON.parse(crudo);
    } catch {
      return crudo;
    }
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  items: ItemSolicitudDto[];
}

export class GuardarPoliticaDevolucionesDto {
  @IsOptional()
  @IsBoolean()
  activo?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  diasParaPedir?: number;

  @IsOptional()
  @IsBoolean()
  permiteCambio?: boolean;

  @IsOptional()
  @IsBoolean()
  permiteReembolso?: boolean;

  @IsOptional()
  @IsBoolean()
  permiteSaldo?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  instrucciones?: string | null;
}

export class ListarDevolucionesDto {
  @IsOptional()
  @IsIn(ESTADOS)
  estado?: (typeof ESTADOS)[number];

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

export class CambiarEstadoDevolucionDto {
  @IsIn(ESTADOS)
  estado: (typeof ESTADOS)[number];

  /** Lo que verá el cliente (obligatorio al rechazar). */
  @IsOptional()
  @IsString()
  @MaxLength(600)
  respuesta?: string;

  @IsOptional()
  @IsString()
  @MaxLength(600)
  notaInterna?: string;

  @IsOptional()
  @IsBoolean()
  reingresarStock?: boolean;

  @IsOptional()
  @IsIn(['REEMBOLSO', 'SALDO_A_FAVOR', 'CAMBIO'])
  resolucion?: 'REEMBOLSO' | 'SALDO_A_FAVOR' | 'CAMBIO';

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  monto?: number;
}
