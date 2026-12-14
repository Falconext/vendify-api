/**
 * Encuestas: el servicio contra una base de mentira.
 * Lo que se cuida: opt-in, nunca dos veces, nada que se filtre por el enlace.
 */
import { EncuestasService } from './encuestas.service';
import { EncuestaPublicaController } from './encuesta-publica.controller';

const AHORA = new Date('2026-12-10T15:00:00.000Z'); // 10:00 en Lima
const DESDE = new Date('2026-12-01T15:00:00.000Z');
const hace = (min: number) => new Date(AHORA.getTime() - min * 60_000);
const TOKEN = 'a'.repeat(43);

const ventaBase = (extra: Record<string, any> = {}) => ({
  id: 50,
  empresaId: 3,
  sedeId: 2,
  tipoDoc: 'NV',
  serie: 'NV01',
  correlativo: 12,
  estadoEnvioSunat: 'NO_APLICA',
  fechaEmision: hace(120),
  creadoEn: hace(120),
  usuarioId: 1,
  vendedorCampoId: null,
  vendedorCampoNombre: null,
  clienteId: 77,
  usuario: { nombre: 'Admin' },
  cliente: { nombre: 'Luis Ramos', telefono: '987654321' },
  encuesta: null,
  comprobanteOrigen: { usuarioId: 5, vendedorCampoId: null, vendedorCampoNombre: null, usuario: { nombre: 'Asesor Juan' }, encuesta: null },
  origenesExtra: [],
  comprobantesDerivados: [],
  consolidadoEn: null,
  envioDespacho: null,
  despachoAgrupado: null,
  ...extra,
});

const EMPRESA = {
  id: 3,
  razonSocial: 'PUNTO FERRETERO SAC',
  nombreComercial: 'Punto Ferretero',
  brand: 'falconext',
  encuestaMensaje: null,
  encuestaDesde: DESDE,
  encuestaActiva: true,
  logo: null,
};

function armar(o: { empresas?: any[]; candidatas?: any[]; via?: string | null; envio?: any } = {}) {
  let seq = 100;
  const filas: any[] = [];
  const prisma: any = {
    empresa: {
      findMany: jest.fn().mockResolvedValue(o.empresas ?? [EMPRESA]),
      findUnique: jest.fn().mockResolvedValue(EMPRESA),
      update: jest.fn().mockResolvedValue({}),
    },
    comprobante: {
      findMany: jest.fn().mockResolvedValue(o.candidatas ?? []),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    usuario: { findFirst: jest.fn().mockResolvedValue({ nombre: 'Buscado' }) },
    encuestaVenta: {
      create: jest.fn(async ({ data }: any) => {
        if (filas.some((f) => f.comprobanteId === data.comprobanteId)) {
          throw Object.assign(new Error('unique'), { code: 'P2002' });
        }
        const fila = { id: (seq += 1), respondidaEn: null, envioError: null, enviadaEn: null, ...data };
        filas.push(fila);
        return fila;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const f = filas.find((x) => x.id === where.id);
        Object.assign(f, data);
        return f;
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
  };
  const notificaciones: any = { notificarAdminsEmpresa: jest.fn().mockResolvedValue(undefined) };
  const svc = new EncuestasService(prisma, notificaciones);
  return { svc, prisma, notificaciones, filas };
}

describe('enlace manual', () => {
  it('crea la encuesta en MANUAL y devuelve token, url, teléfono y mensaje', async () => {
    const { svc, prisma, filas } = armar();
    prisma.comprobante.findFirst.mockResolvedValue(ventaBase());
    const r = await svc.enlace(50, 3, AHORA);
    expect(prisma.comprobante.findFirst.mock.calls[0][0].where).toEqual({ id: 50, empresaId: 3 });
    expect(filas[0]).toMatchObject({ comprobanteId: 50, envioEstado: 'MANUAL', enviadaEn: AHORA, vendedorId: 5 });
    expect(r.token).toBe(filas[0].token);
    expect(r.url).toMatch(new RegExp(`/encuesta/${r.token}$`));
    expect(r.telefono).toBe('987654321');
    expect(r.mensaje).toContain(r.url);
    expect(r.respondida).toBe(false);
    // Nunca manda nada por su cuenta: lo abre quien vende en wa.me.
  });

  it('venta de otra empresa: 404', async () => {
    const { svc } = armar();
    await expect(svc.enlace(50, 3, AHORA)).rejects.toThrow('Comprobante no encontrado.');
  });

  it.each([
    [{ tipoDoc: 'NP' }, 'solo para notas de venta'],
    [{ tipoDoc: 'COT' }, 'solo para notas de venta'],
    [{ estadoEnvioSunat: 'ANULADO' }, 'anulada'],
  ])('%p no admite encuesta', async (extra, mensaje) => {
    const { svc, prisma, filas } = armar();
    prisma.comprobante.findFirst.mockResolvedValue(ventaBase(extra));
    await expect(svc.enlace(50, 3, AHORA)).rejects.toThrow(mensaje);
    expect(filas).toHaveLength(0);
  });

  it('reutiliza la que ya existe: mismo token, no crea otra', async () => {
    const { svc, prisma } = armar();
    prisma.comprobante.findFirst.mockResolvedValue(ventaBase({ encuesta: { id: 9 } }));
    const existente = { id: 9, token: TOKEN, telefono: '911111111', envioEstado: 'ENVIADA', respondidaEn: null, clienteNombre: 'Luis', vendedorNombre: 'Juan' };
    prisma.encuestaVenta.findFirst.mockResolvedValue(existente);
    prisma.encuestaVenta.update.mockResolvedValue(existente);
    const r = await svc.enlace(50, 3, AHORA);
    expect(prisma.encuestaVenta.create).not.toHaveBeenCalled();
    expect(r.token).toBe(TOKEN);
    expect(r.telefono).toBe('911111111');
    // Ya había salido sola: sigue como ENVIADA, solo se le da más plazo.
    expect(Object.keys(prisma.encuestaVenta.update.mock.calls[0][0].data)).toEqual(['expiraEn']);
  });

  it('boleta de una nota ya encuestada: devuelve la de la nota', async () => {
    const { svc, prisma } = armar();
    prisma.comprobante.findFirst.mockResolvedValue(
      ventaBase({ tipoDoc: '03', comprobanteOrigen: { usuarioId: 5, encuesta: { id: 9 } } }),
    );
    prisma.encuestaVenta.findFirst.mockResolvedValue({ id: 9, token: TOKEN, envioEstado: 'ERROR', respondidaEn: null });
    prisma.encuestaVenta.update.mockImplementation(async ({ data }: any) => ({ id: 9, token: TOKEN, ...data }));
    const r = await svc.enlace(50, 3, AHORA);
    expect(prisma.encuestaVenta.findFirst.mock.calls[0][0].where).toEqual({ id: 9, empresaId: 3 });
    expect(prisma.encuestaVenta.create).not.toHaveBeenCalled();
    expect(r.token).toBe(TOKEN);
    // El automático había fallado: mandarla a mano la deja como MANUAL.
    expect(prisma.encuestaVenta.update.mock.calls[0][0].data).toMatchObject({ envioEstado: 'MANUAL', envioError: null });
  });

  it('ya respondida: no la toca y lo avisa', async () => {
    const { svc, prisma } = armar();
    prisma.comprobante.findFirst.mockResolvedValue(ventaBase({ encuesta: { id: 9 } }));
    prisma.encuestaVenta.findFirst.mockResolvedValue({ id: 9, token: TOKEN, envioEstado: 'ENVIADA', respondidaEn: AHORA });
    const r = await svc.enlace(50, 3, AHORA);
    expect(prisma.encuestaVenta.update).not.toHaveBeenCalled();
    expect(r.respondida).toBe(true);
  });

  it('vendedor de campo sin nombre copiado: se busca en la empresa', async () => {
    const { svc, prisma, filas } = armar();
    prisma.comprobante.findFirst.mockResolvedValue(ventaBase({ vendedorCampoId: 8, vendedorCampoNombre: null }));
    await svc.enlace(50, 3, AHORA);
    expect(prisma.usuario.findFirst.mock.calls[0][0].where).toEqual({ id: 8, empresaId: 3 });
    expect(filas[0]).toMatchObject({ vendedorId: 8, vendedorNombre: 'Buscado' });
  });
});

describe('página pública', () => {
  const fila = (extra: Record<string, any> = {}) => ({
    id: 9,
    empresaId: 3,
    comprobanteId: 50,
    clienteNombre: 'LUIS RAMOS QUISPE',
    vendedorId: 5,
    vendedorNombre: 'Asesor Juan',
    respondidaEn: null,
    expiraEn: new Date(AHORA.getTime() + 1000),
    comprobante: { serie: 'NV01', correlativo: 12 },
    ...extra,
  });

  it('muestra lo justo: ni ids, ni montos, ni teléfono, ni apellidos', async () => {
    const { svc, prisma } = armar();
    prisma.encuestaVenta.findUnique.mockResolvedValue(fila());
    const r = await svc.verPorToken(TOKEN, AHORA);
    expect(r).toEqual({
      empresa: { nombre: 'Punto Ferretero', logo: null },
      asesor: 'Asesor Juan',
      cliente: 'Luis',
      referencia: 'NV01-00000012',
      respondida: false,
    });
    expect(JSON.stringify(r)).not.toMatch(/"id"|empresaId|comprobanteId|vendedorId|telefono|987654321|RAMOS/i);
    // La consulta ni siquiera trae el teléfono ni importes.
    const select = prisma.encuestaVenta.findUnique.mock.calls[0][0].select;
    expect(select.telefono).toBeUndefined();
    expect(Object.keys(select.comprobante.select)).toEqual(['serie', 'correlativo']);
  });

  it('token inexistente y enlace vencido dan lo mismo: null', async () => {
    const { svc, prisma } = armar();
    expect(await svc.verPorToken(TOKEN, AHORA)).toBeNull();
    prisma.encuestaVenta.findUnique.mockResolvedValue(fila({ expiraEn: new Date(AHORA.getTime() - 1) }));
    expect(await svc.verPorToken(TOKEN, AHORA)).toBeNull();
    expect(await svc.responderPorToken(TOKEN, { notaAsesor: 5, notaExperiencia: 5 }, AHORA)).toBeNull();
    expect(prisma.encuestaVenta.updateMany).not.toHaveBeenCalled();
  });

  it.each(['', 'corto', '../../etc/passwd', 'a'.repeat(101), 'con espacio dentro del token....'])(
    'token con forma rara %p: ni consulta la base',
    async (token) => {
      const { svc, prisma } = armar();
      expect(await svc.verPorToken(token, AHORA)).toBeNull();
      expect(prisma.encuestaVenta.findUnique).not.toHaveBeenCalled();
    },
  );

  it('el controlador responde el MISMO 404 para inválido y vencido', async () => {
    const { svc, prisma } = armar();
    const ctrl = new EncuestaPublicaController(svc);
    const errores: any[] = [];
    await ctrl.ver(TOKEN).catch((e) => errores.push(e));
    prisma.encuestaVenta.findUnique.mockResolvedValue(fila({ expiraEn: new Date(0) }));
    await ctrl.ver(TOKEN).catch((e) => errores.push(e));
    await ctrl.responder(TOKEN, { notaAsesor: 5, notaExperiencia: 5 }).catch((e) => errores.push(e));
    expect(errores).toHaveLength(3);
    expect(new Set(errores.map((e) => `${e.getStatus()}|${e.message}`)).size).toBe(1);
    expect(errores[0].getStatus()).toBe(404);
  });

  it('guarda la respuesta una sola vez, con el empresaId del token', async () => {
    const { svc, prisma, notificaciones } = armar();
    prisma.encuestaVenta.findUnique.mockResolvedValue(fila());
    const r = await svc.responderPorToken(
      TOKEN,
      { notaAsesor: 5, notaExperiencia: 4, comentario: ' Bien ', empresaId: 999, vendedorId: 1 } as never,
      AHORA,
    );
    expect(r).toEqual({ ok: true });
    expect(prisma.encuestaVenta.updateMany).toHaveBeenCalledWith({
      where: { id: 9, respondidaEn: null },
      data: { notaAsesor: 5, notaExperiencia: 4, comentario: 'Bien', respondidaEn: AHORA },
    });
    expect(notificaciones.notificarAdminsEmpresa).not.toHaveBeenCalled();
  });

  it('ya respondida → 409 "Ya recibimos tu respuesta"', async () => {
    const { svc, prisma } = armar();
    prisma.encuestaVenta.findUnique.mockResolvedValue(fila({ respondidaEn: AHORA }));
    await expect(svc.responderPorToken(TOKEN, { notaAsesor: 5, notaExperiencia: 5 }, AHORA)).rejects.toMatchObject({
      status: 409,
      message: 'Ya recibimos tu respuesta',
    });
    expect(prisma.encuestaVenta.updateMany).not.toHaveBeenCalled();
  });

  it('dos envíos a la vez: el que pierde la carrera recibe 409', async () => {
    const { svc, prisma, notificaciones } = armar();
    prisma.encuestaVenta.findUnique.mockResolvedValue(fila());
    prisma.encuestaVenta.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.responderPorToken(TOKEN, { notaAsesor: 1, notaExperiencia: 1 }, AHORA)).rejects.toMatchObject({ status: 409 });
    expect(notificaciones.notificarAdminsEmpresa).not.toHaveBeenCalled();
  });

  it('cuerpo inválido → 400 y no guarda', async () => {
    const { svc, prisma } = armar();
    prisma.encuestaVenta.findUnique.mockResolvedValue(fila());
    await expect(svc.responderPorToken(TOKEN, { notaAsesor: 9, notaExperiencia: 5 }, AHORA)).rejects.toMatchObject({ status: 400 });
    expect(prisma.encuestaVenta.updateMany).not.toHaveBeenCalled();
  });

  it('nota ≤ 2: avisa a los administradores de ESA empresa', async () => {
    const { svc, prisma, notificaciones } = armar();
    prisma.encuestaVenta.findUnique.mockResolvedValue(fila());
    await svc.responderPorToken(TOKEN, { notaAsesor: 2, notaExperiencia: 5, comentario: 'Demoró mucho' }, AHORA);
    const aviso = notificaciones.notificarAdminsEmpresa.mock.calls[0][0];
    expect(aviso.empresaId).toBe(3);
    expect(aviso.metaData).toMatchObject({ tipo: 'ENCUESTA_BAJA', comprobanteId: 50, notaAsesor: 2, notaExperiencia: 5 });
    expect(aviso.mensaje).toContain('NV01-00000012');
    expect(aviso.mensaje).toContain('Demoró mucho');
  });

  it('si el aviso falla, la respuesta del cliente igual queda', async () => {
    const { svc, prisma, notificaciones } = armar();
    prisma.encuestaVenta.findUnique.mockResolvedValue(fila());
    notificaciones.notificarAdminsEmpresa.mockRejectedValue(new Error('socket'));
    await expect(svc.responderPorToken(TOKEN, { notaAsesor: 1, notaExperiencia: 1 }, AHORA)).resolves.toEqual({ ok: true });
  });
});

describe('configuración', () => {
  const conEmpresa = (e: Record<string, any>) => {
    const a = armar();
    a.prisma.empresa.findUnique.mockResolvedValue({ encuestaMensaje: null, ...e });
    return a;
  };

  it('al activar sella `encuestaDesde = ahora`', async () => {
    const { svc, prisma } = conEmpresa({ encuestaActiva: false, encuestaDesde: null });
    await svc.guardarConfig(3, { activa: true }, AHORA);
    expect(prisma.empresa.update).toHaveBeenCalledWith({
      where: { id: 3 },
      data: { encuestaActiva: true, encuestaDesde: AHORA },
    });
  });

  it('al REactivar vuelve a sellar: no se encuesta lo vendido mientras estuvo apagada', async () => {
    const { svc, prisma } = conEmpresa({ encuestaActiva: false, encuestaDesde: DESDE });
    await svc.guardarConfig(3, { activa: true }, AHORA);
    expect(prisma.empresa.update.mock.calls[0][0].data.encuestaDesde).toEqual(AHORA);
  });

  it('guardar estando activa no mueve la fecha', async () => {
    const { svc, prisma } = conEmpresa({ encuestaActiva: true, encuestaDesde: DESDE });
    await svc.guardarConfig(3, { activa: true, mensaje: 'Hola {{nombre}} {{enlace}}' }, AHORA);
    expect(prisma.empresa.update.mock.calls[0][0].data).toEqual({
      encuestaActiva: true,
      encuestaMensaje: 'Hola {{nombre}} {{enlace}}',
    });
  });

  it('apagar no toca la fecha', async () => {
    const { svc, prisma } = conEmpresa({ encuestaActiva: true, encuestaDesde: DESDE });
    await svc.guardarConfig(3, { activa: false }, AHORA);
    expect(prisma.empresa.update.mock.calls[0][0].data).toEqual({ encuestaActiva: false });
  });

  it('"activa" que no es booleano → 400', async () => {
    const { svc, prisma } = conEmpresa({ encuestaActiva: false, encuestaDesde: null });
    await expect(svc.guardarConfig(3, { activa: 'si' }, AHORA)).rejects.toMatchObject({ status: 400 });
    expect(prisma.empresa.update).not.toHaveBeenCalled();
  });

  it('devuelve el texto de fábrica y que no hay envío automático por WhatsApp', async () => {
    const { svc } = conEmpresa({ encuestaActiva: false, encuestaDesde: null });
    const c = await svc.config(3);
    expect(c).toMatchObject({ activa: false, whatsappConectado: false, mensajePropio: false });
    expect(c.mensaje).toBe(c.mensajePorDefecto);
  });
});

describe('listado y resumen', () => {
  it('siempre acotado a la empresa del usuario, con sus filtros', async () => {
    const { svc, prisma } = armar();
    await svc.listar(3, { desde: '2026-12-01', hasta: '2026-12-10', vendedorId: '5', estado: 'RESPONDIDA', page: '2', limit: '500' });
    const args = prisma.encuestaVenta.findMany.mock.calls[0][0];
    expect(args.where).toMatchObject({ empresaId: 3, vendedorId: 5, respondidaEn: { not: null } });
    expect(args.where.creadoEn.gte.toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(args.take).toBe(100);
    expect(args.skip).toBe(100);
  });

  it('notaMax filtra por cualquiera de las dos notas', async () => {
    const { svc, prisma } = armar();
    await svc.listar(3, { notaMax: '2' });
    expect(prisma.encuestaVenta.findMany.mock.calls[0][0].where).toMatchObject({
      empresaId: 3,
      respondidaEn: { not: null },
      OR: [{ notaAsesor: { lte: 2 } }, { notaExperiencia: { lte: 2 } }],
    });
  });

  it('la fila del listado trae la referencia y no el token ni el teléfono', async () => {
    const { svc, prisma } = armar();
    prisma.encuestaVenta.count.mockResolvedValue(1);
    prisma.encuestaVenta.findMany.mockResolvedValue([
      {
        id: 9, comprobanteId: 50, clienteNombre: 'Luis', vendedorId: 5, vendedorNombre: 'Juan', envioEstado: 'ENVIADA',
        enviadaEn: AHORA, notaAsesor: 5, notaExperiencia: 4, comentario: 'ok', respondidaEn: AHORA, creadoEn: AHORA,
        comprobante: { serie: 'B001', correlativo: 3, fechaEmision: AHORA },
      },
    ]);
    const r = await svc.listar(3, {});
    expect(r).toMatchObject({ total: 1, page: 1, totalPages: 1 });
    expect(r.data[0]).toMatchObject({ id: 9, referencia: 'B001-00000003', cliente: 'Luis', vendedor: 'Juan', notaAsesor: 5 });
    expect(r.data[0]).not.toHaveProperty('token');
    expect(r.data[0]).not.toHaveProperty('telefono');
    expect(prisma.encuestaVenta.findMany.mock.calls[0][0].select.token).toBeUndefined();
  });

  it('el resumen filtra por rango y sede', async () => {
    const { svc, prisma } = armar();
    const r = await svc.resumen(3, { desde: '2026-12-01', sedeId: '2' });
    expect(prisma.encuestaVenta.findMany.mock.calls[0][0].where).toMatchObject({ empresaId: 3, sedeId: 2 });
    expect(r.enviadas).toBe(0);
  });

  it('exporta dos hojas en Excel: por asesor y detalle', async () => {
    const { svc, prisma } = armar();
    prisma.empresa.findUnique.mockResolvedValue({ razonSocial: 'PF SAC', nombreComercial: 'PF', ruc: '20123456789' });
    const archivo = await svc.exportar(3, { desde: '2026-12-01' }, 'xlsx');
    expect(archivo.extension).toBe('xlsx');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const XLSX = require('xlsx-js-style');
    const wb = XLSX.read(archivo.buffer, { type: 'buffer' });
    expect(wb.SheetNames).toEqual(['Por asesor', 'Detalle']);
  });
});

describe('controlador de administración', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { EncuestasController } = require('./encuestas.controller');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { ROLES_KEY } = require('../common/decorators/roles.decorator');

  it('todo el controlador es solo para administradores', () => {
    expect(Reflect.getMetadata(ROLES_KEY, EncuestasController)).toEqual(['ADMIN_EMPRESA', 'ADMIN_SISTEMA']);
  });

  it('sin empresa en la sesión no consulta nada (un `empresaId` vacío no filtraría)', () => {
    const svc: any = { listar: jest.fn(), enlace: jest.fn(), resumen: jest.fn(), config: jest.fn() };
    const ctrl = new EncuestasController(svc);
    for (const user of [{ rol: 'ADMIN_SISTEMA' }, { rol: 'ADMIN_SISTEMA', empresaId: null }, { empresaId: 'x' }]) {
      expect(() => ctrl.listar(user, {})).toThrow('no pertenece a una empresa');
      expect(() => ctrl.enlace(user, 5)).toThrow('no pertenece a una empresa');
      expect(() => ctrl.resumen(user, {})).toThrow('no pertenece a una empresa');
      expect(() => ctrl.config(user)).toThrow('no pertenece a una empresa');
    }
    expect(svc.listar).not.toHaveBeenCalled();
    expect(svc.enlace).not.toHaveBeenCalled();
  });

  it('usa la empresa del usuario, nunca una del request', () => {
    const svc: any = { listar: jest.fn().mockReturnValue('ok'), enlace: jest.fn() };
    const ctrl = new EncuestasController(svc);
    ctrl.listar({ empresaId: 3 }, { empresaId: 99 } as never);
    expect(svc.listar.mock.calls[0][0]).toBe(3);
    ctrl.enlace({ empresaId: 3 }, 50);
    expect(svc.enlace).toHaveBeenCalledWith(50, 3);
  });
});
