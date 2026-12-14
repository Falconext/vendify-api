/**
 * Nota de pedido → Nota de venta (PUNTO FERRETERO, 27-11).
 *
 * El asesor levanta el pedido sin tocar el inventario y coordina el envío;
 * administración lo convierte en Nota de venta. Lo que se protege:
 *
 *  1. El pedido se acepta como origen, con las mismas reglas de la OT: no se
 *     convierte anulado ni dos veces, y lo que ya cobró no se cobra de nuevo.
 *  2. El stock se mide por lo que SIGUE fuera: un pedido cuya guía se dio de
 *     baja ya devolvió, y la nota tiene que descontar.
 *  3. La venta sigue siendo del asesor aunque la convierta otra persona.
 *  4. El envío coordinado en el pedido pasa a la nota, no se duplica.
 *  5. El asesor edita y abre lo suyo; con "Solo notas de pedido", la nota de
 *     venta ya generada no la cambia.
 */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ComprobanteService } from './comprobante.service';
import { mudarDespachoDelPedido, vendedorHeredadoDelPedido } from './pedido-a-nota-venta';
import { fecharPagosEdicion } from './pagos-edicion';
import {
  exigirPedidoPropio,
  exigirPuedeEditarNota,
  exigirPuedeVerComprobante,
} from '../common/utils/restricciones-vendedor';
import { esVentaDelUsuario, ventasDelUsuario } from '../common/utils/alcance-lectura';

const NP = {
  id: 501,
  tipoDoc: 'NP',
  serie: 'NP01',
  correlativo: 7,
  estadoPago: 'PENDIENTE_PAGO',
  estadoEnvioSunat: 'NO_APLICA',
  mtoImpVenta: 200,
  saldo: 200,
  usuarioId: 11,
  vendedorCampoId: null,
  vendedorCampoNombre: null,
  canalVenta: 'WHATSAPP',
  usuario: { nombre: 'Asesora Uno' },
};

/** Solo el bloque que valida y mide el origen, como en conversion-ot-a-nota.spec. */
const validarOrigen = async (opts: {
  origen?: any;
  tipoDocDestino?: string;
  derivado?: any;
  consolidadoEn?: any;
  /** Movimientos del pedido en el kardex. */
  movimientos?: { productoId: number; tipoMovimiento: string; cantidad: number }[];
  sumaPagos?: number | null;
  comisiones?: number;
}) => {
  const { origen = NP, tipoDocDestino = 'NV', movimientos = [], sumaPagos = 0, comisiones = 0 } = opts;
  const prisma = {
    comprobante: {
      findFirst: jest.fn(({ where }: any) =>
        Promise.resolve(where?.comprobanteOrigenId !== undefined ? (opts.derivado ?? null) : origen),
      ),
      findMany: jest.fn(() => Promise.resolve([])),
      findUnique: jest.fn(() => Promise.resolve({ serie: origen.serie, correlativo: origen.correlativo })),
    },
    comprobanteOrigenExtra: {
      findUnique: jest.fn(() => Promise.resolve(opts.consolidadoEn ?? null)),
    },
    movimientoKardex: {
      count: jest.fn(() => Promise.resolve(movimientos.filter((m) => m.tipoMovimiento === 'SALIDA').length)),
      // Dos consultas: las SALIDAs del pedido y, con `OR`, sus devoluciones.
      findMany: jest.fn(({ where }: any) =>
        Promise.resolve(
          movimientos.filter((m) => m.tipoMovimiento === (where?.OR ? 'INGRESO' : 'SALIDA')),
        ),
      ),
    },
    pago: { aggregate: jest.fn(() => Promise.resolve({ _sum: { monto: sumaPagos } })) },
    comisionVendedor: { count: jest.fn(() => Promise.resolve(comisiones)) },
  };
  const service = new (ComprobanteService as any)(prisma);
  return (service as any).validarOrigenDeConversion(origen?.id ?? 1, 70, tipoDocDestino);
};

describe('el pedido como origen de una nota de venta', () => {
  it('se acepta un pedido vigente', async () => {
    const r = await validarOrigen({});
    expect(r.ok).toBe(true);
    expect(r.origen.tipoDoc).toBe('NP');
  });

  it('solo hacia Nota de venta: la boleta sigue su propio camino', async () => {
    await expect(validarOrigen({ tipoDocDestino: 'TICKET' })).rejects.toThrow(
      'Una Nota de pedido solo puede convertirse así en Nota de venta.',
    );
  });

  it('no un pedido anulado', async () => {
    await expect(
      validarOrigen({ origen: { ...NP, estadoEnvioSunat: 'ANULADO' } }),
    ).rejects.toThrow('está anulada');
  });

  it('no un pedido que ya tiene su nota de venta', async () => {
    await expect(
      validarOrigen({ derivado: { serie: 'NV01', correlativo: 30 } }),
    ).rejects.toThrow('ya fue convertida a NV01-30');
  });

  it('no un pedido facturado junto con otras notas', async () => {
    await expect(
      validarOrigen({
        consolidadoEn: { formal: { serie: 'F001', correlativo: 9, estadoEnvioSunat: 'ACEPTADO' } },
      }),
    ).rejects.toThrow('ya fue convertida a F001-9');
  });

  it('sigue sin aceptar otros documentos (una nota de venta, un ticket)', async () => {
    for (const tipoDoc of ['NV', 'TICKET', 'COT']) {
      await expect(validarOrigen({ origen: { ...NP, tipoDoc } })).rejects.toThrow(
        BadRequestException,
      );
    }
  });
});

describe('qué arrastra el pedido', () => {
  it('sin movimientos: no descontó, la nota descuenta', async () => {
    expect((await validarOrigen({})).origenYaDescontoStock).toBe(false);
  });

  it('con la casilla del administrador o una guía: ya salió, la nota no descuenta', async () => {
    const r = await validarOrigen({
      movimientos: [{ productoId: 1, tipoMovimiento: 'SALIDA', cantidad: 3 }],
    });
    expect(r.origenYaDescontoStock).toBe(true);
  });

  it('guía dada de baja (salió y volvió): la nota tiene que descontar', async () => {
    const r = await validarOrigen({
      movimientos: [
        { productoId: 1, tipoMovimiento: 'SALIDA', cantidad: 3 },
        { productoId: 1, tipoMovimiento: 'INGRESO', cantidad: 3 },
      ],
    });
    expect(r.origenYaDescontoStock).toBe(false);
  });

  it('el adelanto del pedido viaja como ya cobrado', async () => {
    const r = await validarOrigen({
      origen: { ...NP, estadoPago: 'PAGO_PARCIAL', saldo: 150 },
      sumaPagos: 50,
    });
    expect(r.montoYaCobradoEnOrigen).toBe(50);
  });

  it('si el pedido ya generó comisión, la nota no la repite', async () => {
    expect((await validarOrigen({ comisiones: 1 })).origenYaGeneroComision).toBe(true);
  });
});

describe('a nombre de quién queda la nota', () => {
  const quien = { usuarioId: 99 };

  it('la convierte administración: queda a nombre del asesor que levantó el pedido', () => {
    expect(vendedorHeredadoDelPedido(NP, quien)).toEqual({ id: 11, nombre: 'Asesora Uno' });
  });

  it('el pedido ya tenía vendedor de campo: sigue siendo de él', () => {
    expect(
      vendedorHeredadoDelPedido(
        { ...NP, vendedorCampoId: 22, vendedorCampoNombre: 'Campo' },
        quien,
      ),
    ).toEqual({ id: 22, nombre: 'Campo' });
  });

  it('el POS mandó un vendedor: manda ese', () => {
    expect(vendedorHeredadoDelPedido(NP, { usuarioId: 99, vendedorCampoId: 33 })).toBeNull();
  });

  it('la convierte el mismo asesor: no hace falta marcar nada', () => {
    expect(vendedorHeredadoDelPedido(NP, { usuarioId: 11 })).toBeNull();
  });

  it('no aplica a la Orden de Trabajo, que conserva su comportamiento', () => {
    expect(vendedorHeredadoDelPedido({ ...NP, tipoDoc: 'OT' }, quien)).toBeNull();
    expect(vendedorHeredadoDelPedido(null, quien)).toBeNull();
  });
});

describe('el envío coordinado en el pedido', () => {
  const prismaCon = (propio: any, agrupado: any) => ({
    envioDespacho: {
      findUnique: jest.fn(() => Promise.resolve(propio)),
      update: jest.fn(() => Promise.resolve({})),
    },
    envioDespachoNota: {
      findUnique: jest.fn(() => Promise.resolve(agrupado)),
      update: jest.fn(() => Promise.resolve({})),
    },
  });

  it('pasa a la nota de venta (el mismo despacho, no una copia)', async () => {
    const prisma = prismaCon({ id: 77 }, null);
    expect(await mudarDespachoDelPedido(prisma, 501, 900)).toBe('despacho');
    expect(prisma.envioDespacho.update).toHaveBeenCalledWith({
      where: { id: 77 },
      data: { comprobanteId: 900 },
    });
    expect(prisma.envioDespachoNota.update).not.toHaveBeenCalled();
  });

  it('si viajaba en el paquete de otra nota, la que queda en el paquete es la venta', async () => {
    const prisma = prismaCon(null, { comprobanteId: 501 });
    expect(await mudarDespachoDelPedido(prisma, 501, 900)).toBe('agrupado');
    expect(prisma.envioDespachoNota.update).toHaveBeenCalledWith({
      where: { comprobanteId: 501 },
      data: { comprobanteId: 900 },
    });
  });

  it('sin envío no toca nada', async () => {
    const prisma = prismaCon(null, null);
    expect(await mudarDespachoDelPedido(prisma, 501, 900)).toBeNull();
    expect(prisma.envioDespacho.update).not.toHaveBeenCalled();
  });
});

describe('qué puede hacer el asesor con una nota', () => {
  const asesor = { id: 11, rol: 'USUARIO_EMPRESA' };
  const asesorSoloPedidos = { ...asesor, soloNotasPedido: true };
  // Sin "Solo notas de pedido" el vendedor trabaja con las ventas de su sede.
  const vendedorDeSede = { id: 12, rol: 'USUARIO_EMPRESA' };
  const admin = { id: 1, rol: 'ADMIN_EMPRESA' };
  const suPedido = { tipoDoc: 'NP', usuarioId: 11, vendedorCampoId: null };
  const pedidoAjeno = { tipoDoc: 'NP', usuarioId: 13, vendedorCampoId: null };
  /** La nota de venta que administración generó desde su pedido. */
  const suNotaDeVenta = {
    tipoDoc: 'NV',
    usuarioId: 1,
    vendedorCampoId: 11,
    comprobanteOrigen: { usuarioId: 11, vendedorCampoId: null },
  };

  it('edita su pedido', () => {
    expect(() => exigirPuedeEditarNota(asesor, suPedido)).not.toThrow();
    expect(() => exigirPuedeEditarNota(asesorSoloPedidos, suPedido)).not.toThrow();
  });

  it('con "Solo notas de pedido" no edita el pedido de otro asesor', () => {
    expect(() => exigirPuedeEditarNota(asesorSoloPedidos, pedidoAjeno)).toThrow(ForbiddenException);
    expect(() => exigirPuedeEditarNota(asesorSoloPedidos, pedidoAjeno)).toThrow('de otro vendedor');
  });

  it('con "Solo notas de pedido" no edita la nota de venta ya generada, aunque sea suya', () => {
    expect(() => exigirPuedeEditarNota(asesorSoloPedidos, suNotaDeVenta)).toThrow(
      'solo puede editar sus notas de pedido',
    );
  });

  it('sin esa marca, el vendedor sigue editando sus notas de venta', () => {
    expect(() => exigirPuedeEditarNota(asesor, suNotaDeVenta)).not.toThrow();
    expect(() =>
      exigirPuedeEditarNota(asesor, { tipoDoc: 'NV', usuarioId: 11, vendedorCampoId: null }),
    ).not.toThrow();
  });

  it('el vendedor sin la marca y el administrador no se limitan', () => {
    expect(() => exigirPuedeEditarNota(vendedorDeSede, pedidoAjeno)).not.toThrow();
    expect(() => exigirPuedeEditarNota(admin, pedidoAjeno)).not.toThrow();
    expect(() => exigirPuedeEditarNota(admin, suNotaDeVenta)).not.toThrow();
  });

  it('convierte en nota de venta solo sus propios pedidos', () => {
    expect(() => exigirPedidoPropio(asesorSoloPedidos, suPedido)).not.toThrow();
    expect(() => exigirPedidoPropio(asesorSoloPedidos, pedidoAjeno)).toThrow(ForbiddenException);
    expect(() => exigirPedidoPropio(admin, pedidoAjeno)).not.toThrow();
    expect(() => exigirPedidoPropio(vendedorDeSede, pedidoAjeno)).not.toThrow();
  });

  it('el asesor de solo pedidos abre lo suyo y lo que salió de su pedido', () => {
    expect(() => exigirPuedeVerComprobante(asesorSoloPedidos, suPedido)).not.toThrow();
    expect(() => exigirPuedeVerComprobante(asesorSoloPedidos, suNotaDeVenta)).not.toThrow();
    // La boleta que administración emitió desde su pedido, sin vendedor marcado.
    expect(() =>
      exigirPuedeVerComprobante(asesorSoloPedidos, {
        tipoDoc: '03',
        usuarioId: 1,
        vendedorCampoId: null,
        comprobanteOrigen: { usuarioId: 11, vendedorCampoId: null },
      }),
    ).not.toThrow();
    expect(() =>
      exigirPuedeVerComprobante(asesorSoloPedidos, { tipoDoc: 'COT', usuarioId: 13 }),
    ).not.toThrow();
  });

  it('no abre el pedido de otro asesor', () => {
    expect(() => exigirPuedeVerComprobante(asesorSoloPedidos, pedidoAjeno)).toThrow(
      ForbiddenException,
    );
  });

  it('el detalle no cambia para los demás usuarios', () => {
    expect(() => exigirPuedeVerComprobante(asesor, pedidoAjeno)).not.toThrow();
    expect(() => exigirPuedeVerComprobante(admin, pedidoAjeno)).not.toThrow();
  });
});

describe('qué ventas son del usuario', () => {
  it('las que emitió y las que están a su nombre', () => {
    expect(esVentaDelUsuario({ usuarioId: 11, vendedorCampoId: null }, 11)).toBe(true);
    expect(esVentaDelUsuario({ usuarioId: 1, vendedorCampoId: 11 }, 11)).toBe(true);
    expect(esVentaDelUsuario({ usuarioId: 1, vendedorCampoId: 12 }, 11)).toBe(false);
    expect(esVentaDelUsuario({ usuarioId: null, vendedorCampoId: null }, 11)).toBe(false);
    expect(esVentaDelUsuario(null, 11)).toBe(false);
    expect(esVentaDelUsuario({ usuarioId: 11 }, undefined)).toBe(false);
  });

  it('el filtro va dentro de AND para no pisar el OR de la búsqueda', () => {
    expect(ventasDelUsuario(11)).toEqual({
      AND: [{ OR: [{ usuarioId: 11 }, { vendedorCampoId: 11 }] }],
    });
    expect(ventasDelUsuario(undefined)).toEqual({});
    expect(ventasDelUsuario(null)).toEqual({});
  });
});

describe('editar una nota cobrada no pierde el voucher', () => {
  const ayer = new Date('2026-11-26T15:00:00.000Z');
  const hoy = new Date('2026-11-27T15:00:00.000Z');
  const yape = {
    monto: 50,
    medioPago: 'YAPE',
    fecha: ayer,
    usuarioId: 11,
    comprobanteUrl: 'https://s3/voucher-1.jpg',
    referencia: '00123456',
    cuentaBancariaId: 4,
    observacion: 'Adelanto',
    dirigidoA: 'EMPRESA',
    vendedorId: null,
    vendedorNombre: null,
  };

  it('el mismo cobro conserva voucher, N° de operación, cuenta y fecha', () => {
    const [l] = fecharPagosEdicion([yape], [{ method: 'YAPE', amount: 50 }], hoy);
    expect(l.fecha).toEqual(ayer);
    expect(l.heredado).toBe(true);
    expect(l.original).toMatchObject({
      comprobanteUrl: 'https://s3/voucher-1.jpg',
      referencia: '00123456',
      cuentaBancariaId: 4,
      observacion: 'Adelanto',
      dirigidoA: 'EMPRESA',
    });
  });

  it('se cobra una diferencia: lo nuevo va aparte y sin voucher ajeno', () => {
    const lineas = fecharPagosEdicion([yape], [{ method: 'YAPE', amount: 80 }], hoy);
    expect(lineas).toHaveLength(2);
    expect(lineas[0]).toMatchObject({ amount: 50, heredado: true });
    expect(lineas[0].original?.comprobanteUrl).toBe('https://s3/voucher-1.jpg');
    expect(lineas[1]).toMatchObject({ amount: 30, heredado: false, fecha: hoy });
    expect(lineas[1].original).toBeUndefined();
  });

  it('dos adelantos con voucher: cada uno conserva el suyo', () => {
    const otro = { ...yape, monto: 30, fecha: hoy, comprobanteUrl: 'https://s3/voucher-2.jpg', referencia: '00999' };
    const lineas = fecharPagosEdicion([yape, otro], [{ method: 'YAPE', amount: 80 }], hoy);
    expect(lineas.map((l) => [l.amount, l.original?.comprobanteUrl, l.original?.referencia])).toEqual([
      [50, 'https://s3/voucher-1.jpg', '00123456'],
      [30, 'https://s3/voucher-2.jpg', '00999'],
    ]);
  });

  it('cambió el medio (Yape → Plin): el voucher pasa a la línea nueva, no se pierde', () => {
    const [l] = fecharPagosEdicion([yape], [{ method: 'PLIN', amount: 50 }], hoy);
    expect(l.heredado).toBe(false);
    expect(l.fecha).toEqual(hoy);
    expect(l.original?.comprobanteUrl).toBe('https://s3/voucher-1.jpg');
    // El N° de operación y la cuenta eran del Yape: no se copian a otro medio.
    expect(l.original?.referencia).toBeUndefined();
    expect(l.original?.cuentaBancariaId).toBeUndefined();
  });

  it('sin voucher previo todo sigue como antes', () => {
    const [l] = fecharPagosEdicion(
      [{ monto: 20, medioPago: 'EFECTIVO', fecha: ayer, usuarioId: 11 }],
      [{ method: 'EFECTIVO', amount: 20 }],
      hoy,
    );
    expect(l).toMatchObject({ amount: 20, fecha: ayer, usuarioId: 11, heredado: true });
    expect(l.original?.comprobanteUrl ?? null).toBeNull();
  });
});
