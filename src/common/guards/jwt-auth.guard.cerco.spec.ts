import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard';
import { MENSAJE_CERCO_MOTORIZADO } from '../utils/cerco-motorizado';

/**
 * El cerco del motorizado se aplica en `JwtAuthGuard`, el único guard de
 * sesión, cuando passport ya resolvió el usuario (`handleRequest`). Acá se
 * prueba que el 403 salga donde debe y que el resto de usuarios pase igual
 * que siempre.
 */
describe('JwtAuthGuard — cerco del motorizado', () => {
  const guard = new JwtAuthGuard();

  const contexto = (method: string, originalUrl: string, tipo = 'http') =>
    ({
      getType: () => tipo,
      getHandler: () => () => undefined,
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => ({ method, originalUrl }) }),
    }) as unknown as ExecutionContext;

  // La sesión ya es válida: lo que se prueba es lo que viene después.
  const pasar = (user: any, method: string, url: string, tipo = 'http') =>
    guard.handleRequest(null, user, null, contexto(method, url, tipo));

  const motorizado = { id: 9, rol: 'USUARIO_EMPRESA', empresaId: 3, repartidorId: 7, jefeReparto: false };

  it('deja pasar al motorizado a sus entregas', () => {
    expect(pasar(motorizado, 'GET', '/api/reparto/mis-entregas?ver=TODAS')).toBe(motorizado);
  });

  it('deja pasar al motorizado a su sesión (me, select-sede)', () => {
    expect(pasar(motorizado, 'GET', '/api/auth/me')).toBe(motorizado);
    expect(pasar(motorizado, 'POST', '/api/auth/select-sede')).toBe(motorizado);
  });

  it('le cierra las ventas con 403 y el mensaje acordado', () => {
    const intento = () => pasar(motorizado, 'GET', '/api/comprobante?page=1');
    expect(intento).toThrow(ForbiddenException);
    expect(intento).toThrow(MENSAJE_CERCO_MOTORIZADO);
  });

  it('le cierra el panel del jefe', () => {
    expect(() => pasar(motorizado, 'POST', '/api/reparto/jefe/asignar')).toThrow(ForbiddenException);
  });

  it('no toca a un usuario sin repartidor', () => {
    const vendedora = { id: 4, rol: 'USUARIO_EMPRESA', empresaId: 3, repartidorId: null, jefeReparto: false };
    expect(pasar(vendedora, 'GET', '/api/comprobante')).toBe(vendedora);
  });

  it('no toca al jefe de reparto ni al administrador', () => {
    const jefe = { ...motorizado, jefeReparto: true };
    expect(pasar(jefe, 'GET', '/api/comprobante')).toBe(jefe);
    const admin = { id: 1, rol: 'ADMIN_EMPRESA', empresaId: 3, repartidorId: 7 };
    expect(pasar(admin, 'GET', '/api/comprobante')).toBe(admin);
  });

  it('fuera de HTTP (websocket) no aplica', () => {
    expect(pasar(motorizado, 'GET', '/api/comprobante', 'ws')).toBe(motorizado);
  });

  it('si la sesión no es válida, no se llega al cerco', () => {
    expect(() => pasar(false, 'GET', '/api/reparto/mis-entregas')).toThrow();
    expect(() => pasar(false, 'GET', '/api/reparto/mis-entregas')).not.toThrow(ForbiddenException);
  });
});
