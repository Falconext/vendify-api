import type { ContextoAuditar, OpcionesAuditar } from './auditar.decorator';

/**
 * Qué se audita y con qué frase. Cada regla se cuelga de su ruta con
 * `@Auditar(AUD.loQueSea)`; aquí queda junto todo lo que el dueño va a leer.
 *
 * Criterio para entrar a esta lista: mueve plata, tiene efecto legal o da
 * acceso. Lo demás tiene su propio historial o no hace daño si cambia.
 */

const soles = (n: unknown, moneda?: string | null) =>
  `${moneda === 'USD' ? 'US$' : 'S/'} ${Number(n ?? 0).toFixed(2)}`;

const cuerpo = (c: ContextoAuditar) => c.req?.body ?? {};
const dato = (c: ContextoAuditar) => c.respuesta ?? {};
const registro = (c: ContextoAuditar) => c.despues ?? c.antes ?? {};
const lista = (campos: string[], nombres: Record<string, string>) =>
  campos.map((k) => nombres[k] ?? k).join(', ');

// ── Comprobantes ────────────────────────────────────────────────────────────

const TIPO_DOC: Record<string, string> = {
  '01': 'la factura',
  '03': 'la boleta',
  '07': 'la nota de crédito',
  '08': 'la nota de débito',
};
const CAMPOS_COMPROBANTE = [
  'tipoDoc',
  'serie',
  'correlativo',
  'mtoImpVenta',
  'tipoMoneda',
  'estadoEnvioSunat',
  'estadoPago',
] as const;
const nombreComprobante = (r: Record<string, any>) =>
  `${TIPO_DOC[r.tipoDoc] ?? 'la nota de venta'} ${r.serie}-${r.correlativo} por ${soles(r.mtoImpVenta, r.tipoMoneda)}`;

const comprobanteAnular: OpcionesAuditar = {
  modulo: 'COMPROBANTES',
  accion: 'ANULAR',
  entidad: 'comprobante',
  id: (req) => req.params.comprobanteId ?? req.params.id,
  campos: CAMPOS_COMPROBANTE,
  siempre: true,
  descripcion: (c) => {
    if (!c.antes) return null;
    const motivo = String(cuerpo(c).motivo ?? '').trim();
    return `Anuló ${nombreComprobante(c.antes)}${motivo ? `. Motivo: ${motivo}` : ''}`;
  },
};

const comprobanteDescartar: OpcionesAuditar = {
  modulo: 'COMPROBANTES',
  accion: 'ELIMINAR',
  entidad: 'comprobante',
  campos: CAMPOS_COMPROBANTE,
  siempre: true,
  descripcion: (c) =>
    c.antes ? `Descartó ${nombreComprobante(c.antes)}` : null,
};

const notaCredito: OpcionesAuditar = {
  modulo: 'COMPROBANTES',
  accion: 'NOTA_CREDITO',
  siempre: true,
  descripcion: (c) => {
    const afectado = String(cuerpo(c).numDocAfectado ?? '').trim();
    return `Emitió una nota de crédito${afectado ? ` sobre ${afectado}` : ''}`;
  },
};

/**
 * Editar una nota ya emitida reemplaza la venta: lo que salió de la tienda
 * vuelve al stock y lo cobrado pasa a ser "pago anterior" de lo nuevo. Se anota
 * qué productos tenía y cuáles quedaron (DEMENVER NV01-13043: una pistola de
 * S/ 2.90 se volvió una pijama de S/ 6.90 y nadie supo quién ni cuándo).
 */
const productosDeLaNota = async (prisma: any, _req: any, id: number | string) => {
  const detalles = await prisma.detalleComprobante.findMany({
    where: { comprobanteId: Number(id) },
    select: { descripcion: true, cantidad: true, mtoPrecioUnitario: true },
    orderBy: { id: 'asc' },
  });
  return {
    productos: detalles
      .map((d: any) => `${Number(d.cantidad)} × ${d.descripcion} a ${soles(d.mtoPrecioUnitario)}`)
      .join('; '),
  };
};

const notaVentaEditar: OpcionesAuditar = {
  modulo: 'COMPROBANTES',
  accion: 'EDITAR',
  entidad: 'comprobante',
  campos: [...CAMPOS_COMPROBANTE, 'fechaEmision'],
  extra: productosDeLaNota,
  camposExtra: ['productos'],
  siempre: true,
  descripcion: (c) => {
    if (!c.antes || !c.despues) return null;
    const a = c.antes;
    const d = c.despues;
    const emitida = new Date(a.fechaEmision)
      .toLocaleString('es-PE', {
        timeZone: 'America/Lima',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })
      .replace(',', '');
    const total =
      Number(a.mtoImpVenta) === Number(d.mtoImpVenta)
        ? soles(d.mtoImpVenta, d.tipoMoneda)
        : `${soles(a.mtoImpVenta, a.tipoMoneda)} → ${soles(d.mtoImpVenta, d.tipoMoneda)}`;
    return (
      `Editó la nota ${d.serie}-${d.correlativo} (emitida ${emitida}). ` +
      `Antes: ${a.productos || 'sin productos'}. Ahora: ${d.productos || 'sin productos'}. Total ${total}`
    );
  },
};

// ── Productos ───────────────────────────────────────────────────────────────

const CAMPOS_PRODUCTO = [
  'descripcion',
  'codigo',
  'precioUnitario',
  'costoFijo',
  'precioOferta',
  'stock',
  'estado',
] as const;

/** Una sede puede tener su propio precio: está en `ProductoStock`, no en el producto. */
const precioDeLaSede = async (prisma: any, req: any, id: number | string) => {
  const sedeId = req.user?.sedeId;
  if (!sedeId) return null;
  const fila = await prisma.productoStock.findUnique({
    where: { productoId_sedeId: { productoId: Number(id), sedeId } },
    select: { precioUnitarioOverride: true, precioOfertaOverride: true },
  });
  return {
    precioSede: fila?.precioUnitarioOverride ?? null,
    precioOfertaSede: fila?.precioOfertaOverride ?? null,
  };
};
const NOMBRES_PRODUCTO: Record<string, string> = {
  descripcion: 'nombre',
  codigo: 'código',
  precioUnitario: 'precio',
  costoFijo: 'costo',
  precioOferta: 'precio de oferta',
  stock: 'stock',
  estado: 'estado',
  precioSede: 'precio de la sede',
  precioOfertaSede: 'precio de oferta de la sede',
};

const precioO = (n: unknown) => (n == null ? 'precio general' : soles(n));

const productoEditar: OpcionesAuditar = {
  modulo: 'PRODUCTOS',
  accion: 'EDITAR',
  entidad: 'producto',
  campos: CAMPOS_PRODUCTO,
  extra: precioDeLaSede,
  camposExtra: ['precioSede', 'precioOfertaSede'],
  descripcion: (c) => {
    const nombre = registro(c).descripcion;
    const { campos, antes, despues } = c.cambios;
    const precio = ['precioUnitario', 'precioSede'].find((k) =>
      campos.includes(k),
    );
    if (precio) {
      const otros = campos.filter((k) => k !== precio);
      const cambio =
        precio === 'precioSede'
          ? `Cambió el precio de "${nombre}" en su sede: ${precioO(antes.precioSede)} → ${precioO(despues.precioSede)}`
          : `Cambió el precio de "${nombre}" de ${soles(antes.precioUnitario)} a ${soles(despues.precioUnitario)}`;
      return (
        cambio +
        (otros.length ? ` (también: ${lista(otros, NOMBRES_PRODUCTO)})` : '')
      );
    }
    return `Editó el producto "${nombre}": ${lista(campos, NOMBRES_PRODUCTO)}`;
  },
};

const productoEstado: OpcionesAuditar = {
  modulo: 'PRODUCTOS',
  accion: 'EDITAR',
  entidad: 'producto',
  campos: ['descripcion', 'estado'],
  descripcion: (c) =>
    `${c.despues?.estado === 'ACTIVO' ? 'Activó' : 'Desactivó'} el producto "${registro(c).descripcion}"`,
};

const productoEliminar: OpcionesAuditar = {
  modulo: 'PRODUCTOS',
  accion: 'ELIMINAR',
  entidad: 'producto',
  campos: CAMPOS_PRODUCTO,
  siempre: true,
  descripcion: (c) =>
    c.antes ? `Eliminó el producto "${c.antes.descripcion}"` : null,
};

const productoEliminarTodo: OpcionesAuditar = {
  modulo: 'PRODUCTOS',
  accion: 'ELIMINAR',
  siempre: true,
  descripcion: () => 'Eliminó todos los productos del catálogo',
};

const productoImportar: OpcionesAuditar = {
  modulo: 'PRODUCTOS',
  accion: 'IMPORTAR',
  siempre: true,
  descripcion: () =>
    'Importó productos desde un Excel (puede cambiar precios y stock)',
};

const reprecioExcel: OpcionesAuditar = {
  modulo: 'PRODUCTOS',
  accion: 'EDITAR',
  siempre: true,
  descripcion: () => 'Cambió precios de forma masiva con un Excel',
};

// ── Inventario ──────────────────────────────────────────────────────────────

const stockAjustar: OpcionesAuditar = {
  modulo: 'INVENTARIO',
  accion: 'AJUSTAR',
  entidad: 'producto',
  id: (req) => req.body?.productoId,
  campos: ['descripcion'],
  siempre: true,
  // El stock por sede no está en el producto: el antes y el después vienen
  // en el movimiento de kardex que devuelve el ajuste.
  fotos: (c) => {
    const m = dato(c);
    if (m.stockAnterior == null || m.stockActual == null) return null;
    return {
      antes: { stock: Number(m.stockAnterior) },
      despues: { stock: Number(m.stockActual) },
    };
  },
  descripcion: (c) => {
    const { tipoAjuste, cantidad, motivo } = cuerpo(c);
    const nombre =
      registro(c).descripcion ?? `producto #${cuerpo(c).productoId}`;
    const movimiento =
      tipoAjuste === 'CORRECCION'
        ? `lo dejó en ${cantidad}`
        : `${tipoAjuste === 'NEGATIVO' ? 'quitó' : 'agregó'} ${cantidad}`;
    return `Ajustó el stock de "${nombre}": ${movimiento}${motivo ? `. Motivo: ${motivo}` : ''}`;
  },
};

const stockAjustarMasivo: OpcionesAuditar = {
  modulo: 'INVENTARIO',
  accion: 'AJUSTAR',
  siempre: true,
  descripcion: (c) => {
    const { ajustes, motivoGeneral } = cuerpo(c);
    const n = Array.isArray(ajustes) ? ajustes.length : 0;
    return `Ajustó el stock de ${n} producto${n === 1 ? '' : 's'} a la vez${motivoGeneral ? `. Motivo: ${motivoGeneral}` : ''}`;
  },
};

// ── Caja ────────────────────────────────────────────────────────────────────

const CAMPOS_MOVIMIENTO_CAJA = [
  'tipoMovimiento',
  'monto',
  'categoriaGasto',
  'descripcionGasto',
  'metodoPago',
  'estadoAprobacion',
] as const;

const cajaAbrir: OpcionesAuditar = {
  modulo: 'CAJA',
  accion: 'ABRIR',
  siempre: true,
  descripcion: (c) => `Abrió caja con ${soles(cuerpo(c).montoInicial)}`,
};

const cajaCerrar: OpcionesAuditar = {
  modulo: 'CAJA',
  accion: 'CERRAR',
  siempre: true,
  descripcion: (c) => {
    const diferencia = Number(dato(c).diferencia ?? 0);
    if (Math.abs(diferencia) < 0.01) return 'Cerró caja sin diferencia';
    return `Cerró caja con ${diferencia < 0 ? 'un faltante' : 'un sobrante'} de ${soles(Math.abs(diferencia))}`;
  },
};

const cajaEgreso: OpcionesAuditar = {
  modulo: 'CAJA',
  accion: 'EGRESO',
  siempre: true,
  descripcion: (c) => {
    const { monto, categoriaGasto, descripcionGasto } = cuerpo(c);
    return `Registró un egreso de ${soles(monto)} (${[categoriaGasto, descripcionGasto].filter(Boolean).join(': ')})`;
  },
};

const cajaEgresoEditar: OpcionesAuditar = {
  modulo: 'CAJA',
  accion: 'EDITAR',
  entidad: 'movimientoCaja',
  campos: CAMPOS_MOVIMIENTO_CAJA,
  descripcion: (c) =>
    c.cambios.campos.includes('monto')
      ? `Cambió un egreso de ${soles(c.cambios.antes.monto)} a ${soles(c.cambios.despues.monto)}`
      : `Editó un egreso de ${soles(registro(c).monto)}`,
};

const cajaEgresoEliminar: OpcionesAuditar = {
  modulo: 'CAJA',
  accion: 'ELIMINAR',
  entidad: 'movimientoCaja',
  campos: CAMPOS_MOVIMIENTO_CAJA,
  siempre: true,
  descripcion: (c) =>
    c.antes ? `Eliminó un egreso de ${soles(c.antes.monto)}` : null,
};

const cajaEgresoAprobar: OpcionesAuditar = {
  modulo: 'CAJA',
  accion: 'APROBAR',
  entidad: 'movimientoCaja',
  campos: CAMPOS_MOVIMIENTO_CAJA,
  siempre: true,
  descripcion: (c) => `Aprobó un egreso de ${soles(registro(c).monto)}`,
};

const cajaEgresoRechazar: OpcionesAuditar = {
  ...cajaEgresoAprobar,
  accion: 'RECHAZAR',
  descripcion: (c) => `Rechazó un egreso de ${soles(registro(c).monto)}`,
};

const cajaIngreso: OpcionesAuditar = {
  modulo: 'CAJA',
  accion: 'INGRESO',
  siempre: true,
  descripcion: (c) =>
    `Registró un ingreso de ${soles(cuerpo(c).monto)}${cuerpo(c).descripcion ? ` (${cuerpo(c).descripcion})` : ''}`,
};

const cajaIngresoEliminar: OpcionesAuditar = {
  ...cajaEgresoEliminar,
  descripcion: (c) =>
    c.antes ? `Eliminó un ingreso de ${soles(c.antes.monto)}` : null,
};

const cajaTransferir: OpcionesAuditar = {
  modulo: 'CAJA',
  accion: 'TRANSFERIR',
  siempre: true,
  descripcion: (c) =>
    `Transfirió ${soles(cuerpo(c).monto)} de su caja a otra sede`,
};

// ── Usuarios y permisos ─────────────────────────────────────────────────────

const CAMPOS_USUARIO = [
  'nombre',
  'email',
  'rol',
  'estado',
  'permisos',
  'password',
  'sedeId',
  'bloquearEdicionPrecioVenta',
  'ocultarPrecioCosto',
  'ocultarPedidosEcommerce',
  'convertirEnSupervisor',
  'noPermitirVentaProductosGratuitos',
  'restringirTransferenciasASuSede',
  'bloquearCrearEliminarProductos',
  'ocultarCodigosCourier',
  'ocultarPedidosConvertidos',
  'exigirNroOperacion',
  'sinPanelesDespacho',
  'sinFechaRetroactiva',
  'bloquearDescuentos',
  'soloImagenesProductos',
  'puedeAnularComprobantes',
  'soloNotasPedido',
  'inventarioSoloLectura',
  'datosCourierProtegidos',
  'bloquearEstadoDespacho',
  'jefeReparto',
] as const;
const NOMBRES_USUARIO: Record<string, string> = {
  nombre: 'nombre',
  email: 'correo',
  rol: 'rol',
  estado: 'estado',
  permisos: 'permisos de módulos',
  password: 'contraseña',
  sedeId: 'sede',
  puedeAnularComprobantes: 'permiso de anular comprobantes',
  bloquearDescuentos: 'bloqueo de descuentos',
  bloquearEdicionPrecioVenta: 'bloqueo de editar precios',
  ocultarPrecioCosto: 'ocultar costos',
  inventarioSoloLectura: 'inventario solo lectura',
  bloquearCrearEliminarProductos: 'bloqueo de crear/eliminar productos',
};

const usuarioCrear: OpcionesAuditar = {
  modulo: 'USUARIOS',
  accion: 'CREAR',
  entidad: 'usuario',
  id: (_req, respuesta) => respuesta?.id,
  campos: CAMPOS_USUARIO,
  siempre: true,
  descripcion: (c) => {
    const u = c.despues ?? cuerpo(c);
    return `Creó el usuario "${u.nombre}" (${u.email})`;
  },
};

const usuarioEditar: OpcionesAuditar = {
  modulo: 'USUARIOS',
  accion: 'EDITAR',
  entidad: 'usuario',
  campos: CAMPOS_USUARIO,
  descripcion: (c) => {
    const { campos } = c.cambios;
    const nombre = registro(c).nombre;
    if (campos.length === 1 && campos[0] === 'password') {
      return `Cambió la contraseña del usuario "${nombre}"`;
    }
    return `Editó el usuario "${nombre}": ${lista(campos, NOMBRES_USUARIO)}`;
  },
};

const usuarioEstado: OpcionesAuditar = {
  modulo: 'USUARIOS',
  accion: 'EDITAR',
  entidad: 'usuario',
  campos: ['nombre', 'email', 'estado'],
  descripcion: (c) =>
    `${c.despues?.estado === 'ACTIVO' ? 'Activó' : 'Desactivó'} el usuario "${registro(c).nombre}"`,
};

const usuarioPasswordPropia: OpcionesAuditar = {
  modulo: 'USUARIOS',
  accion: 'EDITAR',
  siempre: true,
  descripcion: () => 'Cambió su propia contraseña',
};

// ── Configuración ───────────────────────────────────────────────────────────

const miEmpresa = (req: any) => req.user?.empresaId;

/** Lo sensible de la empresa: a dónde va la plata, cómo se factura y las credenciales. */
const CAMPOS_EMPRESA = [
  'nombreComercial',
  'direccion',
  'yapeNumero',
  'yapeQrUrl',
  'plinNumero',
  'plinQrUrl',
  'bancoNombre',
  'numeroCuenta',
  'cci',
  'cuentaDetraccionBN',
  'mediosPagoExtra',
  'criterioIgvVentas',
  'preciosSinIgv',
  'permitirVentaSinStock',
  'permitirStockNegativo',
  'requiereAprobacionGastos',
  'requiereAprobacionCompras',
  'requiereCajaParaEmitir',
  'usuarioPse',
  'contrasenaPse',
  'sunatClientId',
  'sunatClientSecret',
  'shalomEmail',
  'shalomPassword',
] as const;

/** Lo sensible de la tienda: cobro, envío y por dónde se entra. */
const CAMPOS_TIENDA = [
  'slugTienda',
  'dominioTienda',
  'whatsappTienda',
  'yapeNumero',
  'yapeQrUrl',
  'plinNumero',
  'plinQrUrl',
  'bancoNombre',
  'numeroCuenta',
  'cci',
  'aceptaEfectivo',
  'tiendaExigePago',
  'tiendaAdelantoMinimoPct',
  'aceptaEnvio',
  'aceptaRecojo',
  'couriersTienda',
  'costoEnvioFijo',
  'envioGratisDesdeSoles',
  'envioACoordinar',
  'envioSoloZonas',
  'zonasEnvio',
  'minimoCompra',
  'tiendaVentaSinStock',
  'tiendaOcultarAgotados',
] as const;

const NOMBRES_CONFIG: Record<string, string> = {
  creditoNotasSinVencimiento: 'notas al crédito sin fecha de vencimiento',
  notaCobranzaDetalle: 'pagos en el detalle de la nota',
  adelantoConVoucher: 'voucher del adelanto',
  agenciasPropiasActivo: 'agencias propias',
  productoDatosLogisticosPos: 'peso y medidas al elegir producto',
  whatsappBotonesNota: 'botones de WhatsApp en la nota',
  filtrosFechaRapidos: 'filtros rápidos de fecha',
  fotosDespachoObligatorias: 'fotos del despacho obligatorias',
  urlResenaNegocio: 'enlace de reseñas',
  mensajeResena: 'mensaje de reseña',
  mensajePedidoRecibido: 'mensaje de pedido recibido',
  mensajePedidoEnviado: 'mensaje de pedido enviado',
  nombreComercial: 'nombre comercial',
  direccion: 'dirección',
  yapeNumero: 'número de Yape',
  yapeQrUrl: 'QR de Yape',
  plinNumero: 'número de Plin',
  plinQrUrl: 'QR de Plin',
  bancoNombre: 'banco',
  numeroCuenta: 'número de cuenta',
  cci: 'CCI',
  cuentaDetraccionBN: 'cuenta de detracciones',
  mediosPagoExtra: 'medios de pago',
  criterioIgvVentas: 'criterio de IGV',
  preciosSinIgv: 'precios sin IGV',
  permitirVentaSinStock: 'venta sin stock',
  permitirStockNegativo: 'stock negativo',
  requiereAprobacionGastos: 'aprobación de gastos',
  requiereAprobacionCompras: 'aprobación de compras',
  requiereCajaParaEmitir: 'caja obligatoria para vender',
  usuarioPse: 'usuario de facturación (PSE)',
  contrasenaPse: 'contraseña de facturación (PSE)',
  sunatClientId: 'credenciales SUNAT',
  sunatClientSecret: 'credenciales SUNAT',
  shalomEmail: 'cuenta de Shalom',
  shalomPassword: 'contraseña de Shalom',
  slugTienda: 'dirección web de la tienda',
  dominioTienda: 'dominio propio',
  whatsappTienda: 'WhatsApp de la tienda',
  aceptaEfectivo: 'pago en efectivo',
  tiendaExigePago: 'exigir pago antes del pedido',
  tiendaAdelantoMinimoPct: 'adelanto mínimo',
  aceptaEnvio: 'envío a domicilio',
  aceptaRecojo: 'recojo en tienda',
  couriersTienda: 'agencias de envío',
  costoEnvioFijo: 'costo de envío',
  envioGratisDesdeSoles: 'envío gratis desde',
  envioACoordinar: 'envío a coordinar',
  envioSoloZonas: 'envío solo a zonas',
  zonasEnvio: 'zonas de envío',
  minimoCompra: 'compra mínima',
  tiendaVentaSinStock: 'venta sin stock en la tienda',
  tiendaOcultarAgotados: 'ocultar agotados',
};

const empresaEditar: OpcionesAuditar = {
  modulo: 'CONFIGURACION',
  accion: 'EDITAR',
  entidad: 'empresa',
  id: miEmpresa,
  campos: CAMPOS_EMPRESA,
  descripcion: (c) =>
    `Cambió la configuración de la empresa: ${lista([...new Set(c.cambios.campos)], NOMBRES_CONFIG)}`,
};

const tiendaEditar: OpcionesAuditar = {
  modulo: 'CONFIGURACION',
  accion: 'EDITAR',
  entidad: 'empresa',
  id: miEmpresa,
  campos: CAMPOS_TIENDA,
  descripcion: (c) =>
    `Cambió la configuración de la tienda virtual: ${lista(c.cambios.campos, NOMBRES_CONFIG)}`,
};

const CAMPOS_CUENTA = [
  'banco',
  'numeroCuenta',
  'cci',
  'titular',
  'moneda',
  'activo',
] as const;
const nombreCuenta = (r: Record<string, any>) => `${r.banco} ${r.numeroCuenta}`;

const cuentaCrear: OpcionesAuditar = {
  modulo: 'CONFIGURACION',
  accion: 'CREAR',
  entidad: 'cuentaBancaria',
  id: (_req, respuesta) => respuesta?.id,
  campos: CAMPOS_CUENTA,
  siempre: true,
  descripcion: (c) =>
    `Agregó la cuenta bancaria ${nombreCuenta(c.despues ?? cuerpo(c))}`,
};

const cuentaEditar: OpcionesAuditar = {
  modulo: 'CONFIGURACION',
  accion: 'EDITAR',
  entidad: 'cuentaBancaria',
  campos: CAMPOS_CUENTA,
  descripcion: (c) =>
    `Editó la cuenta bancaria ${nombreCuenta(registro(c))}: ${c.cambios.campos.join(', ')}`,
};

const cuentaEliminar: OpcionesAuditar = {
  modulo: 'CONFIGURACION',
  accion: 'ELIMINAR',
  entidad: 'cuentaBancaria',
  campos: CAMPOS_CUENTA,
  siempre: true,
  descripcion: (c) =>
    c.antes ? `Quitó la cuenta bancaria ${nombreCuenta(c.antes)}` : null,
};

const shalomConectar: OpcionesAuditar = {
  modulo: 'CONFIGURACION',
  accion: 'EDITAR',
  siempre: true,
  descripcion: () => 'Conectó la cuenta de Shalom',
};
const shalomEditar: OpcionesAuditar = {
  ...shalomConectar,
  descripcion: () => 'Cambió la configuración de Shalom',
};
const shalomDesconectar: OpcionesAuditar = {
  ...shalomConectar,
  accion: 'ELIMINAR',
  descripcion: () => 'Desconectó la cuenta de Shalom',
};

const CAMPOS_SEDE = [
  'nombre',
  'direccion',
  'codigo',
  'esPrincipal',
  'permiteFacturacion',
  'activo',
] as const;

const sedeEditar: OpcionesAuditar = {
  modulo: 'CONFIGURACION',
  accion: 'EDITAR',
  entidad: 'sede',
  campos: CAMPOS_SEDE,
  descripcion: (c) =>
    `Editó la sede "${registro(c).nombre}": ${c.cambios.campos.join(', ')}`,
};

const sedeEliminar: OpcionesAuditar = {
  modulo: 'CONFIGURACION',
  accion: 'ELIMINAR',
  entidad: 'sede',
  campos: CAMPOS_SEDE,
  siempre: true,
  descripcion: (c) => (c.antes ? `Eliminó la sede "${c.antes.nombre}"` : null),
};

// ── Clientes y proveedores ──────────────────────────────────────────────────

const CAMPOS_CLIENTE = ['nombre', 'nroDoc', 'persona', 'estado'] as const;
const esProveedor = (c: ContextoAuditar) => registro(c).persona === 'PROVEEDOR';
const queEs = (c: ContextoAuditar) =>
  esProveedor(c) ? 'el proveedor' : 'el cliente';

const clienteEliminar: OpcionesAuditar = {
  modulo: (c) => (esProveedor(c) ? 'PROVEEDORES' : 'CLIENTES'),
  accion: 'ELIMINAR',
  entidad: 'cliente',
  campos: CAMPOS_CLIENTE,
  siempre: true,
  descripcion: (c) =>
    c.antes
      ? `Eliminó ${queEs(c)} "${c.antes.nombre}" (${c.antes.nroDoc})`
      : null,
};

const clienteEstado: OpcionesAuditar = {
  modulo: (c) => (esProveedor(c) ? 'PROVEEDORES' : 'CLIENTES'),
  accion: 'EDITAR',
  entidad: 'cliente',
  campos: CAMPOS_CLIENTE,
  descripcion: (c) =>
    `${c.despues?.estado === 'ACTIVO' ? 'Activó' : 'Desactivó'} ${queEs(c)} "${registro(c).nombre}"`,
};

// ── Envíos ──────────────────────────────────────────────────────────────────

// "Pago del flete": un gasto que alimenta Finanzas. El monto no vive en la
// venta sino en su despacho, así que el antes y el después salen de la respuesta.
const despachoPagoFlete: OpcionesAuditar = {
  modulo: 'COMPROBANTES',
  accion: 'EDITAR',
  entidad: 'comprobante',
  id: (req) => req.params.comprobanteId,
  campos: CAMPOS_COMPROBANTE,
  // Los campos de la venta no cambian: lo que cambia es el despacho. Si el
  // monto es el mismo, `descripcion` devuelve null y no se anota.
  siempre: true,
  fotos: (c) => {
    const r = dato(c);
    if (r.costoCourier == null) return null;
    return {
      antes: { pagoFlete: r.anterior ?? null },
      despues: { pagoFlete: Number(r.costoCourier) },
    };
  },
  descripcion: (c) => {
    const r = dato(c);
    if (r.costoCourier == null) return null;
    if (r.anterior != null && Number(r.anterior) === Number(r.costoCourier)) return null;
    const venta = registro(c);
    const antes = r.anterior != null ? ` (antes ${soles(r.anterior)})` : '';
    return `Anotó el pago del flete de ${soles(r.costoCourier)}${antes} del envío de ${venta.serie ? nombreComprobante(venta) : 'una venta'}`;
  },
};

export const AUD = {
  despachoPagoFlete,
  comprobanteAnular,
  comprobanteDescartar,
  notaCredito,
  notaVentaEditar,
  productoEditar,
  productoEstado,
  productoEliminar,
  productoEliminarTodo,
  productoImportar,
  reprecioExcel,
  stockAjustar,
  stockAjustarMasivo,
  cajaAbrir,
  cajaCerrar,
  cajaEgreso,
  cajaEgresoEditar,
  cajaEgresoEliminar,
  cajaEgresoAprobar,
  cajaEgresoRechazar,
  cajaIngreso,
  cajaIngresoEliminar,
  cajaTransferir,
  usuarioCrear,
  usuarioEditar,
  usuarioEstado,
  usuarioPasswordPropia,
  empresaEditar,
  tiendaEditar,
  cuentaCrear,
  cuentaEditar,
  cuentaEliminar,
  shalomConectar,
  shalomEditar,
  shalomDesconectar,
  sedeEditar,
  sedeEliminar,
  clienteEliminar,
  clienteEstado,
} satisfies Record<string, OpcionesAuditar>;
