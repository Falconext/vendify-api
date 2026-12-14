import { IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { Transform, Type } from 'class-transformer';

export class CreateCategoriaDto {
  // "Servicios " con espacio al final no calza con el filtro de la tienda, que
  // llega recortado en la URL: el catálogo salía vacío (YARTEC).
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  nombre: string;

  @IsString()
  @IsOptional()
  imagenUrl?: string;

  /** Categoría madre. null la vuelve principal; sin enviar, no cambia. */
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  padreId?: number | null;
}
