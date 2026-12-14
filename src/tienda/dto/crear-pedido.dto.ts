import {
  IsString,
  IsEmail,
  IsOptional,
  IsArray,
  ValidateNested,
  IsNumber,
  IsEnum,
  Min,
  Max,
  IsNotEmpty,
  ArrayMinSize,
  ArrayMaxSize,
  Matches,
  IsInt,
  MaxLength,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

export class ItemPedidoDto {
  @IsNumber()
  productoId: number;

  @IsNumber()
  @Min(1)
  cantidad: number;

  @IsString()
  @IsOptional()
  observacion?: string;

  /**
   * Variante elegida (color/talla/medida), si el producto las tiene. Se manda
   * el id y el precio lo resuelve el servidor: nunca se confía en el del
   * navegador.
   */
  @IsNumber()
  @IsOptional()
  varianteId?: number;

  /**
   * Presentación elegida (ej. el código del rollo de 12 m). Es el `codigo` de
   * ProductoCodigoBarras; igual que con la variante, el precio y las unidades
   * las resuelve el servidor a partir de ese código.
   */
  @IsString()
  @IsOptional()
  presentacionCodigo?: string;
}

export enum MedioPagoTienda {
  YAPE = 'YAPE',
  PLIN = 'PLIN',
  EFECTIVO = 'EFECTIVO',
  TRANSFERENCIA = 'TRANSFERENCIA',
  TARJETA = 'TARJETA',
  /** Solo cuando las gift cards cubren todo el pedido. */
  GIFT_CARD = 'GIFT_CARD',
}

export enum TipoEntrega {
  RECOJO = 'RECOJO',
  ENVIO = 'ENVIO',
}

export class CrearPedidoDto {
  @IsString()
  clienteNombre: string;

  @IsString()
  clienteTelefono: string;

  // El correo es opcional, pero el checkout lo manda como "" cuando el
  // comprador no lo escribe, y @IsOptional solo deja pasar null/undefined:
  // el pedido se rechazaba con "clienteEmail must be an email" (29-10).
  @Transform(({ value }) => (typeof value === 'string' && !value.trim() ? undefined : value))
  @IsEmail()
  @IsOptional()
  clienteEmail?: string;

  @IsString()
  @IsOptional()
  clienteDireccion?: string;

  @IsString()
  @IsOptional()
  clienteReferencia?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ItemPedidoDto)
  items: ItemPedidoDto[];

  @IsEnum(MedioPagoTienda)
  medioPago: MedioPagoTienda;

  @IsString()
  @IsOptional()
  observaciones?: string;

  @IsString()
  @IsOptional()
  referenciaTransf?: string;

  @IsString()
  @IsOptional()
  culqiToken?: string;

  // Mismo caso: sin tarjeta el checkout lo manda como "".
  @Transform(({ value }) => (typeof value === 'string' && !value.trim() ? undefined : value))
  @IsEmail()
  @IsOptional()
  culqiEmail?: string;

  @IsEnum(TipoEntrega)
  @IsOptional()
  tipoEntrega?: TipoEntrega = TipoEntrega.RECOJO;

  @IsString()
  @IsOptional()
  agenciaEnvio?: string;

  /** Envío por agencia elegido en la tienda: SHALOM u OLVA. Ver envio-agencia.ts. */
  @IsString()
  @IsOptional()
  envioCourier?: string;

  /** Id de la agencia destino (ter_id de Shalom, código de Olva). */
  @IsString()
  @IsOptional()
  envioAgenciaId?: string;

  @IsString()
  @IsOptional()
  envioAgenciaNombre?: string;

  /** DNI/CE/RUC del comprador: la agencia lo pide al entregar. */
  @IsString()
  @IsOptional()
  clienteDocumento?: string;

  @IsNumber()
  @Min(0)
  @IsOptional()
  adelanto?: number;

  /** Captura del pago subida antes con POST public/store/:slug/voucher (pago-tienda.ts). */
  @IsString()
  @IsOptional()
  @MaxLength(600)
  voucherKey?: string;

  @IsString()
  @IsOptional()
  @MaxLength(40)
  nroOperacion?: string;

  /**
   * Total que el checkout le mostró al comprador. No decide nada del pedido
   * (lo calcula el servidor); solo frena un cobro con tarjeta por MÁS de lo
   * que el comprador vio.
   */
  @IsNumber()
  @IsOptional()
  total?: number;

  /**
   * Sede donde compra (tienda en modo CLIENTE: obligatoria si la tienda ofrece
   * varias sedes y debe ser una de ellas). En SEDE y TODAS se ignora: la sede
   * la decide la configuración (ver tienda/stock-tienda.ts).
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sedeId?: number;

  /**
   * Cupón de la tienda (tienda/cupones). El descuento lo calcula y revalida
   * el servidor; "" o ausente = pedido sin cupón, igual que siempre.
   */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  cuponCodigo?: string;

  /**
   * Token del carrito guardado para el recordatorio (tienda/retencion): al
   * comprar, ese carrito deja de recordarse y cuenta como recuperado.
   */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  carritoToken?: string;

  /** Hasta dos cupones (tienda/cupones → motivoNoCombinables); manda sobre `cuponCodigo`. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2, { message: 'Puedes usar hasta 2 cupones por pedido' })
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  cuponCodigos?: string[];

  /** Distrito de entrega (ubigeo de 6 dígitos) para la tarifa por zona. */
  @IsOptional()
  @Matches(/^\d{6}$/, { message: 'El distrito de entrega no es válido.' })
  ubigeoEnvio?: string;

  /**
   * Gift cards con las que paga (tienda/gift-cards): son un medio de pago, el
   * servidor revalida el saldo y la tarjeta o Mercado Pago cobran el resto.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3, { message: 'Puedes usar hasta 3 gift cards por pedido' })
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  giftCardCodigos?: string[];

  /**
   * Puntos de fidelidad que canjea (tienda/puntos): descuento del pedido. Solo
   * con la sesión del comprador; el servidor revalida saldo, mínimo y tope.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  puntosCanjear?: number;

  /**
   * Analítica (tienda/analitica): canal de la visita que compra y el id
   * anónimo del navegador. No cambian nada del pedido.
   */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  origenVisita?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,64}$/)
  visitanteId?: string;
}
