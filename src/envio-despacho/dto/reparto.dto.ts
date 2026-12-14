import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { SITUACIONES_REPARTO } from '../reparto-propio';

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const MSG_DIA = 'La fecha debe tener el formato AAAA-MM-DD.';

/** `number | null`: con `null` explícito se quita; sin el campo, no se toca. */
const noEsNull = (campo: string) =>
  ValidateIf((o) => o[campo] !== null && o[campo] !== undefined);

// ───────────────────────────── Jefe ─────────────────────────────

export class JefePedidosQueryDto {
  /** Día de entrega programada. Sin fecha: lo pendiente de cualquier día + lo de hoy. */
  @IsOptional() @Matches(DIA, { message: MSG_DIA }) fecha?: string;
  @IsOptional() @Matches(DIA, { message: MSG_DIA }) fechaFin?: string;

  @IsOptional()
  @IsIn(SITUACIONES_REPARTO as unknown as string[], {
    message: 'La situación indicada no es válida.',
  })
  situacion?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) repartidorId?: number;

  /** "1" = solo los que no tienen repartidor. */
  @IsOptional() @IsString() sinAsignar?: string;

  @IsOptional() @IsString() @MaxLength(80) buscar?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class AsignarRepartoDto {
  @IsArray({ message: 'Elige al menos un pedido.' })
  @ArrayMinSize(1, { message: 'Elige al menos un pedido.' })
  @ArrayMaxSize(300, { message: 'Asigna como máximo 300 pedidos por vez.' })
  @IsInt({ each: true, message: 'Los pedidos elegidos no son válidos.' })
  comprobanteIds!: number[];

  /** El repartidor que los lleva; `null` les quita la asignación. Es obligatorio mandarlo. */
  @ValidateIf((o) => o.repartidorId !== null)
  @IsInt({ message: 'Elige a qué repartidor se asignan los pedidos.' })
  @Min(1, { message: 'Elige a qué repartidor se asignan los pedidos.' })
  repartidorId!: number | null;
}

export class ReprogramarRepartoDto {
  @IsOptional() @Matches(DIA, { message: MSG_DIA }) fechaEstimada?: string;

  @noEsNull('repartidorId')
  @IsInt({ message: 'El repartidor elegido no es válido.' })
  @Min(1, { message: 'El repartidor elegido no es válido.' })
  repartidorId?: number | null;

  @IsOptional()
  @IsIn(['MANANA', 'TARDE', 'NOCHE'], {
    message: 'El turno debe ser mañana, tarde o noche.',
  })
  turnoEnvio?: string;
}

export class DevolverRepartoDto {
  @IsOptional() @IsString() @MaxLength(300) nota?: string;
}

export class ConfirmarCobroDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'El monto no es válido.' })
  @Min(0.01, { message: 'El monto debe ser mayor a cero.' })
  monto?: number;

  @IsOptional() @IsString() @MaxLength(20) medio?: string;
  @IsOptional() @IsString() @MaxLength(60) referencia?: string;

  /**
   * "Pago del flete" (plan con Gastos de envío): lo que se le paga al
   * motorizado por este envío. Va a `EnvioDespacho.costoCourier`. Sin el campo
   * no se toca (las apps viejas no lo mandan).
   */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'El pago del flete no es válido.' })
  @Min(0, { message: 'El pago del flete no puede ser negativo.' })
  @Max(100000, { message: 'El pago del flete es demasiado alto.' })
  pagoFlete?: number;
}

// ───────────────────────────── Motorizado ─────────────────────────────

export class MisEntregasQueryDto {
  @IsOptional() @Matches(DIA, { message: MSG_DIA }) fecha?: string;

  @IsOptional()
  @IsIn(['PENDIENTES', 'HECHAS', 'TODAS'], {
    message: 'La vista debe ser PENDIENTES, HECHAS o TODAS.',
  })
  ver?: string;
}

export class MarcarEstadoRepartoDto {
  @IsString({ message: 'Indica el estado: en camino o entregado.' })
  @MaxLength(20)
  estado!: string;

  // Sin señal: la app guarda la acción y la manda después. `hechoEn` es la
  // hora del celular al hacerla y `enviadoEn` al mandarla (ver
  // `horaRealDeAccion`). Opcionales; sin ellos vale la hora de llegada.
  @IsOptional() @IsString() @MaxLength(40) hechoEn?: string;
  @IsOptional() @IsString() @MaxLength(40) enviadoEn?: string;
}

export class NoEntregadoDto {
  @IsString({ message: 'Indica por qué no se pudo entregar.' })
  @MaxLength(40)
  motivo!: string;

  @IsOptional() @IsString() @MaxLength(300) nota?: string;

  // Sin señal: la app guarda la acción y la manda después. `hechoEn` es la
  // hora del celular al hacerla y `enviadoEn` al mandarla (ver
  // `horaRealDeAccion`). Opcionales; sin ellos vale la hora de llegada.
  @IsOptional() @IsString() @MaxLength(40) hechoEn?: string;
  @IsOptional() @IsString() @MaxLength(40) enviadoEn?: string;
}

export class DeclararCobroDto {
  @Type(() => Number)
  @IsNumber({}, { message: 'Indica cuánto cobraste.' })
  @Min(0.01, { message: 'El monto cobrado debe ser mayor a cero.' })
  monto!: number;

  @IsString({ message: 'Indica cómo te pagaron.' })
  @MaxLength(20)
  medio!: string;

  @IsOptional() @IsString() @MaxLength(60) referencia?: string;
}

export class NotaEvidenciaRepartoDto {
  @IsOptional() @IsString() @MaxLength(300) nota?: string;

  // Sin señal: la app guarda la acción y la manda después. `hechoEn` es la
  // hora del celular al hacerla y `enviadoEn` al mandarla (ver
  // `horaRealDeAccion`). Opcionales; sin ellos vale la hora de llegada.
  @IsOptional() @IsString() @MaxLength(40) hechoEn?: string;
  @IsOptional() @IsString() @MaxLength(40) enviadoEn?: string;
}
