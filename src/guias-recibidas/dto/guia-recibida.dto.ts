import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';

/**
 * En multipart todo llega como texto. Un campo vacío ("") es "no lo mandó", no
 * un cero ni un texto vacío: se lee del objeto crudo porque el ValidationPipe
 * corre con `enableImplicitConversion` y para entonces `Number('')` ya es 0.
 */
const texto = () =>
  Transform(({ obj, key, value }) => {
    const crudo = (obj as Record<string, unknown>)?.[key as string] ?? value;
    if (crudo == null) return undefined;
    const limpio = String(crudo).trim();
    return limpio === '' ? undefined : limpio;
  });

const entero = () =>
  Transform(({ obj, key, value }) => {
    const crudo = (obj as Record<string, unknown>)?.[key as string] ?? value;
    if (crudo == null || String(crudo).trim() === '') return undefined;
    const n = Number(crudo);
    return Number.isFinite(n) ? n : crudo;
  });

/** En la edición un campo puede venir en `null` para borrarlo. */
const textoOBorrar = () =>
  Transform(({ obj, key, value }) => {
    const crudo = (obj as Record<string, unknown>)?.[key as string] ?? value;
    if (crudo === null) return null;
    if (crudo === undefined) return undefined;
    const limpio = String(crudo).trim();
    return limpio === '' ? null : limpio;
  });

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export class CrearGuiaRecibidaDto {
  @IsOptional()
  @entero()
  @IsInt()
  @Min(1)
  clienteId?: number;

  /** Para quien trae el equipo y no está en Clientes. */
  @IsOptional()
  @texto()
  @IsString()
  @MaxLength(200)
  clienteNombre?: string;

  @IsOptional()
  @texto()
  @IsString()
  @MaxLength(60)
  numero?: string;

  /** YYYY-MM-DD. Sin fecha se toma la de hoy en Lima. */
  @IsOptional()
  @texto()
  @Matches(FECHA, { message: 'La fecha debe tener el formato AAAA-MM-DD.' })
  fecha?: string;

  @IsOptional()
  @texto()
  @IsString()
  @MaxLength(300)
  equipo?: string;

  @IsOptional()
  @texto()
  @IsString()
  @MaxLength(1000)
  nota?: string;
}

export class ActualizarGuiaRecibidaDto {
  @IsOptional()
  @Transform(({ obj, value }) => {
    const crudo = (obj as Record<string, unknown>)?.clienteId ?? value;
    if (crudo === null) return null;
    if (crudo === undefined || String(crudo).trim() === '') return undefined;
    const n = Number(crudo);
    return Number.isFinite(n) ? n : crudo;
  })
  @IsInt()
  @Min(1)
  clienteId?: number | null;

  @IsOptional()
  @textoOBorrar()
  @IsString()
  @MaxLength(200)
  clienteNombre?: string | null;

  @IsOptional()
  @textoOBorrar()
  @IsString()
  @MaxLength(60)
  numero?: string | null;

  @IsOptional()
  @texto()
  @Matches(FECHA, { message: 'La fecha debe tener el formato AAAA-MM-DD.' })
  fecha?: string;

  @IsOptional()
  @textoOBorrar()
  @IsString()
  @MaxLength(300)
  equipo?: string | null;

  @IsOptional()
  @textoOBorrar()
  @IsString()
  @MaxLength(1000)
  nota?: string | null;
}

export class AnularGuiaRecibidaDto {
  @texto()
  @IsString({ message: 'Escribe el motivo de la anulación.' })
  @MaxLength(300)
  motivo!: string;
}

export class FiltrosGuiasRecibidasDto {
  /** Busca en número, cliente (nombre o documento), equipo y nota. */
  @IsOptional()
  @texto()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @texto()
  @Matches(FECHA)
  desde?: string;

  @IsOptional()
  @texto()
  @Matches(FECHA)
  hasta?: string;

  @IsOptional()
  @entero()
  @IsInt()
  @Min(1)
  clienteId?: number;

  /** VIGENTES (por defecto), ANULADAS o TODAS. */
  @IsOptional()
  @texto()
  @IsIn(['VIGENTES', 'ANULADAS', 'TODAS'])
  estado?: 'VIGENTES' | 'ANULADAS' | 'TODAS';

  @IsOptional()
  @entero()
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @entero()
  @IsInt()
  @Min(1)
  limit?: number;
}
