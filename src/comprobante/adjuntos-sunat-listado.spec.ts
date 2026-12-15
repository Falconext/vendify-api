/**
 * El listado devolvía el XML, la respuesta del CDR y el ZIP del CDR en cada
 * fila (~24 KB por comprobante). Con `sinAdjuntos` devuelve solo lo que la
 * pantalla mira: si existen y qué respondió SUNAT.
 */
jest.mock('archiver', () => () => ({
  append: () => undefined,
  finalize: () => undefined,
  pipe: () => undefined,
}));

import { ComprobanteService } from './comprobante.service';
import {
  leerAdjuntosSunat,
  pideSinAdjuntos,
  resumenAdjuntos,
} from './adjuntos-sunat-listado';

const CDR_ACEPTADO = JSON.stringify({
  success: true,
  state_label: 'aceptado',
  code: '0',
  message: 'La Boleta numero B0A1-00006158, ha sido aceptada',
  cdr: 'PD94bWwgdmVyc2lvbj0iMS4wIj8+'.repeat(50),
  estado: 200,
});

describe('resumenAdjuntos', () => {
  it('lee código y estado como lo hacía la pantalla', () => {
    expect(
      resumenAdjuntos({ sunatXml: '<Invoice/>', sunatCdrZip: 'UEsDB', sunatCdrResponse: CDR_ACEPTADO }),
    ).toEqual({ tieneXml: true, tieneCdr: true, sunatCode: '0', sunatCdrEstado: 'aceptado' });
  });

  it('sin state_label usa estado; un null de JSON es ausente', () => {
    const r = resumenAdjuntos({
      sunatCdrResponse: JSON.stringify({ code: null, state_label: null, estado: 1033 }),
    });
    expect(r).toEqual({ tieneXml: false, tieneCdr: false, sunatCode: null, sunatCdrEstado: '1033' });
  });

  it('respuesta de otro proveedor, doblemente codificada o rota: sin código', () => {
    const sinCodigo = { tieneXml: true, tieneCdr: false, sunatCode: null, sunatCdrEstado: null };
    expect(resumenAdjuntos({ sunatXml: 'x', sunatCdrResponse: '{"status":"ACEPTADO"}' })).toEqual(sinCodigo);
    expect(resumenAdjuntos({ sunatXml: 'x', sunatCdrResponse: JSON.stringify('{"code":"0"}') })).toEqual(sinCodigo);
    expect(resumenAdjuntos({ sunatXml: 'x', sunatCdrResponse: '{roto' })).toEqual(sinCodigo);
    expect(resumenAdjuntos({ sunatXml: 'x', sunatCdrResponse: null })).toEqual(sinCodigo);
  });

  it('pideSinAdjuntos', () => {
    expect(pideSinAdjuntos('true')).toBe(true);
    expect(pideSinAdjuntos(true)).toBe(true);
    expect(pideSinAdjuntos('1')).toBe(true);
    expect(pideSinAdjuntos(undefined)).toBe(false);
    expect(pideSinAdjuntos('false')).toBe(false);
  });
});

describe('leerAdjuntosSunat', () => {
  const previo = process.env.DATABASE_URL;
  afterEach(() => {
    if (previo === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previo;
  });
  const fila = { id: 7, sunatXml: '<Invoice/>', sunatCdrZip: null, sunatCdrResponse: CDR_ACEPTADO };

  it('en Postgres lo resuelve la base y no trae las columnas', async () => {
    process.env.DATABASE_URL = 'postgresql://x/y';
    const prisma = {
      $queryRaw: jest.fn(async () => [
        { id: 7, tieneXml: true, tieneCdr: true, sunatCode: '0', sunatCdrEstado: 'aceptado' },
      ]),
      comprobante: { findMany: jest.fn() },
    };
    const mapa = await leerAdjuntosSunat(prisma, [7]);
    expect(mapa.get(7)).toEqual({ tieneXml: true, tieneCdr: true, sunatCode: '0', sunatCdrEstado: 'aceptado' });
    expect(prisma.comprobante.findMany).not.toHaveBeenCalled();
    // Los ids van como parámetros, no pegados al texto.
    const [textos, ...valores] = (prisma.$queryRaw.mock.calls[0] as any[]);
    expect(textos.join('?')).toContain('"sunatCdrResponse"');
    expect(JSON.stringify(valores)).toContain('7');
  });

  it('si la consulta falla, o en el escritorio (SQLite), lee por Prisma', async () => {
    for (const url of ['postgresql://x/y', 'file:./dev.db']) {
      process.env.DATABASE_URL = url;
      const prisma = {
        $queryRaw: jest.fn(async () => {
          throw new Error('boom');
        }),
        comprobante: { findMany: jest.fn(async () => [fila]) },
      };
      const mapa = await leerAdjuntosSunat(prisma, [7]);
      expect(mapa.get(7)).toEqual({ tieneXml: true, tieneCdr: false, sunatCode: '0', sunatCdrEstado: 'aceptado' });
      expect(prisma.comprobante.findMany.mock.calls[0][0].select).toEqual({
        id: true, sunatXml: true, sunatCdrResponse: true, sunatCdrZip: true,
      });
    }
  });

  it('sin ids no consulta', async () => {
    const prisma = { $queryRaw: jest.fn(), comprobante: { findMany: jest.fn() } };
    expect((await leerAdjuntosSunat(prisma, [])).size).toBe(0);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('listar con sinAdjuntos', () => {
  const previo = process.env.DATABASE_URL;
  beforeEach(() => {
    process.env.DATABASE_URL = 'file:./dev.db';
  });
  afterEach(() => {
    if (previo === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previo;
  });

  const boleta = {
    id: 7, tipoDoc: '03', serie: 'B0A1', correlativo: 6158, estadoEnvioSunat: 'EMITIDO',
    mtoImpVenta: 118, saldo: 0, detalles: [],
    sunatXml: '<Invoice/>', sunatCdrZip: 'UEsDB', sunatCdrResponse: CDR_ACEPTADO,
  };
  const nota = { id: 8, tipoDoc: 'NV', serie: 'NV01', correlativo: 1, estadoEnvioSunat: 'NO_APLICA', mtoImpVenta: 10, saldo: 0, detalles: [] };
  const CAMPOS = ['sunatXml', 'sunatCdrResponse', 'sunatCdrZip'];

  function armar() {
    const svc: any = Object.create(ComprobanteService.prototype);
    svc.logger = { warn: jest.fn(), error: jest.fn(), log: jest.fn() };
    const findMany = jest.fn(async (args: any) => {
      // Listado principal.
      if (args.include) {
        return [boleta, nota].map((f: any) => {
          const copia = { ...f };
          for (const c of Object.keys(args.omit ?? {})) delete copia[c];
          return copia;
        });
      }
      // Lectura de adjuntos (escritorio).
      if (args.select?.sunatCdrResponse) return [boleta].filter((f) => args.where.id.in.includes(f.id));
      return [];
    });
    svc.prisma = {
      comprobante: { findMany, count: jest.fn(async () => 2) },
      comprobanteOrigenExtra: { findMany: jest.fn(async () => []) },
      leadPedidoBorrador: { findMany: jest.fn(async () => []) },
      producto: { findMany: jest.fn(async () => []) },
      $queryRaw: jest.fn(),
    };
    svc.s3Service = { getSignedGetUrl: jest.fn() };
    return { svc, findMany };
  }

  it('no devuelve XML ni CDR y dice si existen y el código de SUNAT', async () => {
    const { svc, findMany } = armar();
    const r = await svc.listar({ empresaId: 1, tipoComprobante: 'TODOS', sinAdjuntos: 'true' });
    expect(findMany.mock.calls[0][0].omit).toEqual({ sunatXml: true, sunatCdrResponse: true, sunatCdrZip: true });
    const [b, n] = r.comprobantes;
    for (const c of CAMPOS) {
      expect(b).not.toHaveProperty(c);
      expect(n).not.toHaveProperty(c);
    }
    expect(b).toMatchObject({ id: 7, tieneXml: true, tieneCdr: true, sunatCode: '0', sunatCdrEstado: 'aceptado' });
    // Una nota de venta no va a SUNAT: ni se consulta.
    expect(n).toMatchObject({ id: 8, tieneXml: false, tieneCdr: false, sunatCode: null, sunatCdrEstado: null });
    expect(findMany.mock.calls.find(([a]: any[]) => a.select?.sunatCdrResponse)![0].where.id.in).toEqual([7]);
    // La respuesta completa pesa menos que un solo CDR.
    expect(JSON.stringify(r).length).toBeLessThan(CDR_ACEPTADO.length);
  });

  it('sin el parámetro responde como siempre (la app móvil baja XML y CDR del listado)', async () => {
    const { svc, findMany } = armar();
    const r = await svc.listar({ empresaId: 1, tipoComprobante: 'TODOS' });
    expect(findMany.mock.calls[0][0]).not.toHaveProperty('omit');
    expect(r.comprobantes[0]).toMatchObject({ sunatXml: '<Invoice/>', sunatCdrZip: 'UEsDB', sunatCdrResponse: CDR_ACEPTADO });
    expect(r.comprobantes[0]).not.toHaveProperty('tieneXml');
  });
});
