/**
 * El catálogo de plantillas es GLOBAL (lo ven todas las empresas).
 * `POST /plantillas/importar-de-empresa` solo pedía sesión: cualquier usuario
 * podía volcar productos al catálogo de todos. `GET /plantillas` no pedía nada.
 */
import { ProductoPlantillaController } from './producto-plantilla.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { ROLES_KEY } from '../common/decorators/roles.decorator';

const metodo = (nombre: string) => (ProductoPlantillaController.prototype as any)[nombre];
const guards = (nombre: string) => Reflect.getMetadata('__guards__', metodo(nombre)) ?? [];
const roles = (nombre: string) => Reflect.getMetadata(ROLES_KEY, metodo(nombre));

describe('Plantillas de producto: quién puede', () => {
  it('importar-de-empresa: solo ADMIN_SISTEMA', () => {
    expect(guards('importarDeEmpresa')).toEqual([JwtAuthGuard, RolesGuard]);
    expect(roles('importarDeEmpresa')).toEqual(['ADMIN_SISTEMA']);
  });

  it('listar el catálogo pide sesión, pero no un rol: lo usa cualquier usuario al crear productos', () => {
    expect(guards('findAll')).toEqual([JwtAuthGuard]);
    expect(roles('findAll')).toBeUndefined();
  });

  it('importar al propio inventario sigue abierto a los usuarios de la empresa', () => {
    for (const m of ['importar', 'importarData', 'importarTodo', 'getByRubro']) {
      expect(guards(m)).toEqual([JwtAuthGuard]);
      expect(roles(m)).toBeUndefined();
    }
  });
});
