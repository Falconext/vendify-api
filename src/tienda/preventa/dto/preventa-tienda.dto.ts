import { IsBoolean, IsInt, IsOptional, IsString, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import { Type } from 'class-transformer';

export class ListarPreventaDto {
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

export class ActualizarPreventaDto {
  @IsBoolean()
  activa: boolean;

  /** AAAA-MM-DD (fecha de Lima) o null para quitarla. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'La fecha de llegada debe ser AAAA-MM-DD' })
  fechaLlegada?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(120)
  nota?: string | null;

  /** Unidades a vender en preventa (null = sin tope). */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cupo?: number | null;
}

export class AvisameDto {
  @IsString()
  @MaxLength(20)
  celular: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  nombre?: string;
}
