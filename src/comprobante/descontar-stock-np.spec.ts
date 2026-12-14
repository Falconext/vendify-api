import { aplicarPermisoDescontarStock, puedeDescontarStockNP } from './descontar-stock-np';

describe('Descontar stock en la nota de pedido (solo administrador)', () => {
  it('el administrador lo decide', () => {
    expect(aplicarPermisoDescontarStock({ rol: 'ADMIN_EMPRESA' }, { descontarStock: true }).descontarStock).toBe(true);
    expect(puedeDescontarStockNP('ADMIN_SISTEMA')).toBe(true);
  });
  it('a la vendedora se le ignora aunque llegue marcado', () => {
    expect(aplicarPermisoDescontarStock({ rol: 'USUARIO_EMPRESA' }, { descontarStock: true }).descontarStock).toBe(false);
    expect(aplicarPermisoDescontarStock({}, { descontarStock: true }).descontarStock).toBe(false);
  });
  it('sin la casilla no cambia nada', () => {
    expect(aplicarPermisoDescontarStock({ rol: 'USUARIO_EMPRESA' }, {} as any).descontarStock).toBeUndefined();
  });
});
