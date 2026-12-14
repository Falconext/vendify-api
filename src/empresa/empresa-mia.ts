import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  SECRETOS_EMPRESA,
  ocultarSecretosEmpresa,
  secretoSinCambio,
} from '../common/security/secretos-empresa';

/**
 * Lo que una empresa puede cambiar de sí misma por `PUT /empresa/mia`. El cuerpo
 * llega como Partial<> y no pasa por class-validator, así que lo que no esté en
 * estas listas se descarta: plan, vencimiento, marca, RUC o facturación solo se
 * cambian desde sistema.
 */

/** Preferencias del día a día: las usa el POS y la impresión. */
const CAMPOS_PREFERENCIA = [
  'cotizMostrarEmail',
  'cotizMostrarCuentas',
  'cotizMostrarRazonSocial',
  'cotizMostrarDetraccion',
  'cotizFormatoConfig',
  'cotizTerminosDefault',
  'cotizObservacionesDefault',
  'ventaObservacionesDefault',
  'notaVentaFormatoConfig',
  'facturaFormatoConfig',
  'boletaFormatoConfig',
  'etiquetasConfig',
  'rotuloConfig',
  'posMantenerBusqueda',
  'posComprobanteDefault',
  'mostrarQrSunat',
  'mostrarMarcaSistema',
  'mostrarUsuarioPdf',
  'kitsComoUnaLinea',
  'paquetesComoUnaLinea',
  'formatoImpresionDefault',
  'imprimirAutomatico',
  'ticketLogoSize',
  'usaCodigoBarrasManual',
  'usarPrecioLoteFefo',
] as const;

/** Datos del negocio, controles y credenciales: solo el administrador de la empresa. */
const CAMPOS_SOLO_ADMIN = [
  'nombreComercial',
  'direccion',
  'departamento',
  'provincia',
  'distrito',
  'ubigeo',
  'regimenTributario',
  'esAgenteRetencion',
  'paginaWeb',
  'logo',
  'directorTecnico',
  'cuentaDetraccionBN',
  'bancoNombre',
  'numeroCuenta',
  'cci',
  'monedaCuenta',
  'yapeNumero',
  'yapeQrUrl',
  'plinNumero',
  'plinQrUrl',
  'criterioIgvVentas',
  // Cambia lo que paga el cliente: solo el administrador.
  'preciosSinIgv',
  'leyAmazonia',
  'cobranzaCampo',
  'catalogoPorSede',
  'permitirFechaAnteriorEnSerie',
  'permitirVentaSinStock',
  'permitirStockNegativo',
  'requiereAprobacionGastos',
  'requiereAprobacionCompras',
  'requiereCajaParaEmitir',
  'cajaPrellenarMontosCierre',
  'posExigirCpeMedioPago',
  'creditoNotasSinVencimiento',
  // Control de cobros (voucher repetido): lo decide el administrador.
  'nroOperacionUnico',
  // Preventas en notas de pedido: cambia qué se puede vender sin stock.
  'preventaEnPedidos',
  // Peso y medidas en los envíos: cambia formularios de productos y despacho.
  'envioPesoMedidas',
  // PF fase 5: cobranza en la nota, voucher, agencias propias, datos
  // logísticos, botones de WhatsApp y filtros de fecha.
  'notaCobranzaDetalle',
  'adelantoConVoucher',
  'agenciasPropiasActivo',
  'productoDatosLogisticosPos',
  'whatsappBotonesNota',
  'filtrosFechaRapidos',
  'fotosDespachoObligatorias',
  'urlResenaNegocio',
  'mensajeResena',
  'mensajePedidoRecibido',
  'mensajePedidoEnviado',
  'mediosPagoExtra',
  'offlineHabilitado',
  'mayoristaMezclaActivo',
  'mayoristaMezclaCategoriaIds',
  'usuarioPse',
  'contrasenaPse',
  'sunatClientId',
  'sunatClientSecret',
  'sireClientId',
  'sireClientSecret',
  'sireUsuarioSol',
  'sireClaveSol',
  'culqiPublicKey',
  'culqiSecretKey',
  'culqiActivo',
  'niubizMerchantId',
  'niubizUsuario',
  'niubizPassword',
  'niubizActivo',
  'pasarelasUsaDemo',
  'whatsappProvider',
  'whatsappApiToken',
  'whatsappPhoneNumberId',
  'whatsappBusinessId',
  'whatsappActivo',
  'shalomEmail',
  'shalomPassword',
] as const;

const ES_SECRETO: ReadonlySet<string> = new Set(SECRETOS_EMPRESA);

export function camposDeMiEmpresa(
  cuerpo: Record<string, unknown> | null | undefined,
  rol: string,
): Record<string, unknown> {
  const datos = cuerpo ?? {};
  const presente = (campo: string) => datos[campo] !== undefined;

  if (rol !== 'ADMIN_EMPRESA' && CAMPOS_SOLO_ADMIN.some(presente)) {
    throw new ForbiddenException(
      'Solo el administrador de la empresa puede cambiar esta configuración.',
    );
  }

  const permitidos: Record<string, unknown> = {};
  for (const campo of [...CAMPOS_PREFERENCIA, ...CAMPOS_SOLO_ADMIN]) {
    if (!presente(campo)) continue;
    // Un secreto en blanco (o el marcador que devolvimos) es "no lo toqué":
    // los formularios nunca reciben el valor guardado, así que si se mandara
    // tal cual borraría la credencial. Para borrarla a propósito: `null`.
    if (ES_SECRETO.has(campo) && secretoSinCambio(datos[campo])) continue;
    permitidos[campo] = datos[campo];
  }
  return permitidos;
}

/**
 * Una empresa del Nuevo RUS solo emite boletas: el POS no puede arrancar en
 * Factura. `regimen` es el que quedará guardado (el nuevo si cambia ahora).
 */
export function validarComprobanteDefault(
  datos: Record<string, unknown>,
  regimen: string | null | undefined,
): void {
  if (
    String(datos.posComprobanteDefault ?? '').toUpperCase() === 'FACTURA' &&
    String(regimen ?? '').toUpperCase() === 'RUS'
  ) {
    throw new BadRequestException(
      'Una empresa del Nuevo RUS no emite facturas: elige Boleta o Nota de Venta.',
    );
  }
}

/**
 * La empresa como se le entrega al navegador: los secretos salen como
 * booleanos `tiene<Campo>` (ver secretos-empresa.ts), igual que en auth/perfil.
 * `whatsappApiTokenConfigured` y `shalomConfigured` se mantienen porque el web
 * y la app ya los leen.
 */
export function empresaSinSecretos<T extends Record<string, any>>(empresa: T) {
  return ocultarSecretosEmpresa({
    ...empresa,
    whatsappApiTokenConfigured: Boolean(
      empresa.whatsappApiToken ||
        (empresa.whatsappProvider === 'EMPRESA' &&
          empresa.whatsappPhoneNumberId),
    ),
    shalomConfigured: Boolean(empresa.shalomPassword),
  });
}
