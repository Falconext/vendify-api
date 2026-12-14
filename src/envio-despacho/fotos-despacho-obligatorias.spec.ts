/**
 * Fotos del despacho obligatorias (PUNTO FERRETERO 10-12): el almacén lleva el
 * paquete a la agencia y sube las fotos; sin ellas el envío no pasa a "En
 * camino". La vendedora recibe un aviso cuando se suben.
 */
import { BadRequestException } from '@nestjs/common';
import { EnvioDespachoService } from './envio-despacho.service';
import { EvidenciaEntregaService } from './evidencia-entrega.service';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import {
  AVISO_FALTAN_FOTOS,
  avisoFotosParaVendedora,
  esEnvioPorAgencia,
  faltanFotosParaDespachar,
} from './fotos-despacho-obligatorias';

const base = { activa: true, estadoActual: 'PREPARANDO', nuevo: 'EN_CAMINO', transportista: 'SHALOM_PRO', fotos: 0 };

describe('faltanFotosParaDespachar', () => {
  it('Shalom de Preparando a En camino sin fotos: falta', () => {
    expect(faltanFotosParaDespachar(base)).toBe(true);
  });
  it('con una foto ya pasa', () => {
    expect(faltanFotosParaDespachar({ ...base, fotos: 1 })).toBe(false);
  });
  it('opción apagada (todas las demás empresas): nunca frena', () => {
    expect(faltanFotosParaDespachar({ ...base, activa: false })).toBe(false);
  });
  it('Olva, otra agencia, Confirmado → En agencia/Entregado: también', () => {
    expect(faltanFotosParaDespachar({ ...base, transportista: 'OLVA' })).toBe(true);
    expect(faltanFotosParaDespachar({ ...base, transportista: 'OTRA_AGENCIA', estadoActual: 'CONFIRMADO', nuevo: 'EN_AGENCIA' })).toBe(true);
    expect(faltanFotosParaDespachar({ ...base, nuevo: 'ENTREGADO' })).toBe(true);
  });
  it('despacho nuevo creado directo en En camino: falta', () => {
    expect(faltanFotosParaDespachar({ ...base, estadoActual: null })).toBe(true);
  });
  it('reparto propio no se toca', () => {
    expect(faltanFotosParaDespachar({ ...base, transportista: 'PROPIOS' })).toBe(false);
    expect(faltanFotosParaDespachar({ ...base, transportista: null })).toBe(false);
  });
  it('quedarse en Preparando/Confirmado o un envío que ya salió: no frena', () => {
    expect(faltanFotosParaDespachar({ ...base, nuevo: 'CONFIRMADO' })).toBe(false);
    expect(faltanFotosParaDespachar({ ...base, estadoActual: 'EN_CAMINO', nuevo: 'EN_AGENCIA' })).toBe(false);
    expect(faltanFotosParaDespachar({ ...base, nuevo: 'DEVUELTO' })).toBe(false);
  });
  it('esEnvioPorAgencia', () => {
    expect(esEnvioPorAgencia('SHALOM_COD')).toBe(true);
    expect(esEnvioPorAgencia('MOTORIZADO')).toBe(false);
  });
});

describe('asegurarEstadoPermitido (lo que llama PUT/PATCH/POST del despacho)', () => {
  const servicio = (activa: boolean, despacho: any) => {
    const srv = Object.create(EnvioDespachoService.prototype) as any;
    srv.prisma = {
      empresa: { findUnique: jest.fn().mockResolvedValue({ fotosDespachoObligatorias: activa }) },
      envioDespacho: { findUnique: jest.fn().mockResolvedValue(despacho) },
    };
    return srv as EnvioDespachoService;
  };
  const almacen = { id: 250, rol: 'USUARIO_EMPRESA', empresaId: 121, convertirEnSupervisor: true };
  const sinFotos = { id: 1, estado: 'PREPARANDO', transportista: 'SHALOM_PRO', _count: { evidencias: 0 } };

  it('sin fotos y con la opción: rechaza con el aviso', async () => {
    await expect(servicio(true, sinFotos).asegurarEstadoPermitido(almacen, 7, 'EN_CAMINO')).rejects.toThrow(BadRequestException);
    await expect(servicio(true, sinFotos).asegurarEstadoPermitido(almacen, 7, 'EN_CAMINO')).rejects.toThrow(AVISO_FALTAN_FOTOS);
  });
  it('con fotos: pasa', async () => {
    await expect(servicio(true, { ...sinFotos, _count: { evidencias: 2 } }).asegurarEstadoPermitido(almacen, 7, 'EN_CAMINO')).resolves.toBeUndefined();
  });
  it('sin la opción: pasa como antes y no lee el despacho', async () => {
    const srv = servicio(false, sinFotos) as any;
    await expect(srv.asegurarEstadoPermitido(almacen, 7, 'EN_CAMINO')).resolves.toBeUndefined();
    expect(srv.prisma.envioDespacho.findUnique).not.toHaveBeenCalled();
  });
  it('el courier que trae el cambio manda (despacho nuevo por Shalom)', async () => {
    await expect(servicio(true, null).asegurarEstadoPermitido(almacen, 7, 'EN_CAMINO', 'SHALOM_PRO')).rejects.toThrow(AVISO_FALTAN_FOTOS);
    await expect(servicio(true, null).asegurarEstadoPermitido(almacen, 7, 'EN_CAMINO', 'PROPIOS')).resolves.toBeUndefined();
  });
  it('sin estado nuevo no consulta nada', async () => {
    const srv = servicio(true, sinFotos) as any;
    await srv.asegurarEstadoPermitido(almacen, 7, undefined);
    expect(srv.prisma.empresa.findUnique).not.toHaveBeenCalled();
  });
});

describe('aviso a la vendedora al subir las fotos', () => {
  const foto = () => ({ originalname: 'p.jpg', mimetype: 'image/jpeg', buffer: Buffer.from('x'), size: 1 }) as Express.Multer.File;
  const armar = (activa: boolean, comp: any) => {
    const notificaciones = { crearNotificacion: jest.fn().mockResolvedValue({}) };
    const prisma: any = {
      evidenciaEntrega: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(async ({ data }: any) => ({ id: 1, url: data.url })),
        findMany: jest.fn().mockResolvedValue([]),
      },
      envioDespacho: { findFirst: jest.fn().mockResolvedValue({ id: 10, estado: 'PREPARANDO', repartidorId: null }) },
      empresa: { findUnique: jest.fn().mockResolvedValue({ fotosDespachoObligatorias: activa }) },
      comprobante: { findFirst: jest.fn().mockResolvedValue(comp) },
      usuario: { findUnique: jest.fn().mockResolvedValue({ nombre: 'ALMACÉN' }) },
    };
    const s3 = { isEnabled: () => true, generateEvidenciaEntregaKey: () => 'k', uploadImage: jest.fn().mockResolvedValue('https://s3/x') } as any;
    const moduleRef = { get: (t: unknown) => (t === NotificacionesService ? notificaciones : null) } as any;
    const srv = new EvidenciaEntregaService(prisma, s3, {} as any, undefined, moduleRef);
    return { srv, notificaciones };
  };
  const NV = { serie: 'NV01', correlativo: 120, usuarioId: 300, vendedorCampoId: null, cliente: { nombre: 'JUAN PEREZ' }, comprobanteOrigen: { usuarioId: 222, vendedorCampoId: null } };
  const almacen = { id: 250, nombre: 'ALMACÉN', rol: 'USUARIO_EMPRESA' };

  it('avisa a la vendedora del pedido y a quien hizo la nota, no al almacén', async () => {
    const { srv, notificaciones } = armar(true, NV);
    await srv.registrar(55, 121, [foto(), foto()], { etapa: 'DESPACHO' } as any, almacen);
    const a = notificaciones.crearNotificacion.mock.calls.map((c: any) => c[0].usuarioId).sort();
    expect(a).toEqual([222, 300]);
    expect(notificaciones.crearNotificacion.mock.calls[0][0].titulo).toBe('Fotos del despacho · NV01-00000120');
    expect(notificaciones.crearNotificacion.mock.calls[0][0].mensaje).toContain('ALMACÉN subió 2 fotos del paquete de NV01-00000120 (JUAN PEREZ)');
    expect(notificaciones.crearNotificacion.mock.calls[0][0].metaData).toEqual({ tipo: 'FOTOS_DESPACHO', comprobanteId: 55, fotos: 2 });
  });
  it('sin la opción no avisa', async () => {
    const { srv, notificaciones } = armar(false, NV);
    await srv.registrar(55, 121, [foto()], { etapa: 'DESPACHO' } as any, almacen);
    expect(notificaciones.crearNotificacion).not.toHaveBeenCalled();
  });
  it('fotos de entrega (no de despacho) no avisan', async () => {
    const { srv, notificaciones } = armar(true, NV);
    await srv.registrar(55, 121, [foto()], {} as any, almacen);
    expect(notificaciones.crearNotificacion).not.toHaveBeenCalled();
  });
  it('si la vendedora sube sus propias fotos, no se avisa a sí misma', async () => {
    const { srv, notificaciones } = armar(true, { ...NV, comprobanteOrigen: null });
    await srv.registrar(55, 121, [foto()], { etapa: 'DESPACHO' } as any, { id: 300, nombre: 'FANNY' });
    expect(notificaciones.crearNotificacion).not.toHaveBeenCalled();
  });
  it('texto del aviso', () => {
    expect(avisoFotosParaVendedora({ documento: 'NP01-00000004', fotos: 1, quien: null }).mensaje)
      .toBe('El almacén subió 1 foto del paquete de NP01-00000004. Míralas en el detalle de la venta.');
  });
});
