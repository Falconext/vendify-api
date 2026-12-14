import { TiendaPublicController } from '../tienda-public.controller';

/** El pedido con sesión del comprador queda en su cuenta; sin ella es invitado y nunca se rechaza por eso. */
describe('POST /public/store/:slug/orders con cuenta del comprador', () => {
  function montar(autenticado: { id: number; empresaId: number } | null) {
    const tienda = {
      obtenerEmpresaIdPorSlug: jest.fn(async () => 1),
      crearPedido: jest.fn(async () => ({ id: 50, empresaId: 1, clienteTelefono: '987654321', clienteEmail: null, clienteTiendaId: autenticado?.id ?? null })),
    };
    const cuentas = { autenticar: jest.fn(async () => autenticado) };
    const carritos = { alCrearPedido: jest.fn(async () => ({ recuperados: 0, comprados: 0 })) };
    const ctrl = new TiendaPublicController(tienda as never, {} as never, cuentas as never, carritos as never);
    return { ctrl, tienda, cuentas, carritos };
  }
  const dto = { clienteNombre: 'Ana', clienteTelefono: '987654321', items: [], carritoToken: 'tok' } as never;

  it('sesión válida de esta tienda: el pedido lleva clienteTiendaId', async () => {
    const { ctrl, tienda, cuentas, carritos } = montar({ id: 7, empresaId: 1 });
    await ctrl.crearPedido('mi-tienda', dto, 'ct1.a.b');
    expect(cuentas.autenticar).toHaveBeenCalledWith(1, 'ct1.a.b');
    expect(tienda.crearPedido).toHaveBeenCalledWith('mi-tienda', dto, { clienteTiendaId: 7 });
    expect(carritos.alCrearPedido).toHaveBeenCalledWith(1, expect.objectContaining({ id: 50 }), 'tok');
  });

  it('sin sesión o con una que no sirve: invitado', async () => {
    const sin = montar(null);
    await sin.ctrl.crearPedido('mi-tienda', dto, undefined);
    expect(sin.cuentas.autenticar).not.toHaveBeenCalled();
    expect(sin.tienda.crearPedido).toHaveBeenCalledWith('mi-tienda', dto, { clienteTiendaId: null });
    const mala = montar(null);
    await mala.ctrl.crearPedido('mi-tienda', dto, 'basura');
    expect(mala.tienda.crearPedido).toHaveBeenCalledWith('mi-tienda', dto, { clienteTiendaId: null });
  });

  it('si cancelar el recordatorio falla, el pedido igual se devuelve', async () => {
    const { ctrl, carritos } = montar(null);
    carritos.alCrearPedido.mockRejectedValueOnce(new Error('db'));
    await expect(ctrl.crearPedido('mi-tienda', dto, undefined)).resolves.toMatchObject({ id: 50 });
  });
});
