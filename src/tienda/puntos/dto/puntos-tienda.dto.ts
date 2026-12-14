import { IsBoolean, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { MAX_PUNTOS_AJUSTE } from '../puntos-tienda';

/** Reglas del programa (panel). Lo que no venga se queda como estaba. */
export class GuardarProgramaPuntosDto {
  @IsOptional()
  @IsBoolean()
  activo?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100)
  puntosPorSol?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001)
  @Max(10)
  valorPunto?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PUNTOS_AJUSTE)
  minimoCanje?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  maxPorcentaje?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_PUNTOS_AJUSTE)
  puntosBienvenida?: number;
}

export class ListarClientesPuntosDto {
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

/** Sumar (positivo) o quitar (negativo) puntos a mano, con el motivo. */
export class AjustarPuntosDto {
  @Type(() => Number)
  @IsInt()
  @Min(-MAX_PUNTOS_AJUSTE)
  @Max(MAX_PUNTOS_AJUSTE)
  puntos: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  nota: string;
}
