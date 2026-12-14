import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class UpdateEmpresaUsuarioDto {
  @IsOptional()
  @IsString()
  nombre?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsString()
  password?: string;

  @IsOptional()
  @IsString()
  dni?: string;

  @IsOptional()
  @IsString()
  celular?: string;
}

export class UpdateEmpresaDto {
  @IsInt()
  id: number;

  @IsOptional()
  @IsString()
  ruc?: string;

  @IsOptional()
  @IsString()
  razonSocial?: string;

  @IsOptional()
  @IsString()
  direccion?: string;

  @IsOptional()
  @IsInt()
  planId?: number;

  @IsOptional()
  @IsString()
  tipoEmpresa?: 'FORMAL' | 'INFORMAL';

  // Régimen tributario SUNAT. En RUS solo se permiten boletas (no factura).
  @IsOptional()
  @IsIn(['GENERAL', 'RER', 'MYPE', 'RUS'])
  regimenTributario?: 'GENERAL' | 'RER' | 'MYPE' | 'RUS';

  @IsOptional()
  @IsString()
  departamento?: string;

  @IsOptional()
  @IsString()
  provincia?: string;

  @IsOptional()
  @IsString()
  distrito?: string;

  @IsOptional()
  @IsString()
  ubigeo?: string;

  @IsOptional()
  @IsInt()
  rubroId?: number;

  @IsOptional()
  @IsString()
  nombreComercial?: string;

  @IsOptional()
  @IsString()
  paginaWeb?: string;

  @IsOptional()
  @IsString()
  cuentaDetraccionBN?: string;

  @IsOptional()
  @IsString()
  fechaActivacion?: string;

  @IsOptional()
  @IsString()
  fechaExpiracion?: string;

  @IsOptional()
  @IsString()
  providerToken?: string;

  @IsOptional()
  @IsBoolean()
  esAgenteRetencion?: boolean;

  @IsOptional()
  @IsBoolean()
  cotizMostrarEmail?: boolean;

  @IsOptional()
  @IsBoolean()
  cotizMostrarCuentas?: boolean;

  @IsOptional()
  @IsBoolean()
  cotizMostrarRazonSocial?: boolean;

  @IsOptional()
  @IsBoolean()
  cotizMostrarDetraccion?: boolean;

  @IsOptional()
  @IsObject()
  cotizFormatoConfig?: Record<string, { visible?: boolean; size?: number }>;

  // Textos por defecto recordados para próximas cotizaciones
  @IsOptional()
  @IsString()
  cotizTerminosDefault?: string;

  @IsOptional()
  @IsString()
  cotizObservacionesDefault?: string;

  /** Observaciones por defecto de la venta (se precargan en el POS para todas las cajas). */
  @IsOptional()
  @IsString()
  ventaObservacionesDefault?: string;

  /** POS: mantener la búsqueda al agregar un producto (seguir agregando de la misma lista). */
  @IsOptional()
  @IsBoolean()
  posMantenerBusqueda?: boolean;

  /** POS: comprobante con el que arranca cada venta (MANTENER_ULTIMO | NOTA_DE_VENTA | BOLETA | FACTURA). */
  @IsOptional()
  @IsIn(['MANTENER_ULTIMO', 'NOTA_DE_VENTA', 'BOLETA', 'FACTURA'])
  posComprobanteDefault?: 'MANTENER_ULTIMO' | 'NOTA_DE_VENTA' | 'BOLETA' | 'FACTURA';

  /** POS: con Yape/Plin/Transferencia/Tarjeta exigir Boleta/Factura (no comprobante interno). */
  @IsOptional()
  @IsBoolean()
  posExigirCpeMedioPago?: boolean;

  /** Medios adicionales del POS ('IZIPAY LINK', 'NIUBIZ POS'…). Se limpian en el servicio. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  mediosPagoExtra?: string[];

  @IsOptional()
  @IsObject()
  notaVentaFormatoConfig?: Record<string, { visible?: boolean; size?: number }>;

  @IsOptional()
  @IsObject()
  etiquetasConfig?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  rotuloConfig?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  facturaFormatoConfig?: Record<string, { visible?: boolean; size?: number }>;

  @IsOptional()
  @IsObject()
  boletaFormatoConfig?: Record<string, { visible?: boolean; size?: number }>;

  // ── Impresión de comprobantes (Perfil → Configuración) ────────────────────
  /** QR de SUNAT al pie del comprobante (ticket / A4 / A5). */
  @IsOptional()
  @IsBoolean()
  mostrarQrSunat?: boolean;

  /** Pie con la marca del sistema en ticket, A4/A5 y cotización. */
  @IsOptional()
  @IsBoolean()
  mostrarMarcaSistema?: boolean;

  @IsOptional()
  @IsBoolean()
  mostrarUsuarioPdf?: boolean;

  @IsOptional()
  @IsBoolean()
  preciosSinIgv?: boolean;

  @IsOptional()
  @IsBoolean()
  creditoNotasSinVencimiento?: boolean;
  /** Un N° de operación no se acepta en dos pagos de ventas distintas. */
  @IsOptional()
  @IsBoolean()
  nroOperacionUnico?: boolean;

  /** Preventas en notas de pedido (productos sin stock). */
  @IsOptional()
  @IsBoolean()
  preventaEnPedidos?: boolean;

  /** PF fase 5: opciones por empresa, apagadas por defecto. */
  /** Peso y medidas en los envíos (datos de envío del producto y paquete sugerido). */
  @IsOptional()
  @IsBoolean()
  envioPesoMedidas?: boolean;

  @IsOptional()
  @IsBoolean()
  notaCobranzaDetalle?: boolean;

  @IsOptional()
  @IsBoolean()
  adelantoConVoucher?: boolean;

  @IsOptional()
  @IsBoolean()
  agenciasPropiasActivo?: boolean;

  @IsOptional()
  @IsBoolean()
  productoDatosLogisticosPos?: boolean;

  @IsOptional()
  @IsBoolean()
  whatsappBotonesNota?: boolean;

  @IsOptional()
  @IsBoolean()
  filtrosFechaRapidos?: boolean;

  @IsOptional()
  @IsBoolean()
  fotosDespachoObligatorias?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  urlResenaNegocio?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  mensajeResena?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  mensajePedidoRecibido?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  mensajePedidoEnviado?: string | null;

  /** Formato preseleccionado al imprimir: TICKET | A4 | A5. */
  @IsOptional()
  @IsIn(['TICKET', 'A4', 'A5'])
  formatoImpresionDefault?: 'TICKET' | 'A4' | 'A5';

  /** Abrir el diálogo de impresión apenas se emite el comprobante. */
  @IsOptional()
  @IsBoolean()
  imprimirAutomatico?: boolean;

  /** Permitir Factura/Boleta con fecha anterior a la del último de su serie. */
  @IsOptional()
  @IsBoolean()
  permitirFechaAnteriorEnSerie?: boolean;

  @IsOptional()
  @IsBoolean()
  usaCodigoBarrasManual?: boolean;

  @IsOptional()
  @IsInt()
  ticketLogoSize?: number;

  @IsOptional()
  @IsBoolean()
  usarPrecioLoteFefo?: boolean;

  // Sobreventa: permitir vender aunque no haya stock suficiente.
  @IsOptional()
  @IsBoolean()
  permitirVentaSinStock?: boolean;

  /** Precio por mayor sumando las unidades de productos distintos. */
  @IsBoolean()
  @IsOptional()
  mayoristaMezclaActivo?: boolean;

  /** Categorías que se mezclan; vacío = todos los productos. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  mayoristaMezclaCategoriaIds?: number[];

  // Modo offline-first de la app móvil (se activa por empresa desde el panel de sistema).
  @IsOptional()
  @IsBoolean()
  offlineHabilitado?: boolean;

  @IsOptional()
  @IsBoolean()
  cobranzaCampo?: boolean;

  @IsOptional()
  @IsBoolean()
  requiereAprobacionGastos?: boolean;

  @IsOptional()
  @IsBoolean()
  requiereAprobacionCompras?: boolean;

  // Criterio del IGV en el Análisis Financiero: ELECTRONICOS | TODOS | NINGUNO.
  @IsOptional()
  @IsIn(['ELECTRONICOS', 'TODOS', 'NINGUNO'])
  criterioIgvVentas?: 'ELECTRONICOS' | 'TODOS' | 'NINGUNO';

  // Ley de Amazonía (Ley 27037): agrega a los comprobantes la leyenda 2000
  // del Catálogo 52 que sustenta la exoneración del IGV en la zona.
  @IsOptional()
  @IsBoolean()
  leyAmazonia?: boolean;

  @IsOptional()
  @IsBoolean()
  requiereCajaParaEmitir?: boolean;

  @IsBoolean()
  @IsOptional()
  cajaPrellenarMontosCierre?: boolean;

  /** Catálogo independiente por sede: un producto nuevo solo queda disponible en la sede que lo crea. */
  @IsOptional()
  @IsBoolean()
  catalogoPorSede?: boolean;

  @IsOptional()
  @IsString()
  directorTecnico?: string;

  @IsOptional()
  @IsString()
  providerId?: string;

  @IsOptional()
  @IsString()
  @IsIn(['QPSE', 'APISUNAT', 'JAMBLE'])
  billingProvider?: 'QPSE' | 'APISUNAT' | 'JAMBLE';

  @IsOptional()
  @IsString()
  billingApiBaseUrl?: string;

  @IsOptional()
  @IsString()
  billingApiDemoBaseUrl?: string;

  @IsOptional()
  @IsString()
  billingApiToken?: string;

  @IsOptional()
  @IsString()
  billingApiUser?: string;

  @IsOptional()
  @IsString()
  billingApiPassword?: string;

  @IsOptional()
  @IsString()
  logo?: string;

  @IsOptional()
  @IsString()
  bancoNombre?: string;

  @IsOptional()
  @IsString()
  numeroCuenta?: string;

  @IsOptional()
  @IsString()
  cci?: string;

  @IsOptional()
  @IsString()
  monedaCuenta?: string;

  @IsOptional()
  @IsString()
  yapeNumero?: string;

  @IsOptional()
  @IsString()
  yapeQrUrl?: string;

  @IsOptional()
  @IsString()
  plinNumero?: string;

  @IsOptional()
  @IsString()
  plinQrUrl?: string;

  @IsOptional()
  @IsString()
  @IsIn(['default'])
  brand?: string;

  @IsOptional()
  @IsString()
  @IsIn(['facturacion', 'hotel', 'restaurante'])
  producto?: string;

  @IsOptional()
  @IsString()
  usuarioPse?: string;

  @IsOptional()
  @IsString()
  contrasenaPse?: string;

  // Credenciales de API "Consulta de Validez de CPE" de SUNAT (portal SOL).
  @IsOptional()
  @IsString()
  sunatClientId?: string;

  @IsOptional()
  @IsString()
  sunatClientSecret?: string;

  // Credenciales de API del SIRE (se generan aparte; ver sire.client.ts).
  @IsOptional()
  @IsString()
  sireClientId?: string;

  @IsOptional()
  @IsString()
  sireClientSecret?: string;

  @IsOptional()
  @IsString()
  sireUsuarioSol?: string;

  /** Clave SOL en claro solo de entrada: se guarda cifrada y nunca se devuelve. */
  @IsOptional()
  @IsString()
  sireClaveSol?: string;

  @IsOptional()
  @IsString()
  @IsIn(['PLATFORM', 'EMPRESA', 'DISABLED'])
  whatsappProvider?: 'PLATFORM' | 'EMPRESA' | 'DISABLED';

  @IsOptional()
  @IsString()
  whatsappApiToken?: string;

  @IsOptional()
  @IsString()
  whatsappPhoneNumberId?: string;

  @IsOptional()
  @IsString()
  whatsappBusinessId?: string;

  @IsOptional()
  @IsBoolean()
  whatsappActivo?: boolean;

  // Credenciales de Shalom Pro (courier) — por empresa.
  @IsOptional()
  @IsString()
  shalomEmail?: string;

  @IsOptional()
  @IsString()
  shalomPassword?: string;

  @IsOptional()
  @IsBoolean()
  usaDemo?: boolean;

  @IsOptional()
  usuario?: UpdateEmpresaUsuarioDto;
}
