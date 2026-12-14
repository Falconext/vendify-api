import { ForbiddenException } from '@nestjs/common';
import {
  asegurarPuedeCambiarEstado,
  asegurarPuedeCambiarEstadoSiempre,
  tieneEstadoDespachoBloqueado,
} from './estado-despacho-bloqueado';

const vendedora = { rol: 'USUARIO_EMPRESA', bloquearEstadoDespacho: true };
const vendedoraSinMarca = { rol: 'USUARIO_EMPRESA', bloquearEstadoDespacho: false };
const admin = { rol: 'ADMIN_EMPRESA', bloquearEstadoDespacho: true };

describe('estado del despacho bloqueado (PUNTO FERRETERO 04-12)', () => {
  it('solo aplica a USUARIO_EMPRESA con la marca', () => {
    expect(tieneEstadoDespachoBloqueado(vendedora)).toBe(true);
    expect(tieneEstadoDespachoBloqueado(vendedoraSinMarca)).toBe(false);
    expect(tieneEstadoDespachoBloqueado(admin)).toBe(false);
    expect(tieneEstadoDespachoBloqueado(null)).toBe(false);
  });

  it.each(['EN_CAMINO', 'ENTREGADO', 'DEVUELTO', 'CONFIRMADO', 'en_camino'])('la vendedora no pasa de PREPARANDO a %s', (nuevo) => {
    expect(() => asegurarPuedeCambiarEstado(vendedora, 'PREPARANDO', nuevo)).toThrow(ForbiddenException);
  });

  it('ni regresa un ENTREGADO a PREPARANDO', () => {
    expect(() => asegurarPuedeCambiarEstado(vendedora, 'ENTREGADO', 'PREPARANDO')).toThrow(ForbiddenException);
  });

  it('reenviar el mismo estado o no mandarlo no es un cambio', () => {
    expect(() => asegurarPuedeCambiarEstado(vendedora, 'EN_CAMINO', 'EN_CAMINO')).not.toThrow();
    expect(() => asegurarPuedeCambiarEstado(vendedora, 'EN_CAMINO', undefined)).not.toThrow();
    expect(() => asegurarPuedeCambiarEstado(vendedora, 'EN_CAMINO', '')).not.toThrow();
  });

  it('crear el envío de su venta: nace en PREPARANDO, no en ENTREGADO', () => {
    expect(() => asegurarPuedeCambiarEstado(vendedora, null, 'PREPARANDO')).not.toThrow();
    expect(() => asegurarPuedeCambiarEstado(vendedora, null, undefined)).not.toThrow();
    expect(() => asegurarPuedeCambiarEstado(vendedora, null, 'ENTREGADO')).toThrow(ForbiddenException);
  });

  it('el administrador y la vendedora sin marca cambian como siempre', () => {
    expect(() => asegurarPuedeCambiarEstado(admin, 'PREPARANDO', 'ENTREGADO')).not.toThrow();
    expect(() => asegurarPuedeCambiarEstado(vendedoraSinMarca, 'PREPARANDO', 'ENTREGADO')).not.toThrow();
    expect(() => asegurarPuedeCambiarEstadoSiempre(admin)).not.toThrow();
  });

  it('marcar devuelto o el estado de un pedido de tienda: bloqueado con la marca', () => {
    expect(() => asegurarPuedeCambiarEstadoSiempre(vendedora)).toThrow(ForbiddenException);
    expect(() => asegurarPuedeCambiarEstadoSiempre(vendedoraSinMarca)).not.toThrow();
  });
});
