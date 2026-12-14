import { exigirPuedeEditarStock, exigirTipoDocPermitido, sinCambiosDeStock } from './restricciones-vendedor';

const vendedora = { rol: 'USUARIO_EMPRESA', soloNotasPedido: true, inventarioSoloLectura: true };

describe('restricciones de la vendedora', () => {
  it('solo notas de pedido: NP sí, lo demás no', () => {
    expect(() => exigirTipoDocPermitido(vendedora, 'NP')).not.toThrow();
    for (const t of ['01', '03', 'NV', 'OT', 'TICKET']) expect(() => exigirTipoDocPermitido(vendedora, t)).toThrow('notas de pedido');
  });
  it('inventario solo lectura bloquea mover stock', () => {
    expect(() => exigirPuedeEditarStock(vendedora)).toThrow('no cambiar el stock');
  });
  it('sin las marcas, o siendo administrador, no limita', () => {
    expect(() => exigirTipoDocPermitido({ rol: 'USUARIO_EMPRESA' }, '03')).not.toThrow();
    expect(() => exigirPuedeEditarStock({ rol: 'USUARIO_EMPRESA' })).not.toThrow();
    expect(() => exigirTipoDocPermitido({ ...vendedora, rol: 'ADMIN_EMPRESA' }, '01')).not.toThrow();
    expect(() => exigirPuedeEditarStock({ ...vendedora, rol: 'ADMIN_EMPRESA' })).not.toThrow();
  });
  it('la ficha del producto se guarda sin el stock', () => {
    const dto: any = { descripcion: 'Taladro', stock: 9, variantesConfig: [{ valoresAtributos: { Talla: 'M' }, stock: 3, precioUnitario: 10 }] };
    sinCambiosDeStock(vendedora, dto);
    expect(dto.stock).toBeUndefined();
    expect(dto.variantesConfig[0]).toEqual({ valoresAtributos: { Talla: 'M' }, precioUnitario: 10 });
    const admin: any = { stock: 9 };
    expect(sinCambiosDeStock({ ...vendedora, rol: 'ADMIN_EMPRESA' }, admin).stock).toBe(9);
  });
});
