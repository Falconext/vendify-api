import { CAMPOS_CONFIG_ENVIO, soloCamposDeEnvio } from './envio-tienda.util';
import { TiendaService } from './tienda.service';
import { ProveedoresController } from '../cliente/proveedores.controller';
import { ClienteController } from '../cliente/cliente.controller';

describe('Cerco · PATCH tienda/config-envio solo toca campos de envío', () => {
  it('descarta cualquier columna de la empresa que no sea de envío', () => {
    const datos = soloCamposDeEnvio({
      couriersTienda: ['OLVA'],
      costoEnvioFijo: 10,
      aceptaEnvio: false,
      // Lo que un negocio no debe poder cambiarse a sí mismo:
      planId: 27,
      fechaExpiracion: '2099-01-01',
      estado: 'ACTIVO',
      usuarioPse: 'otro',
      contrasenaPse: 'otra',
      ruc: '20000000001',
      tiendaStockModo: 'TODAS',
      tiendaSedeId: 5,
    });
    expect(datos).toEqual({
      couriersTienda: ['OLVA'],
      costoEnvioFijo: 10,
      aceptaEnvio: false,
    });
  });

  it('deja pasar todos los campos de envío, también en falso, cero y null', () => {
    const todos = Object.fromEntries(CAMPOS_CONFIG_ENVIO.map((c) => [c, null]));
    expect(Object.keys(soloCamposDeEnvio(todos)).sort()).toEqual(
      [...CAMPOS_CONFIG_ENVIO].sort(),
    );
    expect(
      soloCamposDeEnvio({ aceptaRecojo: false, costoEnvioFijo: 0 }),
    ).toEqual({
      aceptaRecojo: false,
      costoEnvioFijo: 0,
    });
  });

  it('un cuerpo vacío o que no es objeto no rompe', () => {
    expect(soloCamposDeEnvio(undefined)).toEqual({});
    expect(soloCamposDeEnvio('x')).toEqual({});
  });

  it('el servicio escribe en la empresa solo lo filtrado', async () => {
    const update = jest.fn().mockResolvedValue({});
    const servicio = Object.create(TiendaService.prototype);
    servicio.prisma = { empresa: { update } };
    await servicio.actualizarConfiguracionEnvio(89, {
      couriersTienda: ['SHALOM'],
      fechaExpiracion: '2099-01-01',
      planId: 27,
    });
    expect(update.mock.calls[0][0].where).toEqual({ id: 89 });
    expect(update.mock.calls[0][0].data).toEqual({
      couriersTienda: ['SHALOM'],
    });
  });
});

describe('Cerco · PUT proveedores/:id no acepta la empresa del cuerpo', () => {
  it('la empresa y el id salen de la sesión y de la ruta, aunque el cuerpo traiga otros', async () => {
    const actualizar = jest.fn().mockResolvedValue({});
    const controlador = new ProveedoresController({ actualizar } as any);
    await controlador.actualizar({ user: { empresaId: 89 } }, '500', {
      nombre: 'X',
      empresaId: 121,
      id: 999,
      persona: 'CLIENTE',
    });
    expect(actualizar).toHaveBeenCalledWith({
      nombre: 'X',
      id: 500,
      empresaId: 89,
      persona: 'PROVEEDOR',
    });
  });
});

describe('Cerco · PUT clientes/:id no acepta la empresa del cuerpo', () => {
  it('la empresa y el id salen de la sesión y de la ruta', async () => {
    const actualizar = jest.fn().mockResolvedValue({});
    const controlador = Object.create(ClienteController.prototype);
    controlador.service = { actualizar };
    await controlador.actualizar(
      500,
      { empresaId: 89 },
      { nombre: 'X', empresaId: 121, id: 999 } as any,
      { locals: {} } as any,
    );
    expect(actualizar).toHaveBeenCalledWith({
      nombre: 'X',
      id: 500,
      empresaId: 89,
    });
  });
});
