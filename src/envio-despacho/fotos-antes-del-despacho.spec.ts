/**
 * Fotos antes del despacho (PUNTO FERRETERO, 28-11).
 *
 * Se toman cuando el paquete todavía está en el local, se le mandan al cliente
 * ("así sale tu pedido") y quedan como constancia ante un reclamo. Lo que se
 * protege: que no se mezclen con la prueba de entrega —ni en el tope ni en el
 * reporte de entregas sin prueba—, que nunca marquen entregado un pedido que
 * no salió, y que compartirlas no reviente cuando el negocio no tiene su
 * WhatsApp conectado.
 */
import { ValidationPipe } from '@nestjs/common';
import { EvidenciaEntregaService } from './evidencia-entrega.service';
import {
  CompartirEvidenciasDto,
  RegistrarEvidenciaDto,
} from './dto/evidencia-entrega.dto';
import {
  courierParaCliente,
  etapaDeEvidencia,
  mensajeFotosDespacho,
} from './mensaje-fotos-despacho';

const pipe = new ValidationPipe({
  whitelist: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
});

const foto = (): Express.Multer.File =>
  ({
    originalname: 'paquete.jpg',
    mimetype: 'image/jpeg',
    buffer: Buffer.from('bytes'),
    size: 5,
  }) as Express.Multer.File;

const DESPACHO = {
  id: 10,
  estado: 'PREPARANDO',
  repartidorId: null,
  historial: [{ estado: 'PREPARANDO', fecha: '2026-11-28T15:00:00.000Z', nota: 'Despacho creado' }],
  celularDest: '987654321',
  nombreDestinatario: 'JUAN PEREZ',
  transportista: 'SHALOM_PRO',
  agenciaTransporte: null,
  comprobante: {
    serie: 'NP01',
    correlativo: 15,
    cliente: { nombre: 'JUAN PEREZ', telefono: '900000000' },
  },
};

function prismaFalso(fotosDespacho: string[] = []) {
  const creadas: Record<string, unknown>[] = [];
  const actualizadas: Record<string, any>[] = [];
  return {
    creadas,
    actualizadas,
    evidenciaEntrega: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(async ({ data }: any) => {
        creadas.push(data);
        return { id: creadas.length, url: data.url };
      }),
      findMany: jest
        .fn()
        .mockResolvedValue(fotosDespacho.map((url) => ({ url }))),
    },
    envioDespacho: {
      findFirst: jest.fn().mockResolvedValue(DESPACHO),
      update: jest.fn(async ({ data }: any) => {
        actualizadas.push(data);
        return {};
      }),
    },
  } as any;
}

const s3Falso = () =>
  ({
    isEnabled: () => true,
    generateEvidenciaEntregaKey: () => 'entregas/empresa-89/despacho-10/x.webp',
    uploadImage: jest.fn().mockResolvedValue('https://s3/entregas/x.webp'),
  }) as any;

const despachosFalso = () =>
  ({
    update: jest.fn().mockResolvedValue({}),
    dejarEnElChat: jest.fn().mockResolvedValue(undefined),
  }) as any;

// El WhatsApp del sistema solo manda texto: van los enlaces de las fotos.
const whatsappFalso = (
  responder: () => { success: boolean; error?: string },
) => ({
  enviarTexto: jest.fn(async (_n: string, _m: string) => responder()),
});

const USUARIO = { id: 5, nombre: 'ANA (ALMACÉN)', rol: 'USUARIO_EMPRESA' };
const FOTOS = ['https://s3/entregas/a.webp', 'https://s3/entregas/b.webp'];

describe('el mensaje "así sale tu pedido"', () => {
  it('lleva el documento, el cliente, el courier y los enlaces', () => {
    const texto = mensajeFotosDespacho({
      documento: 'NP01-00000015',
      cliente: 'JUAN PEREZ',
      transportista: 'SHALOM_PRO',
      urls: FOTOS,
    });
    expect(texto).toBe(
      [
        'Hola JUAN PEREZ, así sale tu pedido NP01-00000015.',
        'Lo enviamos por Shalom.',
        '',
        'Fotos de tu pedido antes del despacho:',
        'https://s3/entregas/a.webp',
        'https://s3/entregas/b.webp',
        '',
        'Guárdalas: son la constancia de cómo salió tu paquete.',
      ].join('\n'),
    );
  });

  it('como pie de imagen no repite los enlaces', () => {
    const pie = mensajeFotosDespacho(
      { documento: 'NV01-00000008', cliente: 'ROSA', transportista: 'OLVA', urls: FOTOS },
      false,
    );
    expect(pie).not.toContain('https://');
    expect(pie).toContain('Lo enviamos por Olva Courier.');
  });

  it('no saluda con un nombre genérico ni inventa courier', () => {
    const texto = mensajeFotosDespacho({
      documento: 'B001-00000021',
      cliente: 'CLIENTES VARIOS',
      transportista: 'OTRO',
      urls: [FOTOS[0]],
    });
    expect(texto.startsWith('Hola, así sale tu pedido B001-00000021.')).toBe(true);
    expect(texto).not.toContain('Lo enviamos');
    expect(texto).toContain('Foto de tu pedido antes del despacho:');
  });

  it('nombra la otra agencia y el reparto propio', () => {
    expect(courierParaCliente('OTRA_AGENCIA', ' Cavassa  Cargo ')).toEqual({
      nombre: 'Cavassa Cargo',
      propio: false,
    });
    expect(courierParaCliente('OTRA_AGENCIA', '')).toBeNull();
    expect(
      mensajeFotosDespacho({ documento: 'NV01-1', transportista: 'PROPIOS', urls: FOTOS }),
    ).toContain('Te lo llevamos con nuestro reparto.');
  });
});

describe('la etapa de la foto', () => {
  it('sin valor es ENTREGA: lo que siempre fue', () => {
    expect(etapaDeEvidencia(undefined)).toBe('ENTREGA');
    expect(etapaDeEvidencia('cualquiera')).toBe('ENTREGA');
    expect(etapaDeEvidencia('despacho')).toBe('DESPACHO');
  });

  it('el formulario solo acepta DESPACHO o ENTREGA', async () => {
    const leer = (body: Record<string, unknown>) =>
      pipe.transform(body, { type: 'body', metatype: RegistrarEvidenciaDto });
    expect((await leer({ etapa: 'DESPACHO' })).etapa).toBe('DESPACHO');
    await expect(leer({ etapa: 'OTRA' })).rejects.toThrow();
    // Compartir es solo de las fotos antes del despacho.
    await expect(
      pipe.transform({ etapa: 'ENTREGA' }, { type: 'body', metatype: CompartirEvidenciasDto }),
    ).rejects.toThrow();
  });

  it('se guarda con su etapa y el tope se cuenta por etapa', async () => {
    const prisma = prismaFalso();
    // 6 fotos de ENTREGA no le quitan lugar a las de antes del despacho.
    prisma.evidenciaEntrega.count.mockImplementation(async ({ where }: any) =>
      where.etapa === 'ENTREGA' ? 6 : 0,
    );
    const srv = new EvidenciaEntregaService(prisma, s3Falso(), despachosFalso());

    await srv.registrar(99, 89, [foto()], { etapa: 'DESPACHO' }, USUARIO);

    expect(prisma.evidenciaEntrega.count.mock.calls[0][0].where).toMatchObject({
      despachoId: 10,
      anuladaEn: null,
      etapa: 'DESPACHO',
    });
    expect(prisma.creadas[0]).toMatchObject({ etapa: 'DESPACHO', usuarioNombre: 'ANA (ALMACÉN)' });
    // Y la de entrega sí está llena.
    await expect(srv.registrar(99, 89, [foto()], {}, USUARIO)).rejects.toThrow(/máximo es 6/i);
  });

  it('con 6 fotos antes del despacho no entra una más', async () => {
    const prisma = prismaFalso();
    prisma.evidenciaEntrega.count.mockResolvedValue(6);
    const srv = new EvidenciaEntregaService(prisma, s3Falso(), despachosFalso());
    await expect(
      srv.registrar(99, 89, [foto()], { etapa: 'DESPACHO' }, USUARIO),
    ).rejects.toThrow(/antes del despacho; el máximo es 6/i);
  });

  it('sin etapa se guarda como ENTREGA', async () => {
    const prisma = prismaFalso();
    const srv = new EvidenciaEntregaService(prisma, s3Falso(), despachosFalso());
    await srv.registrar(99, 89, [foto()], {}, USUARIO);
    expect(prisma.creadas[0]).toMatchObject({ etapa: 'ENTREGA' });
  });

  it('una foto antes del despacho NUNCA marca entregado, aunque lo pidan', async () => {
    const prisma = prismaFalso();
    const despachos = despachosFalso();
    const srv = new EvidenciaEntregaService(prisma, s3Falso(), despachos);

    const r = await srv.registrar(
      99,
      89,
      [foto()],
      { etapa: 'DESPACHO', marcarEntregado: true },
      USUARIO,
    );

    // Marcarlo le avisaría al cliente que recibió un paquete que no salió.
    expect(despachos.update).not.toHaveBeenCalled();
    expect(prisma.actualizadas).toHaveLength(0);
    expect(r).not.toHaveProperty('despacho');
  });
});

describe('compartir las fotos con el cliente', () => {
  it('van en un mensaje con los enlaces, al celular del envío', async () => {
    const prisma = prismaFalso(FOTOS);
    const wa = whatsappFalso(() => ({ success: true }));
    const srv = new EvidenciaEntregaService(prisma, s3Falso(), despachosFalso(), wa as any);

    const r = await srv.compartirConCliente(99, 89, {}, USUARIO);

    expect(r).toEqual({ enviado: true, medio: 'TEXTO', fotos: 2 });
    const llamadas = wa.enviarTexto.mock.calls;
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0][0]).toBe('987654321');
    expect(llamadas[0][1]).toContain('así sale tu pedido NP01-00000015');
    expect(llamadas[0][1]).toContain(FOTOS[0]);
    expect(llamadas[0][1]).toContain(FOTOS[1]);
    // Solo se piden las vigentes de antes del despacho.
    expect(prisma.evidenciaEntrega.findMany.mock.calls[0][0].where).toEqual({
      despachoId: 10,
      anuladaEn: null,
      etapa: 'DESPACHO',
    });
    // Queda anotado: quién las mandó, sin cambiar el estado.
    const historial = prisma.actualizadas[0].historial;
    expect(historial).toHaveLength(2);
    expect(historial[1]).toMatchObject({
      estado: 'PREPARANDO',
      usuarioId: 5,
      usuarioNombre: 'ANA (ALMACÉN)',
    });
    expect(historial[1].nota).toMatch(/2 foto\(s\).*antes del despacho/);
  });

  it('respeta el celular que se le pasa', async () => {
    const wa = whatsappFalso(() => ({ success: true }));
    const srv = new EvidenciaEntregaService(prismaFalso(FOTOS), s3Falso(), despachosFalso(), wa as any);
    await srv.compartirConCliente(99, 89, { telefono: '911222333' }, USUARIO);
    expect(wa.enviarTexto.mock.calls[0][0]).toBe('911222333');
  });

  it('si el WhatsApp no sale no revienta: el panel abre wa.me', async () => {
    const prisma = prismaFalso(FOTOS);
    const wa = whatsappFalso(() => ({ success: false, error: 'Sin conexión de WhatsApp.' }));
    const srv = new EvidenciaEntregaService(prisma, s3Falso(), despachosFalso(), wa as any);

    const r = await srv.compartirConCliente(99, 89, {}, USUARIO);

    expect(r).toMatchObject({ enviado: false, fotos: 0 });
    expect(r.motivo).toMatch(/WhatsApp/i);
    // Un solo intento, y nada anotado: no se mandó.
    expect(wa.enviarTexto).toHaveBeenCalledTimes(1);
    expect(prisma.actualizadas).toHaveLength(0);
  });

  it('un error del envío tampoco revienta', async () => {
    const wa = { enviarTexto: jest.fn().mockRejectedValue(new Error('red')) };
    const srv = new EvidenciaEntregaService(prismaFalso(FOTOS), s3Falso(), despachosFalso(), wa as any);
    await expect(srv.compartirConCliente(99, 89, {}, USUARIO)).resolves.toMatchObject({
      enviado: false,
    });
  });

  it('sin fotos o sin celular no manda nada y dice por qué', async () => {
    const wa = whatsappFalso(() => ({ success: true }));
    const sinFotos = new EvidenciaEntregaService(prismaFalso([]), s3Falso(), despachosFalso(), wa as any);
    expect((await sinFotos.compartirConCliente(99, 89, {}, USUARIO)).motivo).toMatch(/no tiene fotos/i);

    const prisma = prismaFalso(FOTOS);
    prisma.envioDespacho.findFirst.mockResolvedValue({
      ...DESPACHO,
      celularDest: null,
      comprobante: { ...DESPACHO.comprobante, cliente: { nombre: 'JUAN', telefono: null } },
    });
    const sinCelular = new EvidenciaEntregaService(prisma, s3Falso(), despachosFalso(), wa as any);
    expect((await sinCelular.compartirConCliente(99, 89, {}, USUARIO)).motivo).toMatch(/celular/i);
    expect(wa.enviarTexto).not.toHaveBeenCalled();
  });

  it('sin despacho es un 404, no un mensaje al aire', async () => {
    const prisma = prismaFalso(FOTOS);
    prisma.envioDespacho.findFirst.mockResolvedValue(null);
    const srv = new EvidenciaEntregaService(prisma, s3Falso(), despachosFalso());
    await expect(srv.compartirConCliente(99, 89, {}, USUARIO)).rejects.toThrow(/no existe seguimiento/i);
  });
});
