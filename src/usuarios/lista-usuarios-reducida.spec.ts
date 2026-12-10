import { UsersController } from './usuarios.controller';
import { cumplePermiso } from '../common/guards/permissions.guard';

/**
 * Quien no tiene el módulo "Usuarios" (administradora con módulos limitados,
 * vendedora) recibe la lista reducida que usan los filtros de vendedor.
 */
describe('GET /usuario: lista completa o reducida', () => {
  const service = {
    list: jest.fn(async () => ({ total: 1, items: [{ id: 1, permisos: '["*"]', dni: '123' }] })),
    directorio: jest.fn(async () => ({ total: 1, items: [{ id: 1, nombre: 'FANNY' }] })),
  };
  const ctrl = new UsersController(service as any);
  const res = { locals: {} } as any;
  const query = { page: 1, limit: 200 } as any;
  beforeEach(() => jest.clearAllMocks());

  const principal = { id: 253, rol: 'ADMIN_EMPRESA', empresaId: 121, principalId: 253, permisos: ['*'] };
  const julia = { id: 218, rol: 'ADMIN_EMPRESA', empresaId: 121, principalId: 253, permisos: ['dashboard', 'ventas'] };
  const conModulo = { ...julia, permisos: ['ventas', 'usuarios'] };
  const supervisor = { id: 300, rol: 'USUARIO_EMPRESA', empresaId: 121, permisos: ['ventas'], convertirEnSupervisor: true };
  const vendedora = { id: 222, rol: 'USUARIO_EMPRESA', empresaId: 121, permisos: ['ventas'] };
  const delegado = { id: 301, rol: 'USUARIO_EMPRESA', empresaId: 121, permisos: ['usuarios'] };

  it('admin principal: lista completa', async () => {
    await ctrl.listar(principal, query, res);
    expect(service.list).toHaveBeenCalled();
    expect(service.directorio).not.toHaveBeenCalled();
  });

  it('admin con módulos limitados sin "Usuarios" (Julia): lista reducida, sin error', async () => {
    const r: any = await ctrl.listar(julia, query, res);
    expect(service.directorio).toHaveBeenCalledWith(expect.objectContaining({ empresaId: 121, limit: 200 }));
    expect(service.list).not.toHaveBeenCalled();
    expect(r.items[0]).not.toHaveProperty('permisos');
  });

  it('admin limitado CON "Usuarios": lista completa', async () => {
    await ctrl.listar(conModulo, query, res);
    expect(service.list).toHaveBeenCalled();
  });

  it('supervisor: lista reducida', async () => {
    await ctrl.listar(supervisor, query, res);
    expect(service.directorio).toHaveBeenCalled();
  });

  it('usuario delegado con permiso "usuarios": lista completa, como antes', async () => {
    await ctrl.listar(delegado, query, res);
    expect(service.list).toHaveBeenCalled();
  });

  it('vendedora común: lista reducida, nunca la ficha completa', async () => {
    await ctrl.listar(vendedora, query, res);
    expect(service.list).not.toHaveBeenCalled();
    expect(service.directorio).toHaveBeenCalled();
  });

  it('cumplePermiso refleja al guard', () => {
    expect(cumplePermiso(principal, ['usuarios'])).toBe(true);
    expect(cumplePermiso(julia, ['usuarios'])).toBe(false);
    expect(cumplePermiso(julia, ['ventas'])).toBe(true);
    expect(cumplePermiso({ ...julia, principalId: null }, ['usuarios'])).toBe(true);
    expect(cumplePermiso(vendedora, ['usuarios'])).toBe(false);
    expect(cumplePermiso(null, ['usuarios'])).toBe(false);
  });
});
