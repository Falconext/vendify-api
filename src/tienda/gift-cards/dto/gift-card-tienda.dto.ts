import {
  IsBoolean,
  IsEmail,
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
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { MONTO_MAXIMO_GIFT_CARD } from '../gift-card-tienda';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const vacioANull = ({ value }: { value: unknown }) => (value === '' || value === undefined ? null : value);

export const ESTADOS_LISTA_GIFT_CARD = ['TODAS', 'CON_SALDO', 'AGOTADAS', 'VENCIDAS', 'DESACTIVADAS'] as const;

export class ListarGiftCardsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @IsIn(ESTADOS_LISTA_GIFT_CARD)
  estado?: (typeof ESTADOS_LISTA_GIFT_CARD)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pagina?: number;
}

/** Datos de quien la recibe: los comparten crear y editar. */
class DatosGiftCardDto {
  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @Matches(FECHA, { message: 'La fecha de vencimiento debe ser AAAA-MM-DD.' })
  fechaVence?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  destinatarioNombre?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  destinatarioCelular?: string | null;

  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @IsEmail({}, { message: 'El correo no es válido.' })
  @MaxLength(160)
  destinatarioEmail?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  mensaje?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  notaInterna?: string | null;
}

export class CrearGiftCardDto extends DatosGiftCardDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(MONTO_MAXIMO_GIFT_CARD)
  monto!: number;

  /** Opcional: código impreso en una tarjeta física. Vacío = se genera uno. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  codigo?: string;
}

export class ActualizarGiftCardDto extends DatosGiftCardDto {
  @IsOptional()
  @IsBoolean()
  activo?: boolean;
}

export class AjustarSaldoGiftCardDto {
  /** Con signo: positivo sube el saldo, negativo lo baja. */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-MONTO_MAXIMO_GIFT_CARD)
  @Max(MONTO_MAXIMO_GIFT_CARD)
  monto!: number;

  @IsString()
  @IsNotEmpty({ message: 'Escribe el motivo del ajuste.' })
  @MaxLength(300)
  nota!: string;
}

export class ConsultarGiftCardDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  codigo!: string;
}
