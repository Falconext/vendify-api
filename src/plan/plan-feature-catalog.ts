export type PlanFeatureKey =
  | 'esPrueba'
  | 'tieneTienda'
  | 'tieneBanners'
  | 'tieneGaleria'
  | 'tieneCulqi'
  | 'tieneDeliveryGPS'
  | 'tieneTicketera'
  | 'tieneGestionLotes'
  | 'tieneGestionProvisiones'
  | 'tieneDescripcionRica'
  | 'tieneAnalisisFinancieroAvanzado'
  | 'tieneMultiplesSedes'
  | 'tieneAutoGenerarImagen'
  | 'tieneLocalizacion'
  // ── Envíos y couriers ──────────────────────────────────────────────────────
  // Separados por courier y por capacidad: el rastreo se cubre con la API key
  // global, mientras que crear guías consume el cupo del proveedor.
  | 'tieneShalom'
  | 'tieneShalomGuias'
  | 'tieneOlva'
  | 'tieneOlvaGuias'
  // ── Contabilidad ───────────────────────────────────────────────────────────
  // El SIRE es lo que distingue al plan Corporativo: que SUNAT le traiga las
  // compras al negocio en vez de digitarlas a mano.
  | 'tieneSire'
  // ── Mi negocio ─────────────────────────────────────────────────────────────
  // Agenda del negocio (reuniones, tareas, pagos y recordatorios). Se enciende
  // por plan desde Sistema → Planes.
  | 'tieneAgenda'
  // Guías recibidas (Comprobantes → Guías de remisión → Recibidas): la foto de
  // la guía que entrega el cliente con su equipo. El backfill la enciende en
  // los planes Corporativo; el resto, desde Sistema → Planes.
  | 'tieneGuiasRecibidas'
  // ── Tienda virtual: funciones vendibles ────────────────────────────────────
  // Nacen APAGADAS en todos los planes (no hay fila en PlanFeature ni columna
  // en Plan): el administrador las enciende plan por plan. El servidor las
  // relee en cada petición (ver src/tienda/funciones-tienda.ts).
  | 'tienePromocionesTienda'
  | 'tieneCuponesAvanzados'
  | 'tieneRetencionTienda'
  | 'tienePortadaConfigurable'
  | 'tieneGiftCardsTienda'
  | 'tienePuntosTienda'
  | 'tieneDevolucionesTienda'
  | 'tienePreventaTienda'
  | 'tieneAnaliticaTienda'
  | 'tieneComprasRecurrentesTienda';


export interface PlanFeatureCatalogItem {
  key: PlanFeatureKey;
  label: string;
  description: string;
  group: 'general' | 'tienda' | 'ventas' | 'operaciones' | 'inventario' | 'envios';
  icon: string;
  dependsOn?: PlanFeatureKey;
  limits?: Array<{
    key:
      | 'maxBanners'
      | 'maxImagenesProducto'
      | 'maxComprobantes'
      | 'maxSedes'
      | 'limiteUsuarios';
    label: string;
    hint?: string;
  }>;
}

export const PLAN_FEATURE_CATALOG: PlanFeatureCatalogItem[] = [
  {
    key: 'esPrueba',
    label: 'Plan de Prueba (Gratuito)',
    description:
      'Permite identificar planes trial y controlar promociones o onboarding.',
    group: 'general',
    icon: 'solar:gift-bold-duotone',
  },
  {
    key: 'tieneTienda',
    label: 'Tienda Virtual',
    description:
      'Activa catálogo público, pedidos online y configuración de tienda.',
    group: 'tienda',
    icon: 'solar:shop-bold-duotone',
    limits: [
      {
        key: 'maxBanners',
        label: 'Máx. banners',
        hint: '0 desactiva banners; vacío mantiene el valor actual.',
      },
      { key: 'maxImagenesProducto', label: 'Máx. imágenes/producto' },
    ],
  },
  {
    key: 'tieneBanners',
    label: 'Banners Publicitarios',
    description: 'Permite administrar banners de tienda y campañas visuales.',
    group: 'tienda',
    icon: 'solar:gallery-wide-bold-duotone',
    dependsOn: 'tieneTienda',
  },
  {
    key: 'tieneGaleria',
    label: 'Galería de Imágenes',
    description: 'Habilita galerías comerciales para productos y negocio.',
    group: 'tienda',
    icon: 'solar:gallery-bold-duotone',
    dependsOn: 'tieneTienda',
  },
  {
    key: 'tieneCulqi',
    label: 'Pasarela Pagos (Culqi)',
    description: 'Activa pagos online con tarjeta en tienda virtual.',
    group: 'tienda',
    icon: 'solar:card-bold-duotone',
    dependsOn: 'tieneTienda',
  },
  {
    key: 'tieneDeliveryGPS',
    label: 'Delivery GPS Tracker',
    description: 'Habilita trazabilidad, despacho y seguimiento de entregas.',
    group: 'operaciones',
    icon: 'solar:routing-3-bold-duotone',
  },
  {
    key: 'tieneTicketera',
    label: 'Ticketera (Impresión Térmica)',
    description: 'Permite formatos ticket 80mm y flujos de impresión térmica.',
    group: 'ventas',
    icon: 'solar:printer-bold-duotone',
  },
  {
    key: 'tieneGestionLotes',
    label: 'Gestión de Lotes',
    description:
      'Activa lotes, vencimientos, FEFO y control farmacéutico/inventario avanzado.',
    group: 'inventario',
    icon: 'solar:box-minimalistic-bold-duotone',
  },
  {
    key: 'tieneGestionProvisiones',
    label: 'Gestión de Provisiones',
    description:
      'Habilita costos provisionados y análisis avanzado de rentabilidad.',
    group: 'inventario',
    icon: 'solar:chart-square-bold-duotone',
  },
  {
    key: 'tieneDescripcionRica',
    label: 'Descripción Rica de Producto',
    description:
      'Habilita editor rich text (fichas técnicas, specs, tablas) en la página de producto de la tienda virtual.',
    group: 'tienda',
    icon: 'solar:document-text-bold-duotone',
    dependsOn: 'tieneTienda',
  },
  {
    key: 'tieneAnalisisFinancieroAvanzado',
    label: 'Análisis Financiero Avanzado',
    description:
      'Habilita simulador de ventas, punto de equilibrio y pronóstico financiero en productos.',
    group: 'ventas',
    icon: 'solar:chart-bold-duotone',
  },
  {
    key: 'tieneMultiplesSedes',
    label: 'Disponibilidad Multi-Sede',
    description:
      'Permite gestionar visibilidad y disponibilidad de productos por sede.',
    group: 'operaciones',
    icon: 'solar:buildings-bold-duotone',
  },
  {
    key: 'tieneAutoGenerarImagen',
    label: 'Auto-Generar Imágenes (IA)',
    description:
      'Habilita la generación automática de imágenes con Inteligencia Artificial.',
    group: 'operaciones',
    icon: 'solar:magic-stick-3-bold-duotone',
  },
  {
    key: 'tieneLocalizacion',
    label: 'Ubicación / Localización',
    description:
      'Permite registrar pasillos, estantes u otras referencias físicas por producto.',
    group: 'inventario',
    icon: 'solar:map-point-bold-duotone',
  },
  // ── Envíos y couriers ──────────────────────────────────────────────────────
  {
    key: 'tieneShalom',
    label: 'Shalom · rastreo de envíos',
    description:
      'Catálogo de agencias, rastreo del envío y cotización desde el panel, sin cuenta del negocio.',
    group: 'envios',
    icon: 'solar:delivery-bold-duotone',
  },
  {
    key: 'tieneShalomGuias',
    label: 'Shalom · crear guías (Pro)',
    description:
      'Conectar la cuenta Shalom Pro del negocio y emitir las guías desde el panel. Consume el cupo del proveedor.',
    group: 'envios',
    icon: 'solar:box-bold-duotone',
    dependsOn: 'tieneShalom',
  },
  {
    key: 'tieneOlva',
    label: 'Olva · rastreo de envíos',
    description:
      'Catálogo de agencias Olva, rastreo del envío y cotización desde el panel.',
    group: 'envios',
    icon: 'solar:delivery-bold-duotone',
  },
  {
    key: 'tieneOlvaGuias',
    label: 'Olva · crear guías y pedidos',
    description:
      'Registrar la guía del envío en Olva desde el despacho. Consume el cupo de la cuenta Olva.',
    group: 'envios',
    icon: 'solar:box-bold-duotone',
    dependsOn: 'tieneOlva',
  },
  {
    key: 'tieneSire',
    label: 'SIRE · traer mis compras de SUNAT',
    description:
      'Descarga del SIRE las compras y ventas que SUNAT tiene a nombre del RUC, sin digitarlas. Requiere que la empresa sea FORMAL y cargue sus credenciales del SIRE en su perfil.',
    group: 'operaciones',
    icon: 'solar:cloud-download-bold-duotone',
  },
  {
    key: 'tieneAgenda',
    label: 'Agenda',
    description:
      'Calendario del negocio en Mi negocio → Agenda: reuniones, tareas, pagos y recordatorios por semana o mes, con responsable y aviso antes de cada evento.',
    group: 'operaciones',
    icon: 'solar:calendar-bold-duotone',
  },
  {
    key: 'tieneGuiasRecibidas',
    label: 'Guías recibidas',
    description:
      'Pestaña "Recibidas" en Guías de remisión: guarda con foto la guía que entrega el cliente al dejar un equipo para reparar o darle servicio, con su número, fecha y equipo.',
    group: 'operaciones',
    icon: 'solar:document-text-bold-duotone',
  },
  // ── Tienda virtual: funciones vendibles ────────────────────────────────────
  {
    key: 'tienePromocionesTienda',
    label: 'Promociones automáticas',
    description:
      'Panel Promociones: descuentos automáticos por producto o categoría, compra X lleva Y (2x1, 2do al 50 %), monto fijo por pedido, insignias en la tienda y reporte de ventas por promoción. Los pedidos que ya llevaban promoción no cambian si se apaga.',
    group: 'tienda',
    icon: 'solar:tag-price-bold-duotone',
    dependsOn: 'tieneTienda',
  },
  {
    key: 'tieneCuponesAvanzados',
    label: 'Cupones avanzados',
    description:
      'Lotes de códigos únicos (hasta 10 000 con CSV), dos cupones por pedido (descuento + envío gratis) y reporte de ventas por cupón. El cupón simple (un código, un cupón por pedido) sigue incluido con la tienda.',
    group: 'tienda',
    icon: 'solar:ticket-sale-bold-duotone',
    dependsOn: 'tieneTienda',
  },
  {
    key: 'tieneRetencionTienda',
    label: 'Retención de clientes',
    description:
      'Cuenta del comprador sin contraseña (código por WhatsApp o correo), recordatorios de carrito abandonado con panel de seguimiento y popup de bienvenida con cupón. La baja de avisos sigue funcionando siempre.',
    group: 'tienda',
    icon: 'solar:users-group-rounded-bold-duotone',
    dependsOn: 'tieneTienda',
  },
  {
    key: 'tienePortadaConfigurable',
    label: 'Portada configurable',
    description:
      'Pestaña Secciones del editor en vivo: reordenar y ocultar los bloques de la portada. Sin la función, la portada se ve en el orden de la plantilla.',
    group: 'tienda',
    icon: 'solar:widget-5-bold-duotone',
    dependsOn: 'tieneTienda',
  },
  {
    key: 'tieneGiftCardsTienda',
    label: 'Gift cards',
    description:
      'Tarjetas de regalo con saldo: el negocio las emite y las envía por WhatsApp, y el comprador las usa como medio de pago en el checkout (en una o varias compras). Si el pedido se cancela, el saldo vuelve a la tarjeta.',
    group: 'tienda',
    icon: 'solar:gift-bold-duotone',
    dependsOn: 'tieneTienda',
  },
  {
    key: 'tienePuntosTienda',
    label: 'Puntos de fidelidad',
    description:
      'Programa de puntos: el comprador con cuenta gana puntos por cada sol cuando su pedido se entrega y los canjea como descuento en el checkout. El negocio fija cuánto gana, cuánto vale cada punto, el mínimo y el tope por pedido. Requiere Retención de clientes.',
    group: 'tienda',
    icon: 'solar:medal-ribbon-star-bold-duotone',
    dependsOn: 'tieneRetencionTienda',
  },
  {
    key: 'tieneDevolucionesTienda',
    label: 'Devoluciones y cambios',
    description:
      'El comprador pide un cambio o devolución desde el seguimiento de su pedido entregado (productos, motivo y fotos). El negocio la aprueba, recibe el producto (reingresa el stock) y la resuelve con reembolso, saldo a favor como gift card o cambio.',
    group: 'tienda',
    icon: 'solar:restart-circle-bold-duotone',
    dependsOn: 'tieneTienda',
  },
  {
    key: 'tienePreventaTienda',
    label: 'Preventa y avisos de stock',
    description:
      'Vende productos en preventa aunque no tengan stock, con su fecha de llegada, y deja que el comprador pida "Avísame cuando llegue" en un producto agotado: le llega un WhatsApp apenas vuelve el stock.',
    group: 'tienda',
    icon: 'solar:bell-bing-bold-duotone',
    dependsOn: 'tieneTienda',
  },
  {
    key: 'tieneAnaliticaTienda',
    label: 'Analítica de conversión',
    description:
      'Embudo de la tienda por visitante (visitas → ven productos → agregan al carrito → checkout → compran), por día, por canal (Facebook, Instagram, Google, TikTok, WhatsApp, directo) y dispositivo, y los productos que más se ven y se venden.',
    group: 'tienda',
    icon: 'solar:chart-2-bold-duotone',
    dependsOn: 'tieneTienda',
  },
  {
    key: 'tieneComprasRecurrentesTienda',
    label: 'Compras recurrentes',
    description:
      '"Suscríbete y ahorra": el comprador con cuenta recibe un producto cada semana, 2 semanas, 4 semanas o mes con un descuento. Cada fecha se genera solo el pedido (pendiente de pago con su medio preferido) y le llega un WhatsApp; lo pausa, salta o cancela desde Mi cuenta. Requiere Retención de clientes.',
    group: 'tienda',
    icon: 'solar:refresh-circle-bold-duotone',
    dependsOn: 'tieneRetencionTienda',
  },
];

export function getPlanFeatureKeys(): PlanFeatureKey[] {
  return PLAN_FEATURE_CATALOG.map((feature) => feature.key);
}
