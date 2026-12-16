import { IsIn, IsInt, IsOptional, IsString, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class ListComprobanteDto {
  @IsOptional()
  @IsIn(['FORMAL', 'INFORMAL', 'COTIZACION', 'TODOS'])
  tipoComprobante?: 'FORMAL' | 'INFORMAL' | 'COTIZACION' | 'TODOS';

  @IsOptional()
  @Type(() => String)
  @IsString()
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number = 10;

  @IsOptional()
  @IsString()
  sort?: string = 'fechaEmision';

  @IsOptional()
  @IsString()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc' = 'desc';

  @IsOptional()
  @Type(() => String)
  @IsString()
  fechaInicio?: string;

  @IsOptional()
  @Type(() => String)
  @IsString()
  fechaFin?: string;

  @IsOptional()
  @Type(() => String)
  @IsString()
  estado?: string;

  @IsOptional()
  @Type(() => String)
  @IsString()
  estadoPago?: string;

  // Exportar solo las notas elegidas en la lista: ids separados por coma.
  @IsOptional()
  @Type(() => String)
  @IsString()
  ids?: string;

  @IsOptional()
  @Type(() => String)
  @IsString()
  tipoDoc?: string;

  // Solo para ADMIN_EMPRESA: filtrar por sede específica
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sedeId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  usuarioId?: number;

  // Solo los comprobantes que llevan este producto (o una de sus variantes).
  // Junto con clienteId responde "¿a cuánto le dejé esto a este cliente?".
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productoId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  clienteId?: number;

  // Solo para exportación masiva: formato de salida
  @IsOptional()
  @IsString()
  @IsIn(['zip', 'pdf', 'excel', 'xlsx'])
  formato?: 'zip' | 'pdf' | 'excel' | 'xlsx';

  // Solo para exportar-resumen: CSV con las keys de las columnas opcionales que
  // el usuario dejó visibles en el panel de ventas (saldo, mpago, productos...).
  // Si no llega, se exportan todas las opcionales.
  @IsOptional()
  @Type(() => String)
  @IsString()
  columnas?: string;

  @IsOptional()
  @Type(() => String)
  @IsString()
  soloPendientesSunat?: string;

  // Filtro rápido "Pedidos sin convertir": notas de pedido vigentes sin NV/boleta/factura.
  @IsOptional()
  @Type(() => String)
  @IsString()
  sinConvertir?: string;

  // Solo para exportar-resumen: exporte del listado (todas las filas que se ven,
  // incluidas las NC de anulación, que el resumen de ventas omite).
  @IsOptional()
  @Type(() => String)
  @IsString()
  listado?: string;

  // Solo para exportar-resumen: filtros de pantalla que el backend no deduce
  // (pestaña, "sale el"…), para la cabecera del archivo.
  @IsOptional()
  @Type(() => String)
  @IsString()
  descripcionFiltros?: string;

  // Filtro "Fabricación" de las órdenes de trabajo (PENDIENTE, EN_PROCESO, ...).
  @IsOptional()
  @IsString()
  estadoOT?: string;

  // Listado sin XML/CDR en cada fila: devuelve tieneXml/tieneCdr y el código
  // de SUNAT en su lugar (ver adjuntos-sunat-listado.ts).
  @IsOptional()
  @Type(() => String)
  @IsString()
  sinAdjuntos?: string;
}
