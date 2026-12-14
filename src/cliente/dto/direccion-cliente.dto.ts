import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';

/** Dirección adicional de un cliente o proveedor (la fiscal sigue en el cliente). */
export class CrearDireccionClienteDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : value))
  @IsString()
  @MaxLength(60)
  etiqueta?: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Escribe la dirección.' })
  @MaxLength(250)
  direccion: string;

  @IsOptional()
  @Transform(({ value }) => (value === '' ? undefined : value))
  @Matches(/^\d{6}$/, { message: 'El ubigeo debe tener 6 dígitos.' })
  ubigeo?: string;
}
