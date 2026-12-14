import { MEDIOS_VINCULABLES } from '../../common/utils/medios-pago';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  MinLength,
} from 'class-validator';

const BANCOS_VALIDOS = [
  'BCP',
  'INTERBANK',
  'BBVA',
  'SCOTIABANK',
  'PICHINCHA',
  'BANBIF',
  'NACION',
  'OTROS',
];
const TIPOS_CUENTA = ['AHORROS', 'CORRIENTE'];
const MONEDAS = ['PEN', 'USD'];
// Medios de pago digitales que abonan directo a una cuenta bancaria (Yape,
// Plin, Izipay, Niubiz POS, Mercado Pago, BBVA QR).

export class CreateCuentaBancariaDto {
  @IsString()
  @IsIn(BANCOS_VALIDOS)
  banco: string;

  @IsString()
  @MinLength(1)
  numeroCuenta: string;

  @IsOptional()
  @IsString()
  cci?: string;

  @IsOptional()
  @IsString()
  titular?: string;

  @IsOptional()
  @IsString()
  @IsIn(TIPOS_CUENTA)
  tipoCuenta?: string;

  @IsOptional()
  @IsString()
  @IsIn(MONEDAS)
  moneda?: string;

  @IsOptional()
  @IsString()
  alias?: string;

  @IsOptional()
  @IsBoolean()
  mostrarEnCotizacion?: boolean;

  @IsOptional()
  @IsString()
  @IsIn(MEDIOS_VINCULABLES)
  medioPagoVinculado?: string;

  /** Todos los medios que abonan en esta cuenta. Reemplaza a `medioPagoVinculado`. */
  @IsOptional()
  @IsArray()
  @IsIn(MEDIOS_VINCULABLES, { each: true })
  mediosPagoVinculados?: string[];

  // null quita el saldo inicial; @IsOptional también deja pasar null.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9999999999)
  saldoInicial?: number | null;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  saldoInicialFecha?: string | null;
}

export class UpdateCuentaBancariaDto {
  @IsOptional()
  @IsString()
  @IsIn(BANCOS_VALIDOS)
  banco?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  numeroCuenta?: string;

  @IsOptional()
  @IsString()
  cci?: string;

  @IsOptional()
  @IsString()
  titular?: string;

  @IsOptional()
  @IsString()
  @IsIn(TIPOS_CUENTA)
  tipoCuenta?: string;

  @IsOptional()
  @IsString()
  @IsIn(MONEDAS)
  moneda?: string;

  @IsOptional()
  @IsString()
  alias?: string;

  @IsOptional()
  @IsBoolean()
  activo?: boolean;

  @IsOptional()
  @IsBoolean()
  mostrarEnCotizacion?: boolean;

  // null desvincula el medio de la cuenta; @IsOptional también deja pasar null.
  @IsOptional()
  @IsString()
  @IsIn(MEDIOS_VINCULABLES)
  medioPagoVinculado?: string | null;

  /** Todos los medios que abonan en esta cuenta. Reemplaza a `medioPagoVinculado`. */
  @IsOptional()
  @IsArray()
  @IsIn(MEDIOS_VINCULABLES, { each: true })
  mediosPagoVinculados?: string[];

  // null quita el saldo inicial; @IsOptional también deja pasar null.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9999999999)
  saldoInicial?: number | null;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  saldoInicialFecha?: string | null;
}
