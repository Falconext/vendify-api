import { Type } from 'class-transformer';
import { IsBoolean, IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';

/** Agencia de transporte propia (PF fase 5). Sin integración: solo sus datos. */
export class AgenciaPropiaDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  nombre?: string;

  @IsOptional()
  @IsString()
  @MaxLength(250)
  direccion?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  distrito?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  provincia?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  departamento?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(250)
  referencia?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  costoFlete?: number | null;

  @IsOptional()
  @IsBoolean()
  activo?: boolean;
}
