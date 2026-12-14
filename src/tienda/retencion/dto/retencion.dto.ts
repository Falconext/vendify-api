import {
  ArrayMaxSize,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

// ── Cuenta del comprador ────────────────────────────────────────────────────

export class SolicitarCodigoDto {
  /** Celular (9 dígitos) o correo. */
  @IsString()
  @MaxLength(254)
  destino: string;
}

export class VerificarCodigoDto {
  @IsString()
  @MaxLength(254)
  destino: string;

  @IsString()
  @MaxLength(12)
  codigo: string;
}

export class ActualizarPerfilDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  nombre?: string | null;

  /** Si cambia, queda sin verificar hasta que entre con un código a ese número. */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  celular?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(15)
  documento?: string | null;

  @IsOptional()
  @IsBoolean()
  avisosCarrito?: boolean;
}

export class GuardarDireccionDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  etiqueta?: string | null;

  @IsString()
  @MaxLength(300)
  direccion: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  referencia?: string | null;

  @IsOptional()
  @IsBoolean()
  predeterminada?: boolean;
}

// ── Carrito abandonado ──────────────────────────────────────────────────────

export class GuardarCarritoDto {
  /** Token que devolvió el primer guardado (para actualizar el mismo carrito). */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  token?: string;

  /** Tiene que venir en `true`: la casilla marcada por el comprador. */
  @IsOptional()
  @IsBoolean()
  consentimiento?: boolean;

  @IsOptional()
  @IsIn(['WHATSAPP', 'EMAIL'])
  canal?: 'WHATSAPP' | 'EMAIL';

  @IsOptional()
  @IsString()
  @MaxLength(120)
  nombre?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  celular?: string;

  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string;

  /** Líneas del carrito tal como las guarda la tienda; se sanean en el servidor. */
  @IsArray()
  @ArrayMaxSize(50)
  items: unknown[];
}

export class TokenCarritoDto {
  @IsString()
  @MaxLength(64)
  token: string;
}

export class EnlaceDto {
  @IsString()
  @MaxLength(80)
  c: string;
}

export class ConfigCarritosDto {
  @IsBoolean()
  carritoActivo: boolean;

  @IsInt()
  @Min(1)
  @Max(48)
  carritoHoras: number;

  @IsBoolean()
  carritoSegundo: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  carritoCuponId?: number | null;
}

// ── Popup de bienvenida ─────────────────────────────────────────────────────

export class SuscribirDto {
  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  celular?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  nombre?: string;

  @Equals(true, { message: 'Debes aceptar recibir novedades para suscribirte' })
  consentimiento: boolean;
}
