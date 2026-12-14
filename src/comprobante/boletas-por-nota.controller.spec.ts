jest.mock('archiver', () => () => ({
  append: () => undefined,
  finalize: () => undefined,
  pipe: () => undefined,
}));

import { BadRequestException } from '@nestjs/common';
import { ComprobanteController } from './comprobante.controller';
import { SunatPayloadException } from './enviar-sunat.service';

/**
 * "Una boleta por cada nota" (AROMA360, 27-11): la emisión de una nota sigue
 * las mismas reglas que crearBoleta cuando SUNAT falla, y nunca deja dos
 * boletas de la misma nota.
 */
function armar(o: { otra?: boolean; envio?: () => Promise<unknown>; estado?: string } = {}) {
  const ctrl: any = Object.create(ComprobanteController.prototype);
  ctrl.service = {
    boletaDeNotaParaEmitir: jest.fn(async () => ({ dto: { comprobanteOrigenId: 7, detalles: [] }, documento: 'NV01-7', sedeId: 4 })),
    crearFormal: jest.fn(async () => ({ id: 50, empresaId: 23, serie: 'B0A1', correlativo: 9, tipoDoc: '03' })),
    hayOtraConversion: jest.fn(async () => o.otra ?? false),
    eliminarComprobante: jest.fn(async () => undefined),
    registrarErrorSunat: jest.fn(async () => undefined),
    guardarLogErrorFatal: jest.fn(async () => undefined),
    estadoSunatDe: jest.fn(async () => o.estado ?? 'EMITIDO'),
  };
  ctrl.enviarSunat = { execute: jest.fn(o.envio ?? (async () => ({}))) };
  ctrl.precioBloqueado = { verificar: jest.fn(async () => undefined) };
  return ctrl;
}

const admin = { id: 81, rol: 'ADMIN_EMPRESA', empresaId: 23, sedeId: null };

describe('POST comprobante/boletas-por-nota/:id', () => {
  it('emite como conversión de la nota y responde la boleta', async () => {
    const c = armar();
    const r = await c.emitirBoletaDeNota(7, admin);
    expect(c.service.crearFormal).toHaveBeenCalledWith({ comprobanteOrigenId: 7, detalles: [] }, 23, '03', 81, 4);
    expect(r).toEqual({ id: 7, documento: 'NV01-7', boleta: 'B0A1-9', comprobanteId: 50, estado: 'EMITIDO', mensaje: null });
  });

  it('la sede del usuario manda sobre la de la nota, como en el POS', async () => {
    const c = armar();
    await c.emitirBoletaDeNota(7, { ...admin, sedeId: 18 });
    expect(c.service.crearFormal.mock.calls[0][4]).toBe(18);
  });

  it('si otra ventana ya creó la boleta, la suya se borra sin ir a SUNAT', async () => {
    const c = armar({ otra: true });
    await expect(c.emitirBoletaDeNota(7, admin)).rejects.toThrow(/otra ventana/);
    expect(c.service.eliminarComprobante).toHaveBeenCalledWith(50);
    expect(c.enviarSunat.execute).not.toHaveBeenCalled();
  });

  it('datos rechazados por SUNAT: se borra y se explica', async () => {
    const c = armar({ envio: async () => { throw new SunatPayloadException('DNI inválido'); } });
    await expect(c.emitirBoletaDeNota(7, admin)).rejects.toBeInstanceOf(BadRequestException);
    expect(c.service.guardarLogErrorFatal).toHaveBeenCalled();
    expect(c.service.eliminarComprobante).toHaveBeenCalledWith(50);
    expect(c.service.registrarErrorSunat).not.toHaveBeenCalled();
  });

  it('si no se pudo borrar, queda FALLIDO_ENVIO para descartarla', async () => {
    const c = armar({ envio: async () => { throw new SunatPayloadException('DNI inválido'); } });
    c.service.eliminarComprobante.mockRejectedValueOnce(new Error('fk'));
    await expect(c.emitirBoletaDeNota(7, admin)).rejects.toThrow(/SUNAT no acepta/);
    expect(c.service.registrarErrorSunat).toHaveBeenCalledWith(50, 'DNI inválido');
  });

  it('SUNAT caído: la boleta queda para el reintento y se avisa', async () => {
    const c = armar({ envio: async () => { throw new Error('ETIMEDOUT'); } });
    const r = await c.emitirBoletaDeNota(7, admin);
    expect(c.service.registrarErrorSunat).toHaveBeenCalledWith(50, 'ETIMEDOUT');
    expect(c.service.eliminarComprobante).not.toHaveBeenCalled();
    expect(r).toMatchObject({ boleta: 'B0A1-9', estado: 'FALLIDO_ENVIO', mensaje: 'ETIMEDOUT' });
  });

  it('un vendedor de "solo notas de pedido" no emite', async () => {
    const c = armar();
    await expect(
      c.emitirBoletaDeNota(7, { id: 30, rol: 'USUARIO_EMPRESA', empresaId: 23, soloNotasPedido: true }),
    ).rejects.toThrow(/notas de pedido/);
    expect(c.service.crearFormal).not.toHaveBeenCalled();
  });
});
