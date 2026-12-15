import { IsString, IsOptional, IsInt, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateVehiculoDto {
  @IsString()
  placa: string;

  @IsString()
  marca: string;

  @IsOptional()
  @IsString()
  modelo?: string;

  @IsOptional()
  @IsString()
  color?: string;

  @IsOptional()
  @IsInt()
  @Min(1900)
  @Max(2100)
  @Type(() => Number)
  anio?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  kilometraje?: number;

  @IsOptional()
  @IsString()
  nivelCombustible?: string;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  clienteId?: number;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  sedeId?: number;

  @IsOptional()
  @IsString()
  observaciones?: string;

  // Equipo GPS instalado.
  @IsOptional()
  @IsString()
  gpsUbicacion?: string;

  @IsOptional()
  @IsString()
  gpsEquipo?: string;

  @IsOptional()
  @IsString()
  gpsImei?: string;

  @IsOptional()
  @IsString()
  gpsSim?: string;

  @IsOptional()
  @IsString()
  gpsOperador?: string;

  // Acceso del cliente a la app de rastreo.
  @IsOptional()
  @IsString()
  gpsApp?: string;

  @IsOptional()
  @IsString()
  gpsUsuario?: string;

  @IsOptional()
  @IsString()
  gpsClave?: string;
}
