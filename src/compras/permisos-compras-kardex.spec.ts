/**
 * Kardex pedía sesión + módulo y Compras solo sesión: cualquier usuario de la
 * empresa (un vendedor sin esos permisos) podía ajustar o trasladar stock y
 * crear, anular o pagar compras llamando a la API.
 *
 * Se revisa la metadata real de cada ruta y se ejecutan los guards de verdad.
 */
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RequestMethod } from '@nestjs/common';
import { KardexController } from '../kardex/kardex.controller';
import { ComprasController } from './compras.controller';
import { OrdenCompraController } from './orden-compra.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { ModuleAccessGuard } from '../common/guards/module-access.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { PERMISSION_KEY } from '../common/decorators/permission.decorator';
import { MODULE_KEY } from '../common/decorators/module.decorator';

type Clase = new (...a: any[]) => unknown;

const rutas = (clase: Clase) =>
  Object.getOwnPropertyNames(clase.prototype)
    .filter((m) => m !== 'constructor' && Reflect.hasMetadata('path', clase.prototype[m]))
    .map((m) => {
      const h = clase.prototype[m];
      return {
        metodo: m,
        verbo: RequestMethod[Reflect.getMetadata('method', h)] as string,
        ruta: String(Reflect.getMetadata('path', h)),
        permiso: Reflect.getMetadata(PERMISSION_KEY, h) as string[] | undefined,
        modulo: (Reflect.getMetadata(MODULE_KEY, h) ?? Reflect.getMetadata(MODULE_KEY, clase)) as string[] | undefined,
      };
    });

const contexto = (clase: Clase, metodo: string, user: unknown) =>
  ({
    getHandler: () => (clase.prototype as any)[metodo],
    getClass: () => clase,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as any;

/** Pasa por los guards de permiso y de plan, como en una petición real. */
async function puede(clase: Clase, metodo: string, user: any, modulosDelPlan: string[]) {
  const reflector = new Reflector();
  const usuario = {
    ...user,
    empresa: { plan: { modulosAsignados: modulosDelPlan.map((codigo) => ({ modulo: { codigo } })) } },
  };
  try {
    const ctx = contexto(clase, metodo, usuario);
    return (
      (await new ModuleAccessGuard(reflector, {} as any).canActivate(ctx)) &&
      new PermissionsGuard(reflector).canActivate(ctx)
    );
  } catch (e) {
    if (e instanceof ForbiddenException) return false;
    throw e;
  }
}

const PLAN = ['kardex', 'compras', 'ventas'];
const admin = { id: 1, rol: 'ADMIN_EMPRESA', permisos: [] };
const vendedor = { id: 2, rol: 'USUARIO_EMPRESA', permisos: ['ventas', 'comprobantes', 'caja'] };
const almacenero = { id: 3, rol: 'USUARIO_EMPRESA', permisos: ['kardex'] };
const comprador = { id: 4, rol: 'USUARIO_EMPRESA', permisos: ['compras'] };

describe.each([
  ['Kardex', KardexController],
  ['Compras', ComprasController],
  ['Órdenes de compra', OrdenCompraController],
])('%s: guards de la clase', (_n, clase) => {
  it('lleva sesión, roles, plan y permiso', () => {
    expect(Reflect.getMetadata('__guards__', clase)).toEqual([
      JwtAuthGuard,
      RolesGuard,
      ModuleAccessGuard,
      PermissionsGuard,
    ]);
  });
});

describe('Kardex', () => {
  const todas = rutas(KardexController);

  it('toda escritura exige el permiso `kardex` (el código del menú)', () => {
    const escrituras = todas.filter((r) => r.verbo !== 'GET');
    expect(escrituras.map((r) => r.ruta)).toEqual(
      expect.arrayContaining(['ajuste', 'ajuste-masivo', 'traslado']),
    );
    for (const r of escrituras) expect([r.ruta, r.permiso]).toEqual([r.ruta, ['kardex']]);
  });

  it('las lecturas siguen sin permiso fino: Finanzas y el dashboard las consultan', () => {
    for (const r of todas.filter((x) => x.verbo === 'GET')) expect([r.ruta, r.permiso]).toEqual([r.ruta, undefined]);
  });

  it('un vendedor ya no ajusta ni traslada; el admin y el almacenero sí', async () => {
    for (const m of ['realizarAjusteInventario', 'realizarAjusteMasivo', 'realizarTraslado']) {
      expect(await puede(KardexController, m, vendedor, PLAN)).toBe(false);
      expect(await puede(KardexController, m, almacenero, PLAN)).toBe(true);
      expect(await puede(KardexController, m, admin, PLAN)).toBe(true);
    }
  });

  it('el vendedor sigue pudiendo LEER (inventario valorizado, dashboard, movimientos)', async () => {
    for (const r of todas.filter((x) => x.verbo === 'GET')) {
      expect([r.ruta, await puede(KardexController, r.metodo, vendedor, PLAN)]).toEqual([r.ruta, true]);
    }
  });
});

describe('Compras', () => {
  const todas = rutas(ComprasController);
  const de = (verbo: string, ruta: string) => todas.find((r) => r.verbo === verbo && r.ruta === ruta)!;

  it('toda escritura exige módulo y permiso, salvo solo-credito-igv (lo usa Finanzas, solo admin)', () => {
    for (const r of todas.filter((x) => x.verbo !== 'GET' && x.ruta !== ':id/solo-credito-igv')) {
      expect([r.ruta, r.modulo]).toEqual([r.ruta, ['compras']]);
      expect([r.ruta, r.permiso?.includes('compras')]).toEqual([r.ruta, true]);
    }
  });

  it('anular, editar, pagar e importar: solo con el permiso `compras`', () => {
    for (const [verbo, ruta] of [
      ['DELETE', ':id'],
      ['PUT', ':id'],
      ['POST', ':id/pagos'],
      ['POST', ':id/registrar-pago'],
      ['DELETE', ':id/pagos/:pagoId'],
      ['POST', 'importar'],
    ]) {
      expect([ruta, de(verbo, ruta).permiso]).toEqual([ruta, ['compras']]);
    }
  });

  it('las lecturas no cambian: el punto de venta consulta historial-producto sin Compras', async () => {
    for (const r of todas.filter((x) => x.verbo === 'GET')) {
      expect([r.ruta, r.permiso, r.modulo]).toEqual([r.ruta, undefined, undefined]);
      expect(await puede(ComprasController, r.metodo, vendedor, ['ventas'])).toBe(true);
    }
  });

  it('un vendedor ya no crea, anula ni paga compras', async () => {
    for (const m of ['crear', 'actualizar', 'anular', 'registrarPago', 'registrarPagoAlias', 'anularPago']) {
      expect([m, await puede(ComprasController, m, vendedor, PLAN)]).toEqual([m, false]);
    }
  });

  it('ADMIN_EMPRESA y el usuario con permiso `compras` siguen pudiendo todo', async () => {
    for (const r of todas) {
      expect([r.ruta, await puede(ComprasController, r.metodo, admin, PLAN)]).toEqual([r.ruta, true]);
      expect([r.ruta, await puede(ComprasController, r.metodo, comprador, PLAN)]).toEqual([r.ruta, true]);
    }
  });

  it('el almacenero (solo `kardex`) registra la compra pero no la anula ni la paga', async () => {
    expect(await puede(ComprasController, 'crear', almacenero, PLAN)).toBe(true);
    expect(await puede(ComprasController, 'anular', almacenero, PLAN)).toBe(false);
    expect(await puede(ComprasController, 'registrarPago', almacenero, PLAN)).toBe(false);
  });

  it('sin el módulo en el plan no se escribe, ni siendo admin', async () => {
    expect(await puede(ComprasController, 'crear', admin, ['kardex', 'ventas'])).toBe(false);
    expect(await puede(ComprasController, 'anular', admin, ['kardex', 'ventas'])).toBe(false);
  });

  it('ADMIN_SISTEMA pasa siempre', async () => {
    expect(await puede(ComprasController, 'anular', { rol: 'ADMIN_SISTEMA' }, [])).toBe(true);
  });
});

describe('Órdenes de compra', () => {
  const todas = rutas(OrdenCompraController);

  it('las escrituras exigen módulo y permiso `compras`; las lecturas no cambian', async () => {
    for (const r of todas) {
      if (r.verbo === 'GET') {
        expect([r.ruta, r.permiso]).toEqual([r.ruta, undefined]);
        continue;
      }
      expect([r.ruta, r.permiso, r.modulo]).toEqual([r.ruta, ['compras'], ['compras']]);
      expect(await puede(OrdenCompraController, r.metodo, vendedor, PLAN)).toBe(false);
      expect(await puede(OrdenCompraController, r.metodo, comprador, PLAN)).toBe(true);
      expect(await puede(OrdenCompraController, r.metodo, admin, PLAN)).toBe(true);
    }
  });
});
