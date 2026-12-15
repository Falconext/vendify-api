/**
 * 27-11: el aviso "ya llegó a la agencia" salió a las 3:11 a. m. Los avisos
 * automáticos de noche se guardan y salen desde las 8 a. m.; lo que el negocio
 * cambia a mano sale al toque.
 */
import { EnvioDespachoService } from './envio-despacho.service';
import { esHorarioDeAvisos } from './horario-avisos';

// Lima es UTC-5 todo el año.
const lima = (hora: number, min = 0) => new Date(Date.UTC(2026, 10, 27, hora + 5, min));

describe('horario de avisos', () => {
  it.each([
    [3, false],
    [7, false],
    [8, true],
    [14, true],
    [20, true],
    [21, false],
    [23, false],
  ])('%i h en Lima → %s', (hora, esperado) => {
    expect(esHorarioDeAvisos(lima(hora as number, 30))).toBe(esperado);
  });
});

function armar(envio: Record<string, any> = {}) {
  const svc: any = Object.create(EnvioDespachoService.prototype);
  svc.prisma = {
    envioDespacho: {
      findUnique: jest.fn().mockResolvedValue({
        comprobanteId: 10,
        estado: 'EN_CAMINO',
        historial: [],
        transportista: 'SHALOM_PRO',
        agenciaDestino: 'AREQUIPA',
        ...envio,
      }),
      update: jest.fn(async () => ({ repartidor: null, transportista: 'SHALOM_PRO', agenciaDestino: 'AREQUIPA', ...envio })),
      findMany: jest.fn(),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
  };
  svc.validateComprobante = jest.fn().mockResolvedValue({ clienteId: 1, cliente: {} });
  svc.repartidorService = { resolveForEmpresa: jest.fn().mockResolvedValue(undefined) };
  svc.resolveUsuarioNombre = jest.fn().mockResolvedValue('ADMIN');
  svc.syncAdelantoDesdeEnvio = jest.fn();
  svc.backfillTelefonoCliente = jest.fn();
  svc.syncPedidoTiendaByComprobante = jest.fn();
  svc.sincronizarEmbudo = jest.fn();
  svc.notificarCambioEstado = jest.fn().mockResolvedValue(undefined);
  svc.withLegacyRepartidor = (x: any) => x;
  svc.logger = { warn: jest.fn(), log: jest.fn() };
  return svc;
}

describe('aviso automático de noche', () => {
  it('el rastreo a las 3 a. m. no avisa: guarda el aviso para las 8', async () => {
    const svc = armar();
    await svc.update(10, 7, { estado: 'EN_AGENCIA' }, undefined, undefined, { automatico: true, ahora: lima(3, 11) });
    expect(svc.notificarCambioEstado).not.toHaveBeenCalled();
    const datos = svc.prisma.envioDespacho.update.mock.calls.map((c: any) => c[0].data);
    expect(datos[0].estado).toBe('EN_AGENCIA');
    expect(datos[1]).toEqual({ avisoDiferido: 'EN_AGENCIA' });
  });

  it('"En destino" de noche se guarda como el aviso de agencia', async () => {
    const svc = armar();
    await svc.update(10, 7, { estado: 'EN_DESTINO' }, undefined, undefined, { automatico: true, ahora: lima(23) });
    expect(svc.prisma.envioDespacho.update.mock.calls[1][0].data).toEqual({ avisoDiferido: 'EN_AGENCIA' });
  });

  it('el rastreo de día avisa al toque', async () => {
    const svc = armar();
    await svc.update(10, 7, { estado: 'EN_AGENCIA' }, undefined, undefined, { automatico: true, ahora: lima(10) });
    expect(svc.notificarCambioEstado).toHaveBeenCalledWith(10, 7, 'EN_AGENCIA', null);
    expect(svc.prisma.envioDespacho.update).toHaveBeenCalledTimes(1);
  });

  it('el negocio a mano de noche: sale al toque y borra el aviso guardado', async () => {
    const svc = armar({ estado: 'EN_AGENCIA', avisoDiferido: 'EN_AGENCIA' });
    await svc.update(10, 7, { estado: 'ENTREGADO' });
    expect(svc.notificarCambioEstado).toHaveBeenCalledWith(10, 7, 'ENTREGADO', null);
    expect(svc.prisma.envioDespacho.update.mock.calls[0][0].data.avisoDiferido).toBeNull();
  });
});

describe('enviarAvisosDiferidos', () => {
  const pendiente = (id: number, aviso = 'EN_AGENCIA') => ({
    id,
    comprobanteId: 100 + id,
    avisoDiferido: aviso,
    repartidor: null,
    comprobante: { empresaId: 7 },
  });

  it('de noche no manda nada', async () => {
    const svc = armar();
    expect(await svc.enviarAvisosDiferidos(lima(5))).toEqual({ enviados: 0, pendientes: 0 });
    expect(svc.prisma.envioDespacho.findMany).not.toHaveBeenCalled();
  });

  it('a las 8 manda cada aviso guardado una sola vez', async () => {
    const svc = armar();
    svc.prisma.envioDespacho.findMany.mockResolvedValue([pendiente(1), pendiente(2, 'ENTREGADO')]);
    const r = await svc.enviarAvisosDiferidos(lima(8));
    expect(r).toEqual({ enviados: 2, pendientes: 2 });
    expect(svc.prisma.envioDespacho.updateMany).toHaveBeenCalledWith({
      where: { id: 1, avisoDiferido: 'EN_AGENCIA' },
      data: { avisoDiferido: null },
    });
    expect(svc.notificarCambioEstado).toHaveBeenCalledWith(101, 7, 'EN_AGENCIA', null);
    expect(svc.notificarCambioEstado).toHaveBeenCalledWith(102, 7, 'ENTREGADO', null);
  });

  it('si otra corrida ya lo reclamó, no lo repite', async () => {
    const svc = armar();
    svc.prisma.envioDespacho.findMany.mockResolvedValue([pendiente(1)]);
    svc.prisma.envioDespacho.updateMany.mockResolvedValue({ count: 0 });
    expect((await svc.enviarAvisosDiferidos(lima(9))).enviados).toBe(0);
    expect(svc.notificarCambioEstado).not.toHaveBeenCalled();
  });

  it('un aviso que falla no frena a los demás', async () => {
    const svc = armar();
    svc.prisma.envioDespacho.findMany.mockResolvedValue([pendiente(1), pendiente(2)]);
    svc.notificarCambioEstado.mockRejectedValueOnce(new Error('caído'));
    expect((await svc.enviarAvisosDiferidos(lima(9))).enviados).toBe(1);
  });
});
