import {
  IsArray,
  IsEmail,
  IsInt,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  IsNumber,
  IsBoolean,
  Min,
  ValidateIf,
} from 'class-validator';

export class UpdateUserDto {
  @IsInt()
  id: number;

  @IsString()
  @IsOptional()
  nombre?: string;

  @IsEmail()
  @IsOptional()
  email?: string;

  @IsString()
  @IsOptional()
  @Length(8, 12)
  dni?: string;

  @IsString()
  @IsOptional()
  celular?: string;

  // Nueva contraseña (opcional). Si viene vacía o ausente, no se cambia.
  @IsString()
  @IsOptional()
  @Length(6, 72)
  password?: string;

  @IsInt()
  @IsOptional()
  empresaId?: number;

  @IsOptional()
  permisos?: string[];

  @IsArray()
  @IsOptional()
  sedeIds?: number[];

  // Sede que se usa como activa al loguear, entre las de sedeIds — evita el
  // selector de sede aunque el usuario tenga varias asignadas.
  @IsInt()
  @IsOptional()
  sedeDefaultId?: number;

  @IsArray()
  @IsOptional()
  subModuloIds?: number[];

  @IsBoolean()
  @IsOptional()
  puedeAnularComprobantes?: boolean;

  /** No da descuentos por línea ni globales. */
  @IsBoolean()
  @IsOptional()
  bloquearDescuentos?: boolean;

  /** No ve código, N° de orden ni tipo de paquete del courier. */
  @IsBoolean()
  @IsOptional()
  ocultarCodigosCourier?: boolean;

  /** No ve en sus listas la nota de pedido que ya se convirtió por completo (ve la nota de venta). */
  @IsBoolean()
  @IsOptional()
  ocultarPedidosConvertidos?: boolean;

  /** Debe escribir el N° de operación de cada adelanto que no es en efectivo. */
  @IsBoolean()
  @IsOptional()
  exigirNroOperacion?: boolean;

  /** Sin Panel de ventas, Panel de despacho, Couriers, guías de remisión ni editar despacho. */
  @IsBoolean()
  @IsOptional()
  sinPanelesDespacho?: boolean;

  /** Emite con la fecha de hoy: no puede fechar comprobantes en días anteriores. */
  @IsBoolean()
  @IsOptional()
  sinFechaRetroactiva?: boolean;

  @IsBoolean()
  @IsOptional()
  soloImagenesProductos?: boolean;

  // Entre las sedeIds, las que el usuario puede ver pero donde NO emite ventas.
  @IsArray()
  @IsInt({ each: true })
  @IsOptional()
  sedesSinVenta?: number[];

  @IsOptional()
  @IsString()  sistemaNegocio?: string | null;

  /** Solo emite notas de pedido (no boleta, factura ni nota de venta). */
  @IsBoolean()
  @IsOptional()
  soloNotasPedido?: boolean;

  /** Ve el inventario pero no ajusta, traslada ni ingresa/saca stock. */
  @IsBoolean()
  @IsOptional()
  inventarioSoloLectura?: boolean;

  /** No ve la clave de retiro ni cambia orden, código o tipo de paquete del envío. */
  @IsBoolean()
  @IsOptional()
  datosCourierProtegidos?: boolean;

  /** Jefe de reparto: ve el panel de reparto propio y asigna pedidos a los motorizados. */
  @IsBoolean()
  @IsOptional()
  jefeReparto?: boolean;

  /**
   * Repartidor al que queda ligado: lo vuelve un motorizado que solo ve sus
   * entregas. `null` lo desvincula.
   */
  @ValidateIf((o) => o.repartidorId !== null && o.repartidorId !== undefined)
  @IsInt()
  @Min(1)
  repartidorId?: number | null;

  /** No cambia el estado del despacho (Preparando, En camino, Entregado…). */
  @IsBoolean()
  @IsOptional()
  bloquearEstadoDespacho?: boolean;

  @IsOptional()
  @IsString()
  @IsIn(['FACTURACION', 'HOTEL'])
  sistemaProducto?: string | null;

  @IsOptional()
  @IsNumber()
  comisionGlobal?: number;

  @IsOptional()
  @IsNumber()
  comisionGlobalFija?: number;

  @IsOptional()
  @IsNumber()
  comisionGlobalVenta?: number;
}
