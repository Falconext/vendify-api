/**
 * Los exportes no amplían lo que cada usuario puede listar.
 *
 * Fase 4 · reportes agregó filtros de pantalla (búsqueda, NV/NP, sin
 * convertir) y el exporte por ids del panel de ventas. Acá se protege que
 * nada de eso se salte el candado de sede y de vendedor: se prueban los
 * controladores reales con un servicio espía, y el `where` real del servicio.
 */
jest.mock('archiver', () => jest.fn());

import { ComprobanteController } from './comprobante.controller';
import { ComprobanteService } from './comprobante.service';
import { PEDIDOS_SIN_CONVERTIR } from './filtros-listado';

const admin = { id: 1, rol: 'ADMIN_EMPRESA', empresaId: 9, sedeId: 5 };
const cajera = { id: 11, rol: 'USUARIO_EMPRESA', empresaId: 9, sedeId: 5, convertirEnSupervisor: false };

const respuesta = () => ({ setHeader: jest.fn(), end: jest.fn(), send: jest.fn() }) as any;
const archivo = { buffer: Buffer.from('x'), filename: 'x.xlsx', contentType: 'x' };

describe('POST comprobante/exportar-resumen (ids del panel de ventas)', () => {
  const montar = () => {
    const exportarResumenComprobantes = jest.fn().mockResolvedValue(archivo);
    const ctrl = new ComprobanteController({ exportarResumenComprobantes } as any, {} as any, {} as any, {} as any);
    return { ctrl, exportarResumenComprobantes };
  };

  it('la cajera exporta con SU usuario y SU sede aunque pida otros', async () => {
    const { ctrl, exportarResumenComprobantes } = montar();
    await (ctrl as any).exportarResumenPorIds(
      cajera,
      { ids: [3, 4], usuarioId: 99, sedeId: 77, formato: 'pdf', columnas: 'saldo', descripcionFiltros: 'Pestaña: Por cobrar' },
      respuesta(),
    );
    expect(exportarResumenComprobantes).toHaveBeenCalledWith(
      expect.objectContaining({ empresaId: 9, usuarioId: 11, sedeId: 5, ids: [3, 4], formato: 'pdf', columnas: 'saldo', tipoComprobante: 'TODOS', descripcionFiltros: 'Pestaña: Por cobrar' }),
    );
  });

  it('el admin puede elegir sede y vendedor', async () => {
    const { ctrl, exportarResumenComprobantes } = montar();
    await (ctrl as any).exportarResumenPorIds(admin, { ids: '3,4', usuarioId: 11, sedeId: 7 }, respuesta());
    expect(exportarResumenComprobantes).toHaveBeenCalledWith(
      expect.objectContaining({ usuarioId: 11, sedeId: 7, ids: [3, 4], formato: 'excel' }),
    );
  });

  it('sin ids válidos no exporta nada (no cae en "todo el rango")', async () => {
    const { ctrl, exportarResumenComprobantes } = montar();
    await expect((ctrl as any).exportarResumenPorIds(cajera, { ids: ['x', -1] }, respuesta())).rejects.toThrow(
      'No hay ventas para exportar',
    );
    await expect((ctrl as any).exportarResumenPorIds(cajera, {}, respuesta())).rejects.toThrow();
    expect(exportarResumenComprobantes).not.toHaveBeenCalled();
  });
});

describe('GET comprobante/exportar-resumen y cuentas-por-cobrar/exportar', () => {
  it('el exporte del listado lleva los filtros de pantalla y el alcance de la cajera', async () => {
    const exportarResumenComprobantes = jest.fn().mockResolvedValue(archivo);
    const ctrl = new ComprobanteController({ exportarResumenComprobantes } as any, {} as any, {} as any, {} as any);
    await (ctrl as any).exportarResumen(
      cajera,
      { tipoComprobante: 'INFORMAL', search: 'ana', tipoDoc: 'NP', sinConvertir: 'true', usuarioId: 99, sedeId: 77, formato: 'xlsx' },
      respuesta(),
    );
    expect(exportarResumenComprobantes).toHaveBeenCalledWith(
      expect.objectContaining({ usuarioId: 11, sedeId: 5, search: 'ana', tipoDoc: 'NP', sinConvertir: 'true', formato: 'excel' }),
    );
  });

  it('cuentas por cobrar: mismo alcance que el listado; cliente y vencimiento van aparte', async () => {
    const exportarCuentasPorCobrar = jest.fn().mockResolvedValue({ buffer: Buffer.from('x'), mime: 'x', extension: 'pdf' });
    const ctrl = new ComprobanteController({ exportarCuentasPorCobrar } as any, {} as any, {} as any, {} as any);
    const res = respuesta();
    await (ctrl as any).exportarCuentasPorCobrar(cajera, res, 'pdf', 'ana', undefined, undefined, 'PAGO_PARCIAL', '77', '6', 'VENCIDO');
    expect(exportarCuentasPorCobrar).toHaveBeenCalledWith(
      expect.objectContaining({ empresaId: 9, usuarioId: 11, sedeId: 5, search: 'ana', estadoPago: 'PAGO_PARCIAL' }),
      { clienteId: 6, vencimiento: 'VENCIDO' },
      'pdf',
    );
    expect(res.setHeader).toHaveBeenCalledWith('Content-Disposition', expect.stringMatching(/^attachment; filename="cuentas_por_cobrar_\d{4}-\d{2}-\d{2}\.pdf"$/));
  });
});

describe('where del exporte (construirWhereComprobantesMasivo)', () => {
  const where = async (params: any, esPrincipal = false) => {
    const service = Object.create(ComprobanteService.prototype) as any;
    service.prisma = { sede: { findFirst: jest.fn().mockResolvedValue(esPrincipal ? { id: params.sedeId } : null) } };
    return service.construirWhereComprobantesMasivo({ empresaId: 9, tipoComprobante: 'INFORMAL', ...params });
  };
  const DEL_USUARIO = { OR: [{ usuarioId: 11 }, { vendedorCampoId: 11 }] };

  it('la búsqueda se suma al candado del vendedor, no lo reemplaza', async () => {
    const w = await where({ usuarioId: 11, sedeId: 5, search: 'ana' });
    expect(w.empresaId).toBe(9);
    expect(w.sedeId).toBe(5);
    expect(w.AND[0]).toEqual(DEL_USUARIO);
    expect(w.AND[1].OR).toContainEqual({ cliente: { nombre: { contains: 'ana', mode: 'insensitive' } } });
    // La búsqueda no queda como OR suelto del where (pisaría el de la sede principal).
    expect(w.OR).toBeUndefined();
  });

  it('en la sede principal conviven el OR de la sede y la búsqueda', async () => {
    const w = await where({ usuarioId: 11, sedeId: 5, search: 'ana' }, true);
    expect(w.OR).toEqual([{ sedeId: 5 }, { sedeId: null }]);
    expect(w.AND).toHaveLength(2);
  });

  it('los ids acotan pero NO quitan sede, vendedor ni tipos', async () => {
    const w = await where({ usuarioId: 11, sedeId: 5, ids: [3, 4, 4, 'x'], search: 'se ignora', fechaInicio: '2026-11-01', fechaFin: '2026-11-02' });
    expect(w.id).toEqual({ in: [3, 4] });
    expect(w.sedeId).toBe(5);
    expect(w.AND).toEqual([DEL_USUARIO]);
    expect(w.tipoDoc).toEqual({ in: ['TICKET', 'NV', 'RH', 'CP', 'NP', 'OT'] });
    // Con ids el rango no aplica (son las filas que se ven).
    expect(w.fechaEmision).toBeUndefined();
  });

  it('filtro NV / NP y "pedidos sin convertir"', async () => {
    expect((await where({ tipoDoc: 'NV' })).tipoDoc).toEqual({ in: ['NV'] });
    const w = await where({ tipoDoc: 'NP', sinConvertir: 'true' });
    expect(w.tipoDoc).toEqual({ in: ['NP'] });
    expect(w.AND).toEqual([PEDIDOS_SIN_CONVERTIR]);
    // Sin filtros de pantalla ni vendedor, el where queda como siempre (sin AND).
    expect((await where({})).AND).toBeUndefined();
  });

  it('un tipo que no es de la lista se rechaza (no se puede pedir una factura por el exporte de notas)', async () => {
    await expect(where({ tipoDoc: '01' })).rejects.toThrow('El tipo de documento debe ser uno de');
  });

  it('formales: "pendientes en SUNAT" manda sobre el estado elegido, como en la lista', async () => {
    const w = await where({ tipoComprobante: 'FORMAL', estado: 'EMITIDO', soloPendientesSunat: 'true' });
    expect(w.estadoEnvioSunat).toBeUndefined();
    expect(w.AND).toEqual([{ estadoEnvioSunat: { in: ['PENDIENTE', 'FALLIDO_ENVIO', 'RECHAZADO'] } }]);
    expect((await where({ tipoComprobante: 'FORMAL', estado: 'EMITIDO' })).estadoEnvioSunat).toBe('EMITIDO');
  });
});
