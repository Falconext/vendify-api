import { Logger } from '@nestjs/common';
import { OperacionesMovilService } from './operaciones-movil.service';

/**
 * El sync offline (POST /sync/operaciones) pasa la venta por los mismos
 * permisos del cajero que POST /comprobante/informal: sede donde no vende y
 * "No permitir dar descuentos".
 */

beforeAll(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

const SEDE_TOKEN = 3;
const SEDE_VENTA = 5;

function armar() {
  const previas = new Map<string, any>();
  const db: any = {
    empresa: {
      findUnique: jest.fn().mockResolvedValue({ offlineHabilitado: true }),
    },
    dispositivoMovil: { upsert: jest.fn().mockResolvedValue({}) },
    operacionSync: {
      findUnique: jest.fn(async ({ where }: any) => previas.get(where.uuid) ?? null),
      upsert: jest.fn(async ({ where, create, update }: any) => {
        const fila = previas.get(where.uuid);
        previas.set(where.uuid, fila ? { ...fila, ...update } : create);
        return {};
      }),
    },
    sede: {
      findFirst: jest.fn(async ({ where }: any) => ({ id: where.id })),
    },
    usuarioSede: { findFirst: jest.fn().mockResolvedValue({ id: 1 }) },
    comprobante: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  let correlativo = 0;
  const comprobantes = {
    crearInformal: jest.fn(async () => ({
      id: 900 + ++correlativo,
      serie: 'NV01',
      correlativo,
      tipoDoc: 'NV',
      estadoEnvioSunat: 'NO_APLICA',
    })),
  };
  const notificaciones = {
    notificarAdminsEmpresa: jest.fn().mockResolvedValue(undefined),
  };
  const svc = new OperacionesMovilService(
    db,
    comprobantes as any,
    {} as any,
    notificaciones as any,
  );
  return { db, svc, comprobantes, notificaciones, previas };
}

const cajero = {
  id: 11,
  empresaId: 7,
  rol: 'USUARIO_EMPRESA',
  sedeId: SEDE_TOKEN,
  bloquearDescuentos: false,
  sedesSinVenta: [] as number[],
};

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

const venta = (
  detalle: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) => ({
  uuid: uuid(),
  tipo: 'VENTA_INFORMAL' as const,
  realizadoEn: new Date().toISOString(),
  sedeId: SEDE_VENTA,
  payload: {
    tipoDoc: 'NV',
    tipoOperacionId: 1,
    fechaEmision: new Date().toISOString(),
    formaPagoTipo: 'CONTADO',
    formaPagoMoneda: 'PEN',
    tipoMoneda: 'PEN',
    leyenda: 'SON DIEZ CON 00/100 SOLES',
    clienteName: 'CLIENTES VARIOS',
    medioPago: 'EFECTIVO',
    detalles: [
      {
        productoId: 1,
        descripcion: 'POLO',
        cantidad: 1,
        unidadMedida: 'NIU',
        tipoAfectacionIGV: '10',
        ...detalle,
      },
    ],
    ...extra,
  },
});

const linea = (precio: number) => ({
  nuevoValorUnitario: precio,
  precioUnitarioOriginal: precio,
});

const lote = (...operaciones: any[]) => ({
  dispositivoId: 'tel-1',
  operaciones,
});

describe('sync offline: permisos de venta del cajero', () => {
  it('una venta de una sede a la que ya no tiene acceso no tumba el lote', async () => {
    const { db, svc, comprobantes, previas } = armar();
    db.usuarioSede.findFirst.mockResolvedValueOnce(null);
    const ajena = venta(linea(10));
    const buena = venta(linea(10));
    const r = await svc.procesar(cajero, lote(ajena, buena) as any);
    expect(r.resultados[0]).toMatchObject({
      estado: 'ERROR',
      codigo: 'RECHAZADA',
    });
    expect(r.resultados[1].estado).toBe('OK');
    expect(comprobantes.crearInformal).toHaveBeenCalledTimes(1);
    expect(previas.get(ajena.uuid)).toMatchObject({ estado: 'ERROR' });
  });

  it('sin restricciones: se registra', async () => {
    const { svc, comprobantes } = armar();
    const r = await svc.procesar(cajero, lote(venta(linea(10))) as any);
    expect(r.resultados[0].estado).toBe('OK');
    expect(comprobantes.crearInformal).toHaveBeenCalledTimes(1);
  });

  it('descuento por línea con bloquearDescuentos: no crea el comprobante, queda RECHAZADA con motivo y avisa al admin', async () => {
    const { svc, comprobantes, notificaciones, previas } = armar();
    const op = venta({
      nuevoValorUnitario: 8,
      precioUnitarioOriginal: 10,
      descuento: 20,
    });
    const r = await svc.procesar(
      { ...cajero, bloquearDescuentos: true },
      lote(op) as any,
    );
    expect(r.resultados[0]).toMatchObject({
      uuid: op.uuid,
      estado: 'ERROR',
      codigo: 'RECHAZADA',
      motivo: 'DESCUENTO_BLOQUEADO',
    });
    expect(comprobantes.crearInformal).not.toHaveBeenCalled();
    expect(previas.get(op.uuid)).toMatchObject({ estado: 'ERROR' });
    await new Promise((res) => setImmediate(res));
    expect(notificaciones.notificarAdminsEmpresa).toHaveBeenCalledWith(
      expect.objectContaining({
        empresaId: 7,
        titulo: 'Venta sin conexión rechazada',
      }),
    );
  });

  it('descuento global con bloquearDescuentos: DESCUENTO_BLOQUEADO', async () => {
    const { svc } = armar();
    const r = await svc.procesar(
      { ...cajero, bloquearDescuentos: true },
      lote(venta(linea(10), { montoDescuentoGlobal: 3 })) as any,
    );
    expect(r.resultados[0].motivo).toBe('DESCUENTO_BLOQUEADO');
  });

  it('el admin da descuentos sin conexión', async () => {
    const { svc } = armar();
    const r = await svc.procesar(
      { ...cajero, rol: 'ADMIN_EMPRESA', bloquearDescuentos: true },
      lote(venta(linea(10), { montoDescuentoGlobal: 3 })) as any,
    );
    expect(r.resultados[0].estado).toBe('OK');
  });

  it('lote mixto: la inválida no frena a las demás', async () => {
    const { svc, comprobantes } = armar();
    const r = await svc.procesar(
      { ...cajero, bloquearDescuentos: true },
      lote(
        venta(linea(10)),
        venta(linea(10), { descuento: 5 }),
        venta(linea(11)),
      ) as any,
    );
    expect(r.resultados.map((x) => x.estado)).toEqual(['OK', 'ERROR', 'OK']);
    expect(comprobantes.crearInformal).toHaveBeenCalledTimes(2);
  });

  it('reintento idempotente: la OK no se duplica; la rechazada se vuelve a juzgar sin re-avisar', async () => {
    const { svc, comprobantes, notificaciones } = armar();
    const sinDescuentos = { ...cajero, bloquearDescuentos: true };
    const buena = venta(linea(10));
    const mala = venta(linea(10), { descuento: 5 });
    await svc.procesar(sinDescuentos, lote(buena, mala) as any);
    await new Promise((res) => setImmediate(res));

    const r = await svc.procesar(sinDescuentos, lote(buena, mala) as any);
    await new Promise((res) => setImmediate(res));
    expect(r.resultados[0]).toMatchObject({ estado: 'OK', duplicado: true });
    expect(r.resultados[1]).toMatchObject({
      estado: 'ERROR',
      motivo: 'DESCUENTO_BLOQUEADO',
    });
    expect(comprobantes.crearInformal).toHaveBeenCalledTimes(1);
    expect(notificaciones.notificarAdminsEmpresa).toHaveBeenCalledTimes(1);
  });

  it('si el admin le habilita el permiso, el reintento entra', async () => {
    const { svc, comprobantes } = armar();
    const mala = venta(linea(10), { descuento: 5 });
    await svc.procesar({ ...cajero, bloquearDescuentos: true }, lote(mala) as any);
    const r = await svc.procesar(cajero, lote(mala) as any);
    expect(r.resultados[0].estado).toBe('OK');
    expect(comprobantes.crearInformal).toHaveBeenCalledTimes(1);
  });

  it('sede donde el cajero no vende: SEDE_SIN_VENTA (la de la venta, no la del token)', async () => {
    const { svc, comprobantes } = armar();
    const r = await svc.procesar(
      { ...cajero, sedesSinVenta: [SEDE_VENTA] },
      lote(venta(linea(10))) as any,
    );
    expect(r.resultados[0]).toMatchObject({
      codigo: 'RECHAZADA',
      motivo: 'SEDE_SIN_VENTA',
    });
    expect(comprobantes.crearInformal).not.toHaveBeenCalled();
  });
});
