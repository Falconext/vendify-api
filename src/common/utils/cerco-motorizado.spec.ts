import {
  bloqueaElCerco,
  esMotorizadoCercado,
  normalizarRuta,
  rutaPermitidaAlMotorizado,
} from './cerco-motorizado';

/**
 * El cerco del motorizado: un usuario de reparto solo pasa por su lista
 * blanca. Lo que se defiende acá es doble: que NO pueda leer nada del negocio
 * con su token, y que nadie más quede cercado por error.
 */
describe('cerco del motorizado', () => {
  const motorizado = { rol: 'USUARIO_EMPRESA', repartidorId: 7, jefeReparto: false };

  describe('a quién se cerca', () => {
    it('al USUARIO_EMPRESA ligado a un repartidor', () => {
      expect(esMotorizadoCercado(motorizado)).toBe(true);
    });

    it('no al usuario sin repartidor: el resto del sistema sigue igual', () => {
      expect(esMotorizadoCercado({ rol: 'USUARIO_EMPRESA', repartidorId: null })).toBe(false);
      expect(esMotorizadoCercado({ rol: 'USUARIO_EMPRESA' })).toBe(false);
      expect(esMotorizadoCercado({ rol: 'USUARIO_EMPRESA', repartidorId: 0 })).toBe(false);
    });

    it('no al motorizado que además es jefe de reparto', () => {
      expect(esMotorizadoCercado({ ...motorizado, jefeReparto: true })).toBe(false);
    });

    it('no a los administradores, aunque tengan un repartidor ligado', () => {
      expect(esMotorizadoCercado({ rol: 'ADMIN_EMPRESA', repartidorId: 7 })).toBe(false);
      expect(esMotorizadoCercado({ rol: 'ADMIN_SISTEMA', repartidorId: 7 })).toBe(false);
      expect(esMotorizadoCercado({ rol: 'RESELLER', repartidorId: 7 })).toBe(false);
    });

    it('no revienta sin usuario', () => {
      expect(esMotorizadoCercado(null)).toBe(false);
      expect(esMotorizadoCercado(undefined)).toBe(false);
    });
  });

  describe('normalizar la ruta', () => {
    it('quita el prefijo /api, la query y las barras sobrantes', () => {
      expect(normalizarRuta('/api/reparto/mis-entregas?fecha=2026-11-28')).toBe('reparto/mis-entregas');
      expect(normalizarRuta('/api/auth/me/')).toBe('auth/me');
      expect(normalizarRuta('/API/Auth/Me')).toBe('auth/me');
      expect(normalizarRuta('/reparto/mis-entregas')).toBe('reparto/mis-entregas');
    });

    it('rechaza rutas con trucos', () => {
      expect(normalizarRuta('/api/auth/../comprobante')).toBeNull();
      expect(normalizarRuta('/api/auth/%2e%2e/comprobante')).toBeNull();
      expect(normalizarRuta('/api/auth%2f..%2fcomprobante')).toBeNull();
      expect(normalizarRuta('/api/auth//comprobante')).toBeNull();
      expect(normalizarRuta('/api/auth\\comprobante')).toBeNull();
      expect(normalizarRuta('')).toBeNull();
      expect(normalizarRuta(undefined)).toBeNull();
    });
  });

  describe('lo que SÍ puede pedir', () => {
    it.each([
      ['GET', '/api/auth/me'],
      ['GET', '/api/auth/perfil'],
      ['POST', '/api/auth/select-sede'],
      ['POST', '/api/auth/refresh'],
      ['POST', '/api/auth/logout'],
      ['GET', '/api/reparto/mis-entregas'],
      ['GET', '/api/reparto/mis-entregas?ver=HECHAS&fecha=2026-11-28'],
      ['PATCH', '/api/reparto/mis-entregas/120/estado'],
      ['POST', '/api/reparto/mis-entregas/120/no-entregado'],
      ['POST', '/api/reparto/mis-entregas/120/cobro'],
      ['POST', '/api/reparto/mis-entregas/120/evidencias'],
      ['GET', '/api/branding/public'],
      ['GET', '/api/notificaciones'],
      ['GET', '/api/notificaciones?limit=20'],
      ['PATCH', '/api/notificaciones/leer-todas'],
      ['PATCH', '/api/notificaciones/55/leer'],
      ['POST', '/api/notificaciones/push/dispositivos'],
      ['GET', '/api/usuario/me'],
      ['PATCH', '/api/usuario/password'],
    ])('%s %s', (metodo, url) => {
      expect(rutaPermitidaAlMotorizado(metodo, url)).toBe(true);
      expect(bloqueaElCerco(motorizado, metodo, url)).toBe(false);
    });
  });

  describe('lo que NO puede pedir', () => {
    it.each([
      // El panel del jefe: no asigna ni confirma cobros.
      ['GET', '/api/reparto/jefe/pedidos'],
      ['POST', '/api/reparto/jefe/asignar'],
      ['POST', '/api/reparto/jefe/pedidos/120/confirmar-cobro'],
      ['GET', '/api/reparto/jefe/motorizados'],
      // Un prefijo parecido no es su panel.
      ['GET', '/api/reparto/mis-entregas-de-todos'],
      ['GET', '/api/reparto'],
      // Las ventas, los clientes, los costos.
      ['GET', '/api/comprobante'],
      ['GET', '/api/comprobante/120'],
      ['GET', '/api/envio-despacho/panel'],
      ['PUT', '/api/envio-despacho/comprobante/120'],
      ['POST', '/api/envio-despacho/comprobante/120/enlace-repartidor'],
      ['GET', '/api/producto'],
      ['GET', '/api/clientes'],
      ['GET', '/api/pago/comprobante/120'],
      ['GET', '/api/dashboard'],
      // Usuarios: no se cambia sus propios permisos ni ve a los demás.
      ['GET', '/api/usuario'],
      ['PUT', '/api/usuario/9'],
      ['POST', '/api/usuario'],
      // Notificaciones: la campana sí, la configuración del negocio no.
      ['PUT', '/api/notificaciones/alertas-stock'],
      ['GET', '/api/notificaciones/alertas-stock/productos'],
      ['POST', '/api/notificaciones/alertas-stock/enviar'],
      ['DELETE', '/api/notificaciones'],
      // Solo lectura en branding.
      ['POST', '/api/branding/public'],
      // Trucos con la ruta.
      ['GET', '/api/auth/../comprobante'],
      ['GET', '/api/reparto/mis-entregas/..%2f..%2fcomprobante'],
    ])('%s %s', (metodo, url) => {
      expect(bloqueaElCerco(motorizado, metodo, url)).toBe(true);
    });

    it('una ruta desconocida queda cerrada (lista blanca, no negra)', () => {
      expect(bloqueaElCerco(motorizado, 'GET', '/api/modulo-que-todavia-no-existe')).toBe(true);
    });

    it('sin URL no pasa', () => {
      expect(bloqueaElCerco(motorizado, 'GET', undefined)).toBe(true);
    });
  });

  describe('a los demás no los toca', () => {
    it.each([
      [{ rol: 'USUARIO_EMPRESA', repartidorId: null }],
      [{ rol: 'USUARIO_EMPRESA', repartidorId: 7, jefeReparto: true }],
      [{ rol: 'ADMIN_EMPRESA' }],
      [{ rol: 'ADMIN_SISTEMA' }],
      [{ rol: 'RESELLER' }],
    ])('%j pasa por cualquier ruta', (user) => {
      expect(bloqueaElCerco(user, 'GET', '/api/comprobante')).toBe(false);
      expect(bloqueaElCerco(user, 'DELETE', '/api/usuario/9')).toBe(false);
      expect(bloqueaElCerco(user, 'GET', undefined)).toBe(false);
    });
  });
});
