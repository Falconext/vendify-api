import { Reflector } from '@nestjs/core';
import { lastValueFrom, of, throwError } from 'rxjs';
import { AuditoriaInterceptor } from './auditoria.interceptor';
import { AUD } from './reglas';
import type { OpcionesAuditar } from './auditar.decorator';
import { OCULTO } from './auditoria.util';

/** Un Prisma de mentira: la tabla devuelve una foto antes y otra después. */
function montar(opciones: OpcionesAuditar | undefined, fotos: any[], req: any) {
  const findUnique = jest.fn();
  for (const f of fotos) findUnique.mockResolvedValueOnce(f);
  const prisma: any = new Proxy({}, { get: () => ({ findUnique }) });
  const registrar = jest.fn().mockResolvedValue(undefined);
  const reflector = { get: () => opciones } as unknown as Reflector;
  const interceptor = new AuditoriaInterceptor(reflector, prisma, {
    registrar,
  } as any);
  const contexto: any = {
    getHandler: () => () => undefined,
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => req }),
  };
  const correr = (respuesta: any = { ok: true }) =>
    lastValueFrom(
      interceptor.intercept(contexto, { handle: () => of(respuesta) }),
    );
  return { interceptor, contexto, registrar, findUnique, correr };
}

const USUARIO = { id: 7, empresaId: 3, sedeId: 9, rol: 'USUARIO_EMPRESA' };

describe('AuditoriaInterceptor', () => {
  it('una ruta sin @Auditar pasa de largo sin tocar la base', async () => {
    const m = montar(undefined, [], { user: USUARIO, params: { id: '1' } });
    await expect(m.correr('x')).resolves.toBe('x');
    expect(m.findUnique).not.toHaveBeenCalled();
    expect(m.registrar).not.toHaveBeenCalled();
  });

  it('cambio de precio: anota quién, de cuánto a cuánto, y guarda solo lo que cambió', async () => {
    const antes = {
      descripcion: 'Polo',
      codigo: 'P1',
      precioUnitario: 50,
      costoFijo: 20,
      precioOferta: null,
      stock: 4,
      estado: 'ACTIVO',
    };
    const m = montar(
      AUD.productoEditar,
      [antes, null, { ...antes, precioUnitario: 35 }, null],
      {
        user: USUARIO,
        params: { id: '11' },
        headers: { 'x-forwarded-for': '190.1.2.3, 10.0.0.1' },
      },
    );
    await m.correr();
    expect(m.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        empresaId: 3,
        sedeId: 9,
        usuarioId: 7,
        modulo: 'PRODUCTOS',
        accion: 'EDITAR',
        entidad: 'producto',
        entidadId: '11',
        descripcion: 'Cambió el precio de "Polo" de S/ 50.00 a S/ 35.00',
        antes: { precioUnitario: 50 },
        despues: { precioUnitario: 35 },
        ip: '190.1.2.3',
      }),
    );
  });

  it('precio propio de la sede: se lee de ProductoStock y se anota aparte del general', async () => {
    const prod = { descripcion: 'Polo', precioUnitario: 50 };
    const m = montar(
      AUD.productoEditar,
      [
        prod,
        { precioUnitarioOverride: null },
        prod,
        { precioUnitarioOverride: 42 },
      ],
      {
        user: USUARIO,
        params: { id: '11' },
      },
    );
    await m.correr();
    // Al producto solo se le piden columnas suyas: `precioSede` no existe ahí.
    expect(Object.keys(m.findUnique.mock.calls[0][0].select)).not.toContain(
      'precioSede',
    );
    expect(m.registrar.mock.calls[0][0]).toMatchObject({
      descripcion:
        'Cambió el precio de "Polo" en su sede: precio general → S/ 42.00',
      antes: { precioSede: null },
      despues: { precioSede: 42 },
    });
  });

  it('una edición que no tocó nada de lo auditado no se anota', async () => {
    const igual = { descripcion: 'Polo', precioUnitario: 50 };
    const m = montar(AUD.productoEditar, [igual, null, igual, null], {
      user: USUARIO,
      params: { id: '11' },
    });
    await m.correr();
    expect(m.registrar).not.toHaveBeenCalled();
  });

  it('si la acción falla no se anota nada y el error sigue su camino', async () => {
    const m = montar(AUD.productoEliminar, [{ descripcion: 'Polo' }], {
      user: USUARIO,
      params: { id: '11' },
    });
    const fallo = m.interceptor.intercept(m.contexto, {
      handle: () => throwError(() => new Error('no se puede')),
    });
    await expect(lastValueFrom(fallo)).rejects.toThrow('no se puede');
    expect(m.registrar).not.toHaveBeenCalled();
  });

  it('si la auditoría revienta, la respuesta sale igual', async () => {
    const m = montar(AUD.cajaAbrir, [], {
      user: USUARIO,
      body: { montoInicial: 100 },
    });
    m.registrar.mockRejectedValueOnce(new Error('base caída'));
    await expect(m.correr({ data: { id: 1 } })).resolves.toEqual({
      data: { id: 1 },
    });
  });

  it('anulación: toma el id de :comprobanteId y deja el motivo', async () => {
    const comp = {
      tipoDoc: '03',
      serie: 'B001',
      correlativo: 120,
      mtoImpVenta: 80,
      tipoMoneda: 'PEN',
      estadoEnvioSunat: 'EMITIDO',
      estadoPago: 'COMPLETADO',
    };
    const m = montar(
      AUD.comprobanteAnular,
      [comp, { ...comp, estadoEnvioSunat: 'ANULADO' }],
      {
        user: USUARIO,
        params: { comprobanteId: 55 },
        body: { motivo: 'cliente se arrepintió' },
      },
    );
    await m.correr();
    const e = m.registrar.mock.calls[0][0];
    expect(e.descripcion).toBe(
      'Anuló la boleta B001-120 por S/ 80.00. Motivo: cliente se arrepintió',
    );
    expect(e.entidadId).toBe(55);
    expect(e.antes).toEqual({ estadoEnvioSunat: 'EMITIDO' });
    expect(e.despues).toEqual({ estadoEnvioSunat: 'ANULADO' });
  });

  it('borrado de verdad: queda la foto de lo que se perdió, y el proveedor va a su módulo', async () => {
    const prov = {
      nombre: 'Textiles SAC',
      nroDoc: '20100100100',
      persona: 'PROVEEDOR',
      estado: 'ACTIVO',
    };
    const m = montar(AUD.clienteEliminar, [prov, null], {
      user: USUARIO,
      params: { id: '8' },
    });
    await m.correr();
    const e = m.registrar.mock.calls[0][0];
    expect(e.modulo).toBe('PROVEEDORES');
    expect(e.descripcion).toBe(
      'Eliminó el proveedor "Textiles SAC" (20100100100)',
    );
    expect(e.antes).toEqual(prov);
    expect(e.despues).toBeNull();
  });

  it('creación: el id sale de la respuesta', async () => {
    const nuevo = {
      nombre: 'Ana',
      email: 'ana@x.pe',
      rol: 'USUARIO_EMPRESA',
      estado: 'ACTIVO',
    };
    const m = montar(AUD.usuarioCrear, [nuevo], {
      user: USUARIO,
      params: {},
      body: nuevo,
    });
    await m.correr({
      code: 1,
      message: 'Usuario creado exitosamente',
      data: { id: 91 },
    });
    expect(m.findUnique).toHaveBeenCalledTimes(1);
    expect(m.findUnique.mock.calls[0][0].where).toEqual({ id: 91 });
    expect(m.registrar.mock.calls[0][0]).toMatchObject({
      entidadId: 91,
      descripcion: 'Creó el usuario "Ana" (ana@x.pe)',
    });
  });

  it('configuración: mira la empresa del token y nombra lo que cambió', async () => {
    const antes = {
      yapeNumero: '900111222',
      couriersTienda: ['OLVA', 'SHALOM'],
      tiendaExigePago: false,
    };
    const despues = {
      yapeNumero: '999888777',
      couriersTienda: ['OLVA'],
      tiendaExigePago: true,
    };
    const m = montar(AUD.tiendaEditar, [antes, despues], {
      user: USUARIO,
      params: {},
    });
    await m.correr();
    expect(m.findUnique.mock.calls[0][0].where).toEqual({ id: 3 });
    const e = m.registrar.mock.calls[0][0];
    expect(e.descripcion).toBe(
      'Cambió la configuración de la tienda virtual: número de Yape, exigir pago antes del pedido, agencias de envío',
    );
    expect(e.antes.couriersTienda).toEqual(['OLVA', 'SHALOM']);
  });

  it('un cambio de contraseña se anota sin guardar el hash', async () => {
    const antes = { nombre: 'Ana', password: '$2b$10$viejo' };
    const m = montar(
      AUD.usuarioEditar,
      [antes, { nombre: 'Ana', password: '$2b$10$nuevo' }],
      {
        user: USUARIO,
        params: { id: '91' },
      },
    );
    await m.correr();
    const e = m.registrar.mock.calls[0][0];
    expect(e.descripcion).toBe('Cambió la contraseña del usuario "Ana"');
    expect(e.antes).toEqual({ password: OCULTO });
    expect(JSON.stringify(e)).not.toContain('$2b$');
  });

  it('administrador de sistema (sin empresa en el token): se anota en la empresa del registro', async () => {
    const antes = { descripcion: 'Polo', estado: 'ACTIVO', empresaId: 44 };
    const m = montar(
      AUD.productoEstado,
      [antes, { ...antes, estado: 'INACTIVO' }],
      {
        user: { id: 1, empresaId: null, rol: 'ADMIN_SISTEMA' },
        params: { id: '11' },
      },
    );
    await m.correr();
    expect(m.findUnique.mock.calls[0][0].select).toEqual({
      descripcion: true,
      estado: true,
      empresaId: true,
    });
    expect(m.registrar.mock.calls[0][0].empresaId).toBe(44);
    expect(m.registrar.mock.calls[0][0].antes).toEqual({ estado: 'ACTIVO' });
  });

  it('ajuste de stock: el antes y el después salen del movimiento de kardex', async () => {
    const prod = { descripcion: 'Polo' };
    const m = montar(AUD.stockAjustar, [prod, prod], {
      user: USUARIO,
      body: {
        productoId: 11,
        tipoAjuste: 'NEGATIVO',
        cantidad: 3,
        motivo: 'Merma',
      },
    });
    await m.correr({
      code: 1,
      data: { id: 5, stockAnterior: '10', stockActual: '7' },
    });
    expect(m.registrar.mock.calls[0][0]).toMatchObject({
      descripcion: 'Ajustó el stock de "Polo": quitó 3. Motivo: Merma',
      antes: { stock: 10 },
      despues: { stock: 7 },
    });
  });

  it('cierre de caja: dice si faltó o sobró', async () => {
    const m = montar(AUD.cajaCerrar, [], { user: USUARIO, body: {} });
    // Tal como sale: lo del servicio, envuelto por ResponseInterceptor.
    await m.correr({
      code: 1,
      message: 'OK',
      data: { success: true, data: { diferencia: -12.5 } },
    });
    expect(m.registrar.mock.calls[0][0].descripcion).toBe(
      'Cerró caja con un faltante de S/ 12.50',
    );
  });
});
