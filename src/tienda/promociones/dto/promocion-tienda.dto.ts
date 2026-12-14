import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  ArrayMinSize,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ALCANCES_PROMOCION, BENEFICIOS_PROMOCION, TIPOS_PROMOCION } from '../promocion-tienda';
import type { AlcancePromocion, BeneficioPromocion, TipoPromocion } from '../promocion-tienda';
import { ItemValidarCuponDto } from '../../cupones/dto/cupon-tienda.dto';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const vacioANull = ({ value }: { value: unknown }) => (value === '' || value === undefined ? null : value);
/** "" o null = sin valor (se lee del objeto original: @Type convertiría "" en 0). */
const numeroONull = ({ obj, key }: { obj: Record<string, unknown>; key: string }) => {
  const v = obj[key];
  if (v === '' || v === null || v === undefined) return null;
  return typeof v === 'string' ? Number(v) : v;
};
const idsEnteros = { each: true, message: 'Los ids deben ser números enteros' };

/**
 * Crear/editar una promoción. Las reglas que cruzan campos (porcentaje
 * 1–100, fin ≥ inicio, ids de la empresa, conjuntos no vacíos) las revisa
 * el servicio.
 */
export class GuardarPromocionTiendaDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Ponle un nombre a la promoción' })
  @MaxLength(60, { message: 'El nombre puede tener hasta 60 caracteres' })
  nombre: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  descripcion?: string | null;

  @IsIn(TIPOS_PROMOCION as unknown as string[], { message: 'Tipo de promoción inválido' })
  tipo: TipoPromocion;

  @IsOptional()
  @IsBoolean()
  activo?: boolean;

  @Transform(numeroONull)
  @IsOptional()
  @IsInt({ message: 'La prioridad debe ser un número entero' })
  @Min(0)
  @Max(1000)
  prioridad?: number | null;

  @Transform(vacioANull)
  @IsOptional()
  @Matches(FECHA, { message: 'Fecha de inicio inválida' })
  fechaInicio?: string | null;

  @Transform(vacioANull)
  @IsOptional()
  @Matches(FECHA, { message: 'Fecha de fin inválida' })
  fechaFin?: string | null;

  @Transform(numeroONull)
  @IsOptional()
  @IsNumber({}, { message: 'El valor debe ser un número' })
  @Min(0)
  valor?: number | null;

  @Transform(numeroONull)
  @IsOptional()
  @IsNumber({}, { message: 'El monto mínimo debe ser un número' })
  @Min(0)
  montoMinimo?: number | null;

  @Transform(numeroONull)
  @IsOptional()
  @IsInt({ message: 'Los usos máximos deben ser un número entero' })
  @Min(1)
  usosMaximos?: number | null;

  @IsOptional()
  @IsBoolean()
  combinableConCupon?: boolean;

  /** Solo "monto fijo por pedido": ¿se suma a las promos de producto? (por defecto sí). */
  @IsOptional()
  @IsBoolean()
  combinableConPromociones?: boolean;

  @IsOptional()
  @IsIn(ALCANCES_PROMOCION as unknown as string[], { message: 'Alcance inválido' })
  alcance?: AlcancePromocion;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsInt(idsEnteros)
  categoriaIds?: number[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsInt(idsEnteros)
  productoIds?: number[];

  @Transform(numeroONull)
  @IsOptional()
  @IsInt({ message: 'La cantidad a comprar debe ser un número entero' })
  @Min(1)
  @Max(50)
  cantidadCompra?: number | null;

  @Transform(numeroONull)
  @IsOptional()
  @IsInt({ message: 'La cantidad que se lleva debe ser un número entero' })
  @Min(1)
  @Max(50)
  cantidadLleva?: number | null;

  @IsOptional()
  @IsBoolean()
  llevaIgualCompra?: boolean;

  @IsOptional()
  @IsIn(ALCANCES_PROMOCION as unknown as string[], { message: 'Alcance de lo que se lleva inválido' })
  llevaAlcance?: AlcancePromocion;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsInt(idsEnteros)
  llevaCategoriaIds?: number[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsInt(idsEnteros)
  llevaProductoIds?: number[];

  @IsOptional()
  @IsIn(BENEFICIOS_PROMOCION as unknown as string[], { message: 'Beneficio inválido' })
  beneficio?: BeneficioPromocion;

  @Transform(numeroONull)
  @IsOptional()
  @IsInt({ message: 'El máximo por pedido debe ser un número entero' })
  @Min(1)
  maxAplicaciones?: number | null;
}

export class CambiarEstadoPromocionDto {
  @IsBoolean()
  activo: boolean;
}

/** "Cotizar carrito" en el checkout: el servidor recalcula promociones y cupón. */
export class CotizarCarritoTiendaDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Tu carrito está vacío' })
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ItemValidarCuponDto)
  items: ItemValidarCuponDto[];

  @IsOptional()
  @IsString()
  @MaxLength(60)
  cuponCodigo?: string;

  /** Hasta dos cupones; si viene, manda sobre `cuponCodigo`. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2, { message: 'Puedes usar hasta 2 cupones por pedido' })
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  cuponCodigos?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(30)
  celular?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  documento?: string;

  @IsOptional()
  @IsIn(['RECOJO', 'ENVIO'])
  tipoEntrega?: 'RECOJO' | 'ENVIO';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sedeId?: number;

  /** Distrito de entrega (ubigeo de 6 dígitos) para la tarifa por zona. */
  @IsOptional()
  @Matches(/^\d{6}$/, { message: 'El distrito de entrega no es válido.' })
  ubigeoEnvio?: string;
}
