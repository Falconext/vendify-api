/**
 * Funciones vendibles de la tienda detrás de interruptores del plan
 * (funciones-tienda.ts). Se despliegan APAGADAS en todos los planes: sin
 * fila en PlanFeature la función no está. Fija el catálogo, el guard del
 * panel (403), el diseño público, la retención (404, la baja siempre abierta,
 * el job salta la tienda) y que lo ya guardado en un pedido no se recalcula.
 */
import { ForbiddenException, NotFoundException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PLAN_FEATURE_CATALOG, getPlanFeatureKeys } from '../plan/plan-feature-catalog';
import {
  CLAVE_FUNCION_TIENDA,
  FuncionTiendaGuard,
  camposDisenoPermitidos,
  disenoSegunFunciones,
  funcionesDePlan,
  mensajeSinFuncion,
  type FuncionTienda,
} from './funciones-tienda';
import { planConFunciones } from './funciones-tienda.mock';
import { PromocionesTiendaController } from './promociones/promociones-tienda.controller';
import { CuponesTiendaController } from './cupones/cupones-tienda.controller';
import { CarritosAbandonadosController } from './retencion/carritos-abandonados.controller';
import { CarritosAbandonadosService } from './retencion/carritos-abandonados.service';
import { CuentaClienteService } from './retencion/cuenta-cliente.service';
import { SuscripcionService } from './retencion/suscripcion.service';
import { CuponesTiendaService } from './cupones/cupones-tienda.service';
import { envioFalso, prismaRetencion } from './retencion/retencion.mock';
import { emitirSesion, firmarEnlace } from './retencion/retencion.util';
import { lineasDeNotaVenta } from './pedido-nota-venta';
import { TiendaService } from './tienda.service';

const TODAS = Object.keys(CLAVE_FUNCION_TIENDA) as FuncionTienda[];

describe('Catálogo de características: funciones vendibles de la tienda', () => {
  it.each(Object.values(CLAVE_FUNCION_TIENDA))('%s está en el catálogo, grupo tienda, depende de la tienda', (clave) => {
    expect(getPlanFeatureKeys()).toContain(clave);
    const item = PLAN_FEATURE_CATALOG.find((f) => f.key === clave)!;
    // Los puntos viven en la cuenta del comprador: dependen de Retención (que depende de la tienda).
    expect(item).toMatchObject({ group: 'tienda', dependsOn: ['tienePuntosTienda', 'tieneComprasRecurrentesTienda'].includes(clave) ? 'tieneRetencionTienda' : 'tieneTienda' });
    expect(item.label.length).toBeGreaterThan(5);
    expect(item.description.length).toBeGreaterThan(40);
  });

  it('un plan sin filas (así quedan todos al desplegar) no tiene ninguna', () => {
    expect(funcionesDePlan({ tieneTienda: true })).toEqual({
      promociones: false,
      cuponesAvanzados: false,
      retencion: false,
      portadaConfigurable: false,
      giftCards: false,
      puntos: false,
      devoluciones: false,
      preventa: false,
      analitica: false,
      recurrentes: false,
    });
    expect(funcionesDePlan({ tieneTienda: true, features: [] })).toEqual(funcionesDePlan(null));
  });

  it('lee la relación cruda de Prisma y el mapa ya resuelto (auth)', () => {
    expect(funcionesDePlan(planConFunciones(['promociones']))).toMatchObject({ promociones: true, cuponesAvanzados: false });
    expect(funcionesDePlan({ features: { tieneRetencionTienda: true } })).toMatchObject({ retencion: true, promociones: false });
    // Una fila apagada manda (el admin la apagó).
    expect(funcionesDePlan({ features: [{ featureKey: 'tienePromocionesTienda', enabled: false }] }).promociones).toBe(false);
  });
});

describe('Panel: 403 claro sin la función', () => {
  const reflector = new Reflector();
  const funcionDe = (clase: any, metodo?: string): FuncionTienda | undefined =>
    reflector.getAllAndOverride('funcionTiendaRequerida', [metodo ? clase.prototype[metodo] : clase, clase]);

  it('promociones: TODO el controlador exige la función', () => {
    for (const m of ['listar', 'reporte', 'reporteCsv', 'obtener', 'crear', 'actualizar', 'cambiarEstado', 'eliminar']) {
      expect(funcionDe(PromocionesTiendaController, m)).toBe('promociones');
    }
  });

  it('cupones: lotes y reportes exigen cupones avanzados; el cupón simple no', () => {
    for (const m of ['reporte', 'reporteCsv', 'crearLote', 'codigos', 'codigosCsv', 'cambiarEstadoCodigo']) {
      expect(funcionDe(CuponesTiendaController, m)).toBe('cuponesAvanzados');
    }
    for (const m of ['listar', 'obtener', 'crear', 'actualizar', 'cambiarEstado', 'eliminar']) {
      expect(funcionDe(CuponesTiendaController, m)).toBeUndefined();
    }
  });

  it('carritos abandonados (lista, resumen y config) exigen retención', () => {
    for (const m of ['listar', 'resumen', 'config', 'guardarConfig']) {
      expect(funcionDe(CarritosAbandonadosController, m)).toBe('retencion');
    }
  });

  const contexto = (handler: () => void, empresaId: unknown): ExecutionContext =>
    ({
      getHandler: () => handler,
      getClass: () => CuponesTiendaController,
      switchToHttp: () => ({ getRequest: () => ({ user: { empresaId } }) }),
    }) as unknown as ExecutionContext;

  it('el guard relee el plan en cada petición: apagado 403, encendido pasa (sin caché)', async () => {
    let plan: Record<string, unknown> = { tieneTienda: true };
    const prisma = { empresa: { findUnique: jest.fn(async () => ({ plan })) } };
    const guard = new FuncionTiendaGuard(reflector, prisma as never);
    const lote = CuponesTiendaController.prototype.crearLote;
    await expect(guard.canActivate(contexto(lote, 7))).rejects.toThrow(
      new ForbiddenException(mensajeSinFuncion('cuponesAvanzados')),
    );
    await expect(guard.canActivate(contexto(lote, 7))).rejects.toThrow(/^Tu plan no incluye cupones avanzados/);
    plan = planConFunciones(['cuponesAvanzados']);
    await expect(guard.canActivate(contexto(lote, 7))).resolves.toBe(true);
    // El cupón simple ni siquiera consulta el plan.
    await expect(guard.canActivate(contexto(CuponesTiendaController.prototype.crear, 7))).resolves.toBe(true);
    expect(prisma.empresa.findUnique).toHaveBeenCalledTimes(3);
  });

  it('sin empresa en el token: 403', async () => {
    const guard = new FuncionTiendaGuard(reflector, { empresa: { findUnique: jest.fn() } } as never);
    await expect(guard.canActivate(contexto(CuponesTiendaController.prototype.reporte, undefined))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('editar las reglas de un lote ya creado exige la función (activarlo o borrarlo no)', async () => {
    const lote = { id: 40, empresaId: 1, codigo: 'LOTE', esLote: true, cuponPadreId: null, tipo: 'PORCENTAJE', valor: 10, activo: true };
    const prisma: any = {
      cuponTienda: {
        findFirst: jest.fn(async () => lote),
        update: jest.fn(async ({ data }: any) => ({ ...lote, ...data })),
      },
      empresa: { findUnique: jest.fn(async () => ({ plan: { tieneTienda: true } })) },
    };
    const svc = new CuponesTiendaService(prisma);
    await expect(svc.actualizar(1, 40, { codigo: 'LOTE', tipo: 'PORCENTAJE', valor: 20 } as any)).rejects.toThrow(
      mensajeSinFuncion('cuponesAvanzados'),
    );
    await expect(svc.cambiarEstado(1, 40, false)).resolves.toBeDefined();
  });
});

describe('Diseño de la tienda según el plan', () => {
  const diseno = {
    plantillaId: 'maison',
    esencialLooksHidden: true,
    secciones: [{ id: 'looks', visible: true, orden: 0 }],
    popupBienvenida: { activo: true, titulo: 'Hola' },
  };

  it('sin portada configurable ni retención: la tienda recibe el diseño sin secciones ni popup', () => {
    const limpio = disenoSegunFunciones(diseno, funcionesDePlan(null)) as Record<string, unknown>;
    expect(limpio).toEqual({ plantillaId: 'maison', esencialLooksHidden: true });
    // Las claves viejas de ocultar siguen: la portada se ve como antes.
    expect(diseno.secciones).toHaveLength(1); // no muta el original
  });

  it('con las funciones, sale completo', () => {
    expect(disenoSegunFunciones(diseno, funcionesDePlan(planConFunciones(TODAS)))).toEqual(diseno);
  });

  it('guardar SOLO el popup o las secciones sin la función: 403; mezclado, se descartan y lo demás se guarda', () => {
    const sin = funcionesDePlan(null);
    expect(() => camposDisenoPermitidos({ popupBienvenida: { activo: true } }, sin)).toThrow(mensajeSinFuncion('retencion'));
    expect(() => camposDisenoPermitidos({ secciones: [] }, sin)).toThrow(mensajeSinFuncion('portadaConfigurable'));
    expect(camposDisenoPermitidos({ colorPrimario: '#000', secciones: [], popupBienvenida: {} }, sin)).toEqual({ colorPrimario: '#000' });
    expect(camposDisenoPermitidos({ secciones: [] }, funcionesDePlan(planConFunciones(['portadaConfigurable'])))).toEqual({ secciones: [] });
  });

  it('PATCH /tienda/diseno: sin la función no toca las secciones ya guardadas', async () => {
    const guardado = { colorPrimario: '#111', secciones: [{ id: 'a', visible: false, orden: 0 }] };
    const prisma: any = {
      empresa: {
        findUnique: jest.fn(async (a: any) =>
          a.select?.disenoOverride ? { disenoOverride: JSON.stringify(guardado) } : { plan: { tieneTienda: true } },
        ),
        update: jest.fn(async () => ({})),
      },
    };
    const svc = Object.create(TiendaService.prototype) as TiendaService;
    Object.assign(svc, { prisma });
    await svc.actualizarDiseno(1, { colorPrimario: '#222', secciones: [] });
    const escrito = JSON.parse(prisma.empresa.update.mock.calls[0][0].data.disenoOverride);
    expect(escrito).toEqual({ colorPrimario: '#222', secciones: guardado.secciones });
    await expect(svc.actualizarDiseno(1, { popupBienvenida: { activo: true } })).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('Retención en la tienda pública según el plan', () => {
  const DIA = new Date('2026-11-20T15:00:00Z');
  const IP = '200.1.2.3';
  const ITEMS = [{ productoId: 10, cantidad: 1, descripcion: 'Polo', precioUnitario: 1 }];

  function montar() {
    const prisma = prismaRetencion({
      empresas: [
        { id: 1, slugTienda: 'con', nombreComercial: 'Con función' },
        { id: 2, slugTienda: 'sin', nombreComercial: 'Sin función', retencion: false },
      ],
      productos: [
        { id: 10, empresaId: 1, precioUnitario: 50, estado: 'ACTIVO', publicarEnTienda: true },
        { id: 10, empresaId: 2, precioUnitario: 50, estado: 'ACTIVO', publicarEnTienda: true },
      ],
      config: [
        { id: 1, empresaId: 1, carritoActivo: true, carritoHoras: 2, carritoSegundo: false, carritoCuponId: null },
        { id: 2, empresaId: 2, carritoActivo: true, carritoHoras: 2, carritoSegundo: false, carritoCuponId: null },
      ],
    });
    const envio = envioFalso({ whatsapp: true, email: true });
    const cuentas = new CuentaClienteService(prisma, envio as never);
    const carritos = new CarritosAbandonadosService(prisma, envio as never, cuentas);
    const suscripcion = new SuscripcionService(prisma, new CuponesTiendaService(prisma));
    const apagar = (empresaId: number) => {
      const e = prisma.empresa.filas.find((f: any) => f.id === empresaId);
      e.plan = planConFunciones([], { tieneTienda: true });
    };
    return { prisma, envio, cuentas, carritos, suscripcion, apagar };
  }
  const consentimiento = { consentimiento: true, canal: 'WHATSAPP' as const, celular: '987654321', nombre: 'Ana', items: ITEMS };

  it('sin la función: cuenta, OTP, carrito guardado, recuperar y suscribir responden 404', async () => {
    const m = montar();
    const casos: Array<Promise<unknown>> = [
      m.cuentas.opcionesPublicas('sin'),
      m.cuentas.solicitarCodigo('sin', '987654321', IP, DIA),
      m.cuentas.verificarCodigo('sin', '987654321', '123456', IP, DIA),
      m.cuentas.perfil('sin', 'x'),
      m.cuentas.misPedidos('sin', 'x'),
      m.carritos.guardar('sin', consentimiento, IP, undefined, DIA),
      m.carritos.quitar('sin', 'x'),
      m.carritos.recuperar('sin', 'x', DIA),
      m.suscripcion.suscribir('sin', { consentimiento: true, email: 'a@b.pe' } as never, IP, DIA),
    ];
    for (const p of casos) await expect(p).rejects.toBeInstanceOf(NotFoundException);
    expect(m.envio.enviados).toHaveLength(0);
    // La tienda con la función sí responde.
    await expect(m.cuentas.opcionesPublicas('con')).resolves.toMatchObject({ cuenta: true });
  });

  it('una sesión de comprador no cuenta si la tienda ya no tiene la función (el pedido sale como invitado)', async () => {
    const m = montar();
    m.prisma.clienteTienda.filas.push({ id: 9, empresaId: 1, sesionVersion: 0 });
    const token = emitirSesion(1, 9, 0, DIA);
    await expect(m.cuentas.autenticar(1, token, DIA)).resolves.toEqual({ id: 9, empresaId: 1 });
    m.apagar(1);
    await expect(m.cuentas.autenticar(1, token, DIA)).resolves.toBeNull();
  });

  it('el job salta las tiendas sin la función aunque tengan recordatorios encendidos', async () => {
    const m = montar();
    await m.carritos.guardar('con', consentimiento, IP, undefined, DIA);
    // Carrito de la tienda 2 guardado cuando aún tenía la función.
    m.prisma.carritoAbandonadoTienda.filas.push({
      ...m.prisma.carritoAbandonadoTienda.filas[0],
      id: 99,
      empresaId: 2,
      tokenHash: 'otro',
    });
    const r = await m.carritos.ejecutar(new Date(DIA.getTime() + 3 * 3600_000));
    expect(r).toMatchObject({ enviados: 1, sinFuncion: 1 });
    expect(m.envio.enviados.map((e: any) => e.empresaId)).toEqual([1]);
    expect(m.prisma.carritoAbandonadoTienda.filas.find((f: any) => f.id === 99)).toMatchObject({ recordatorios: 0 });
  });

  it('la baja de avisos funciona SIEMPRE, aunque hayan apagado la función (cumplimiento)', async () => {
    const m = montar();
    await m.carritos.guardar('con', consentimiento, IP, undefined, DIA);
    const fila = m.prisma.carritoAbandonadoTienda.filas[0];
    const c = firmarEnlace('baja', fila.id, 1, fila.creadoEn);
    m.apagar(1);
    await expect(m.carritos.recuperar('con', firmarEnlace('recuperar', fila.id, 1, fila.creadoEn), DIA)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(m.carritos.infoBaja('con', c, DIA)).resolves.toMatchObject({ yaDeBaja: false });
    await m.carritos.darseDeBaja('con', c, DIA);
    expect(fila.estado).toBe('BAJA');
  });
});

describe('Pedidos ya creados: nada se recalcula al apagar la función', () => {
  it('"Generar nota" de un pedido con 2x1 y cupón cuadra con lo guardado en el pedido, sin mirar el plan', () => {
    // 2 polos a S/ 40 con 2x1 (S/ 40 en la línea) + cupón de S/ 4: total 36.
    const pedido = {
      total: 36,
      costoEnvio: 0,
      items: [{ productoId: 1, cantidad: 2, precioUnit: 40, subtotal: 80, descuentoPromocion: 40 }],
    };
    const lineas = lineasDeNotaVenta(pedido as never);
    const total = lineas.reduce((a, l: any) => a + l.cantidad * l.nuevoValorUnitario, 0);
    expect(Math.round(total * 100) / 100).toBe(36);
  });
});
