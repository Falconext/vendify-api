/**
 * 27-11: si el WhatsApp al cliente no salía (sin celular, número malo,
 * WhatsApp caído), el pedido cambiaba de estado y nadie se enteraba. Ahora el
 * negocio recibe la alerta en el panel, y sin celular en la ficha se usa el
 * "celular de destino" del despacho.
 */
import { EstadoDespacho } from '@prisma/client';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { EnvioDespachoService } from './envio-despacho.service';

function armar(opts: {
  telefono?: string | null;
  celularDest?: string | null;
  envios?: Array<{ success: boolean; error?: string }>;
  config?: Record<string, unknown> | null;
}) {
  const prisma = {
    comprobante: {
      findFirst: jest.fn(async () => ({
        serie: 'NV01',
        correlativo: 77,
        saldo: 0,
        cliente: { nombre: 'Rosa', telefono: opts.telefono === undefined ? '987654321' : opts.telefono },
      })),
    },
    empresa: { findUnique: jest.fn(async () => ({ razonSocial: 'ITOUCH SAC' })) },
    despachoMensajeTemplate: { findUnique: jest.fn(async () => opts.config ?? null) },
    envioDespacho: {
      findFirst: jest.fn(async () => ({
        tipoEnvio: 'AGENCIA',
        transportista: 'SHALOM_PRO',
        agenciaDestino: 'Shalom Cusco',
        claveEnvio: '1234',
        celularDest: opts.celularDest ?? null,
      })),
    },
  };
  const respuestas = [...(opts.envios ?? [{ success: true }])];
  const whatsapp = {
    enviarTexto: jest.fn(async () => respuestas.shift() ?? { success: true }),
  };
  const notificarAdminsEmpresa = jest.fn().mockResolvedValue(undefined);
  const moduleRef = { get: jest.fn((t: unknown) => (t === NotificacionesService ? { notificarAdminsEmpresa } : {})) };
  const svc: any = new EnvioDespachoService(prisma as never, {} as never, whatsapp as never, {} as never, moduleRef as never);
  const avisar = (estado: EstadoDespacho) => svc.notificarCambioEstado(10, 7, estado, null);
  return { avisar, whatsapp, notificarAdminsEmpresa };
}

describe('aviso de despacho que no salió', () => {
  it('si el WhatsApp falla, el negocio recibe la alerta con el motivo', async () => {
    const { avisar, notificarAdminsEmpresa } = armar({ envios: [{ success: false, error: 'número no tiene WhatsApp' }] });
    await avisar(EstadoDespacho.EN_AGENCIA);
    expect(notificarAdminsEmpresa).toHaveBeenCalledTimes(1);
    const a = notificarAdminsEmpresa.mock.calls[0][0];
    expect(a.empresaId).toBe(7);
    expect(a.titulo).toContain('Rosa');
    expect(a.titulo).toContain('NV01-00000077');
    expect(a.mensaje).toContain('Llegó a agencia');
    expect(a.mensaje).toContain('número no tiene WhatsApp');
  });

  it('si salió, no hay alerta', async () => {
    const { avisar, notificarAdminsEmpresa } = armar({});
    await avisar(EstadoDespacho.EN_AGENCIA);
    expect(notificarAdminsEmpresa).not.toHaveBeenCalled();
  });

  it('sin celular en la ficha usa el celular de destino del despacho', async () => {
    const { avisar, whatsapp, notificarAdminsEmpresa } = armar({ telefono: null, celularDest: '955444333' });
    await avisar(EstadoDespacho.EN_AGENCIA);
    expect(whatsapp.enviarTexto.mock.calls[0][0]).toBe('955444333');
    expect(notificarAdminsEmpresa).not.toHaveBeenCalled();
  });

  it('sin ningún celular: alerta "el cliente no tiene celular"', async () => {
    const { avisar, whatsapp, notificarAdminsEmpresa } = armar({ telefono: '', celularDest: null });
    await avisar(EstadoDespacho.ENTREGADO);
    expect(whatsapp.enviarTexto).not.toHaveBeenCalled();
    expect(notificarAdminsEmpresa.mock.calls[0][0].mensaje).toContain('el cliente no tiene celular');
    expect(notificarAdminsEmpresa.mock.calls[0][0].mensaje).toContain('Entregado');
  });

  it('si la empresa apagó ese aviso, no hay alerta aunque no tenga celular', async () => {
    const { avisar, notificarAdminsEmpresa } = armar({ telefono: null, config: { notificarEntregado: false } });
    await avisar(EstadoDespacho.ENTREGADO);
    expect(notificarAdminsEmpresa).not.toHaveBeenCalled();
  });
});
