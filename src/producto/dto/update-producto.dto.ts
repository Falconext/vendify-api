import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { PrecioMayoristaDto, CodigoBarraExtraDto } from './create-producto.dto';

export class UpdateProductoDto {
  @IsInt()
  @Type(() => Number)
  id: number;

  @IsOptional()
  @IsBoolean()
  publicarEnTienda?: boolean;

  @IsOptional()
  @IsString()
  codigo?: string;

  @IsOptional()
  @IsString()
  descripcion?: string;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  categoriaId?: number | null;

  /** Otras categorías donde también aparece (la principal es categoriaId). [] = quitar todas. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  @Type(() => Number)
  categoriasExtraIds?: number[];

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  marcaId?: number | null;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  unidadMedidaId?: number;

  @IsOptional()
  @IsString()
  tipoAfectacionIGV?: string;

  @IsOptional()
  @IsString()
  moneda?: string; // 'PEN' (soles) o 'USD' (dólares)

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  valorUnitario?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  igvPorcentaje?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  precioUnitario?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Type(() => Number)
  stock?: number;

  /**
   * Sede cuyo stock se edita: la que el Kardex está mostrando. null = "Todas
   * las sedes" (el formulario muestra el total y el stock de las variantes no
   * se toca). Sin enviar, la sede de la sesión. Solo para administradores.
   */
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  stockSedeId?: number | null;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  costoUnitario?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  costoFijo?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  comisionPorVenta?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  comisionPorcentaje?: number;

  /** No paga comisión al vendedor (delivery, servicios). */
  @IsOptional()
  @IsBoolean()
  sinComision?: boolean;

  @IsOptional()
  @IsString()
  imagenUrl?: string | null;

  @IsOptional()
  @IsBoolean()
  removerImagen?: boolean;

  @IsOptional()
  @IsString()
  localizacion?: string;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  porcentajeVenta?: number;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  porcentajeProvision?: number;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  stockMinimo?: number;

  /** Órganos y sistemas sobre los que actúa, separados por coma: la tienda busca y filtra por ellos. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  organos?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  sistemas?: string | null;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  stockMaximo?: number;

  @IsOptional()
  @IsBoolean()
  visibleEnSede?: boolean;

  @IsOptional()
  @IsBoolean()
  vendibleEnSede?: boolean;

  /** Sedes (ids) donde el producto queda disponible. Si no viene, aplica el modo de la empresa. */
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Type(() => Number)
  sedesDisponibles?: number[];

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  precioUnitarioSede?: number | null;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  precioOfertaSede?: number | null;

  @IsOptional()
  @IsString()
  ubicacionSede?: string | null;

  // Campos Farmacia
  @IsOptional()
  @IsString()
  principioActivo?: string;

  @IsOptional()
  @IsString()
  concentracion?: string;

  @IsOptional()
  @IsString()
  presentacion?: string;

  @IsOptional()
  @IsString()
  laboratorio?: string;

  @IsOptional()
  @IsString()
  unidadCompra?: string;

  @IsOptional()
  @IsString()
  unidadVenta?: string;

  @IsOptional()
  // @IsNumber() // Se recibe como string/number y se convierte
  factorConversion?: number | string;

  @IsOptional()
  @IsString()
  codigoBarras?: string;

  // 🆕 Códigos de barra ADICIONALES (mismo producto, distinto EAN por lote/importación,
  // o un código de PAQUETE con unidadesPorPaquete > 1 — ej. six-pack)
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CodigoBarraExtraDto)
  codigosBarrasExtra?: CodigoBarraExtraDto[];

  @IsOptional()
  @IsString()
  codigoDigemid?: string;

  @IsOptional()
  @IsString()
  codProdSunat?: string;

  // Datos para envío (PUNTO FERRETERO 28-11): con ellos se arma solo el
  // paquete al coordinar el envío. `null` borra el dato.
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  pesoGramos?: number | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  altoCm?: number | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  anchoCm?: number | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  largoCm?: number | null;

  // Paquetes en que viaja una unidad (vacío = caja común con el resto).
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(999)
  @Type(() => Number)
  paquetesEnvio?: number | null;

  @IsOptional()
  @IsBoolean()
  requiereReceta?: boolean;

  @IsOptional()
  @IsBoolean()
  controlado?: boolean;

  @IsOptional()
  @IsBoolean()
  refrigerado?: boolean;

  // Campos Ofertas
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  precioOferta?: number;

  @IsOptional()
  @IsString()
  fechaInicioOferta?: string | Date;

  @IsOptional()
  @IsString()
  fechaFinOferta?: string | Date;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PrecioMayoristaDto)
  preciosMayorista?: PrecioMayoristaDto[];

  @IsOptional()
  @IsString()
  descripcionLarga?: string | null;

  /** URL del video del producto (TikTok, YouTube, Instagram, Facebook o mp4). */
  @IsOptional()
  @IsString()
  videoUrl?: string | null;

  @IsOptional()
  atributosTecnicos?: Record<string, any> | null;

  @IsOptional()
  opcionesAtributos?: any;

  @IsOptional()
  valoresAtributos?: any;

  @IsOptional()
  productoPadreId?: number | null;

  @IsOptional()
  variantesConfig?: {
    valoresAtributos: Record<string, string>;
    codigo?: string;
    precioUnitario?: number;
    stock?: number;
    /** Costo neto de la talla, solo si se editó en la tabla de variantes. */
    costoUnitario?: number;
    imagenUrl?: string | null;
    codigoBarras?: string | null;
    estado?: 'ACTIVO' | 'INACTIVO';
  }[];
  /**
   * Por qué se ajustó el stock a mano (MERMA, ENCONTRADO, ERROR_REGISTRO…).
   * Queda en el concepto del movimiento de kardex: sin esto el historial solo
   * decía "Ajuste manual de stock desde inventario" y nadie sabía la razón.
   */
  @IsOptional()
  @IsString()
  motivoAjusteStock?: string;

  /** El matiz en palabras: a quién, para qué, cuál lote. */
  @IsOptional()
  @IsString()
  detalleAjusteStock?: string;

  /**
   * Qué se le puede prometer al cliente: INMEDIATA, BAJO_PEDIDO,
   * NO_DISPONIBLE (agotado, puede volver) o NO_COMERCIAL (descontinuado).
   * Omitirlo deja que se deduzca del stock.
   */
  @IsOptional()
  @IsIn(['INMEDIATA', 'BAJO_PEDIDO', 'NO_DISPONIBLE', 'NO_COMERCIAL'])
  disponibilidad?:
    | 'INMEDIATA'
    | 'BAJO_PEDIDO'
    | 'NO_DISPONIBLE'
    | 'NO_COMERCIAL';

  /** Empuje frente a productos equivalentes: 4 muy alta, 3 alta, 2 media, 1 baja. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(4)
  prioridadVenta?: number;
}
