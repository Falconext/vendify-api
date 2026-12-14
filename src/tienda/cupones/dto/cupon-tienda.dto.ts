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
import {
  ALCANCES_CUPON,
  LOTE_LONGITUD_MAX,
  LOTE_LONGITUD_MIN,
  LOTE_MAX_CODIGOS,
  MAX_CUPONES_POR_PEDIDO,
  normalizarCodigoCupon,
  TIPOS_CUPON,
} from '../cupon-tienda';
import { CANALES_REPORTE, type CanalReporte } from '../../reporte-descuentos';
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
 * Reglas de un cupón (sin el código): las comparten el cupón suelto y el
 * lote. Las reglas que cruzan campos (porcentaje 1–100, fin ≥ inicio,
 * alcance con ids de la empresa) las revisa el servicio.
 */
export class ReglasCuponTiendaDto {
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

  /** ¿Va con promociones automáticas? (por defecto sí; la promo también tiene que aceptarlo). */
  @IsOptional()
  @IsBoolean()
  combinaConPromociones?: boolean;

  /** ¿Va con otro cupón de descuento? En uno de envío gratis: ¿va con uno de descuento? */
  @IsOptional()
  @IsBoolean()
  combinaConCupones?: boolean;

  /** ¿Va con un cupón de envío gratis? (por defecto sí). */
  @IsOptional()
  @IsBoolean()
  combinaConEnvioGratis?: boolean;
}

/** Crear/editar un cupón suelto (o las reglas de un lote: su código no cambia). */
export class GuardarCuponTiendaDto extends ReglasCuponTiendaDto {
  @Transform(({ value }) => normalizarCodigoCupon(value))
  @IsString()
  @IsNotEmpty({ message: 'El código es obligatorio' })
  @Matches(/^[A-Z0-9Ñ_-]{3,30}$/, {
    message: 'El código debe tener de 3 a 30 letras, números, guion o guion bajo (sin espacios)',
  })
  codigo: string;
}

/** Generar un lote de códigos únicos con las mismas reglas. */
export class CrearLoteCuponDto extends ReglasCuponTiendaDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Ponle un nombre al lote' })
  @MaxLength(80)
  nombre: string;

  @Type(() => Number)
  @IsInt({ message: 'La cantidad debe ser un número entero' })
  @Min(1)
  @Max(LOTE_MAX_CODIGOS, { message: `Hasta ${LOTE_MAX_CODIGOS} códigos por lote` })
  cantidad: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(LOTE_LONGITUD_MIN)
  @Max(LOTE_LONGITUD_MAX)
  longitud?: number;

  @IsOptional()
  @Transform(({ value }) => (value == null ? value : normalizarCodigoCupon(value)))
  @Matches(/^[A-Z0-9]{0,10}$/, { message: 'El prefijo puede tener hasta 10 letras o números' })
  prefijo?: string | null;

  /** Usos de cada código (1 = de un solo uso). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  usosPorCodigo?: number;
}

export class CodigosLoteQueryDto {
  @IsOptional()
  @IsIn(['TODOS', 'USADOS', 'DISPONIBLES'])
  estado?: 'TODOS' | 'USADOS' | 'DISPONIBLES';

  @IsOptional()
  @IsString()
  @MaxLength(40)
  buscar?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pagina?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  porPagina?: number;
}

/** Rango (YYYY-MM-DD, hora de Lima) y canal de los reportes de cupones y promociones. */
export class ReporteDescuentosQueryDto {
  @IsOptional()
  @Matches(FECHA, { message: 'Fecha "desde" inválida' })
  desde?: string;

  @IsOptional()
  @Matches(FECHA, { message: 'Fecha "hasta" inválida' })
  hasta?: string;

  @Transform(vacioANull)
  @IsOptional()
  @IsIn(CANALES_REPORTE as unknown as string[], { message: 'Canal inválido' })
  canal?: CanalReporte | null;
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

  /**
   * Cupones que el comprador ya aplicó (el nuevo se evalúa junto a ellos).
   * Con dos cupones, el segundo tiene que aceptar al primero.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CUPONES_POR_PEDIDO - 1)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  codigosPrevios?: string[];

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

  /** Distrito de entrega (ubigeo de 6 dígitos) para la tarifa por zona. */
  @IsOptional()
  @Matches(/^\d{6}$/, { message: 'El distrito de entrega no es válido.' })
  ubigeoEnvio?: string;
}
