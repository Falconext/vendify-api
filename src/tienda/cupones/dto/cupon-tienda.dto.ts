import {
  ArrayMaxSize,
  ArrayMinSize,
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
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ALCANCES_CUPON, normalizarCodigoCupon, TIPOS_CUPON } from '../cupon-tienda';
import type { AlcanceCupon, TipoCupon } from '../cupon-tienda';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const vacioANull = ({ value }: { value: unknown }) =>
  value === '' || value === undefined ? null : value;
/**
 * Número opcional: "" o null = sin valor. Se lee del objeto original porque
 * @Type(() => Number) convertiría "" en 0 antes de llegar aquí.
 */
const numeroONull = ({ obj, key }: { obj: Record<string, unknown>; key: string }) => {
  const v = obj[key];
  if (v === '' || v === null || v === undefined) return null;
  return typeof v === 'string' ? Number(v) : v;
};

/**
 * Crear/editar un cupón. Las reglas que cruzan campos (porcentaje 1–100,
 * fin ≥ inicio, alcance con ids de la empresa) las revisa el servicio.
 */
export class GuardarCuponTiendaDto {
  @Transform(({ value }) => normalizarCodigoCupon(value))
  @IsString()
  @IsNotEmpty({ message: 'El código es obligatorio' })
  @Matches(/^[A-Z0-9Ñ_-]{3,30}$/, {
    message: 'El código debe tener de 3 a 30 letras, números, guion o guion bajo (sin espacios)',
  })
  codigo: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  descripcion?: string | null;

  @IsIn(TIPOS_CUPON as unknown as string[], { message: 'Tipo de cupón inválido' })
  tipo: TipoCupon;

  @Type(() => Number)
  @IsNumber({}, { message: 'El valor debe ser un número' })
  @Min(0)
  valor: number;

  @Transform(numeroONull)
  @IsOptional()
  @IsNumber({}, { message: 'El monto mínimo debe ser un número' })
  @Min(0)
  montoMinimo?: number | null;

  @Transform(numeroONull)
  @IsOptional()
  @IsNumber({}, { message: 'El descuento máximo debe ser un número' })
  @Min(0)
  descuentoMaximo?: number | null;

  /** YYYY-MM-DD en hora de Lima. */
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
  @IsInt({ message: 'Los usos máximos deben ser un número entero' })
  @Min(1)
  usosMaximos?: number | null;

  @Transform(numeroONull)
  @IsOptional()
  @IsInt({ message: 'Los usos por cliente deben ser un número entero' })
  @Min(1)
  usosPorCliente?: number | null;

  @IsOptional()
  @IsBoolean()
  soloPrimeraCompra?: boolean;

  @IsOptional()
  @IsBoolean()
  activo?: boolean;

  @IsOptional()
  @IsIn(ALCANCES_CUPON as unknown as string[], { message: 'Alcance inválido' })
  alcance?: AlcanceCupon;

  @ValidateIf((o) => o.alcance === 'CATEGORIAS')
  @IsArray()
  @ArrayMinSize(1, { message: 'Elige al menos una categoría' })
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  categoriaIds?: number[];

  @ValidateIf((o) => o.alcance === 'PRODUCTOS')
  @IsArray()
  @ArrayMinSize(1, { message: 'Elige al menos un producto' })
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  productoIds?: number[];
}

export class CambiarEstadoCuponDto {
  @IsBoolean()
  activo: boolean;
}

export class ItemValidarCuponDto {
  @IsNumber()
  productoId: number;

  @IsNumber()
  @Min(1)
  @Max(100000)
  cantidad: number;

  @IsOptional()
  @IsNumber()
  varianteId?: number;

  @IsOptional()
  @IsString()
  presentacionCodigo?: string;
}

/** "Aplicar cupón" en el checkout: el servidor recalcula todo. */
export class ValidarCuponTiendaDto {
  @IsString()
  @IsNotEmpty({ message: 'Escribe un código' })
  @MaxLength(60)
  codigo: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Tu carrito está vacío' })
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ItemValidarCuponDto)
  items: ItemValidarCuponDto[];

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
}
