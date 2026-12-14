import { PreventasService } from './preventas.service';
import { esPedidoPreventaAbierto } from './preventa-abierta';
import { olvidarInterruptorPreventa } from './preventa-stock';

/**
 * Preventas: recálculo, avisos y listados, contra una base en memoria que
 * responde solo las consultas que hace el servicio. La regla de "pedido
 * abierto" de la base falsa es la misma función pura que se prueba aparte.
 */
interface LineaFalsa {
  id: number;
  productoId: number;
  cantidad: number;
  cantidadAsignada?: number;
  esPreventa?: boolean;
  unidadesPorPaquete?: number | null;
}
interface PedidoFalso {
  id: number;
  sedeId?: number;
  dia?: number;
  usuarioId?: number;
  vendedorCampoId?: number | null;
  estadoEnvioSunat?: string;
  comprobantesDerivados?: { estadoEnvioSunat: string }[];
  salidasKardex?: number;
  lineas: LineaFalsa[];
}

const EMPRESA = 9;
const SEDE = 1;

function armar(opts: {
  activa?: boolean;
  stock?: Record<number, number>;
  reservado?: number;
  pedidos?: PedidoFalso[];
}) {
  const stock = { ...(opts.stock ?? {}) };
  const pedidos = (opts.pedidos ?? []).map((p) => ({
    tipoDoc: 'NP',
    estadoEnvioSunat: 'NO_APLICA',
    comprobantesDerivados: [],
    salidasKardex: 0,
    sedeId: SEDE,
    dia: p.id,
    usuarioId: 50,
    vendedorCampoId: null,
    ...p,
    lineas: p.lineas.map((l) => ({ esPreventa: true, cantidadAsignada: 0, ...l })),
  }));
  const avisos: any[] = [];
  const escrituras: Array<{ id: number; cantidadAsignada: number }> = [];

  const coincide = (valor: any, filtro: any): boolean => {
    if (filtro === undefined) return true;
    if (filtro && typeof filtro === 'object') {
      if ('in' in filtro) return filtro.in.includes(valor);
      if ('not' in filtro) return valor !== filtro.not;
      if ('gt' in filtro) return valor > filtro.gt;
    }
    return valor === filtro;
  };

  const filas = (where: any) => {
    const soloAbiertos = where?.comprobante?.tipoDoc === 'NP';
    const salida: any[] = [];
    for (const p of pedidos) {
      if (soloAbiertos && !esPedidoPreventaAbierto(p)) continue;
      if (!coincide(p.sedeId, where?.comprobante?.sedeId)) continue;
      if (!coincide(p.id, where?.comprobanteId)) continue;
      const delUsuario = where?.comprobante?.AND?.[0]?.OR?.[0]?.usuarioId;
      if (delUsuario && p.usuarioId !== delUsuario && p.vendedorCampoId !== delUsuario) continue;
      for (const l of p.lineas) {
        if (where?.esPreventa === true && !l.esPreventa) continue;
        if (!coincide(l.productoId, where?.productoId)) continue;
        if (!coincide(l.cantidadAsignada, where?.cantidadAsignada)) continue;
        salida.push({
          id: l.id,
          comprobanteId: p.id,
          productoId: l.productoId,
          descripcion: `PRODUCTO ${l.productoId}`,
          cantidad: l.cantidad,
          cantidadAsignada: l.cantidadAsignada,
          unidadesPorPaquete: l.unidadesPorPaquete ?? null,
          producto: { codigo: `P${l.productoId}`, descripcion: `PRODUCTO ${l.productoId}` },
          comprobante: {
            serie: 'NP01',
            correlativo: p.id,
            fechaEmision: new Date(2026, 10, p.dia),
            sedeId: p.sedeId,
            vendedorCampoNombre: null,
            cliente: { nombre: `CLIENTE ${p.id}` },
            usuario: { nombre: `ASESOR ${p.usuarioId}` },
          },
        });
      }
    }
    return salida;
  };

  const prisma: any = {
    empresa: {
      findUnique: jest.fn(async () => ({ preventaEnPedidos: opts.activa ?? true })),
    },
    $executeRaw: jest.fn(async () => 1),
    $transaction: jest.fn(async (fn: any) => fn(prisma)),
    detalleComprobante: {
      findMany: jest.fn(async (args: any) => filas(args?.where)),
      update: jest.fn(async ({ where, data }: any) => {
        for (const p of pedidos) {
          const l = p.lineas.find((x) => x.id === where.id);
          if (l) l.cantidadAsignada = data.cantidadAsignada;
        }
        escrituras.push({ id: where.id, cantidadAsignada: data.cantidadAsignada });
      }),
    },
    producto: {
      findFirst: jest.fn(async ({ where }: any) => ({
        stock: stock[where.id] ?? 0,
        porcentajeProvision: 0,
      })),
      findMany: jest.fn(async ({ where }: any) =>
        where.id.in.map((id: number) => ({ id, stock: stock[id] ?? 0, atributosTecnicos: {} })),
      ),
    },
    productoStock: {
      findUnique: jest.fn(async ({ where }: any) => ({
        stock: stock[where.productoId_sedeId.productoId] ?? 0,
      })),
      findMany: jest.fn(async ({ where }: any) =>
        where.productoId.in.map((id: number) => ({ productoId: id, stock: stock[id] ?? 0 })),
      ),
    },
    reserva: {
      aggregate: jest.fn(async () => ({ _sum: { cantidad: opts.reservado ?? 0 } })),
    },
    detalleOrdenCompra: {
      findMany: jest.fn(async () => [{ productoId: 100, cantidad: 30, cantidadRecibida: 10 }]),
    },
    comprobante: {
      findMany: jest.fn(async ({ where }: any) =>
        pedidos
          .filter((p) => where.id.in.includes(p.id) && esPedidoPreventaAbierto(p))
          .map((p) => ({
            id: p.id,
            serie: 'NP01',
            correlativo: p.id,
            usuarioId: p.usuarioId,
            vendedorCampoId: p.vendedorCampoId,
            cliente: { nombre: `CLIENTE ${p.id}` },
            detalles: p.lineas.filter((l) => l.esPreventa),
          })),
      ),
    },
    notificacion: {
      findFirst: jest.fn(async ({ where }: any) => {
        const id = where.AND[1].metaData.equals;
        return avisos.some((a) => a.comprobanteId === id) ? { id: 1 } : null;
      }),
    },
    usuario: {
      findFirst: jest.fn(async ({ where }: any) => ({ id: where.id, rol: 'USUARIO_EMPRESA' })),
    },
  };
  const notificaciones = {
    notificarAdminsEmpresa: jest.fn(async (p: any) => {
      avisos.push(p.metaData);
    }),
    crearNotificacion: jest.fn(async () => undefined),
  };
  const service = new PreventasService(prisma, { get: () => notificaciones } as any);
  const asignadas = () =>
    Object.fromEntries(pedidos.flatMap((p) => p.lineas.map((l) => [l.id, l.cantidadAsignada])));
  return { service, prisma, notificaciones, stock, pedidos, escrituras, avisos, asignadas };
}

describe('PreventasService', () => {
  beforeEach(() => olvidarInterruptorPreventa());

  describe('empresa sin preventas: costo cero', () => {
    it('tras un movimiento de stock solo lee el interruptor, y la segunda vez ni eso', async () => {
      const t = armar({ activa: false, pedidos: [{ id: 1, lineas: [{ id: 11, productoId: 100, cantidad: 5 }] }] });
      await t.service.trasMovimientoDeStock(EMPRESA, [100], [SEDE]);
      await t.service.trasMovimientoDeStock(EMPRESA, [100], [SEDE]);
      await t.service.trasCambioDePedidos(EMPRESA, [1]);
      expect(t.prisma.empresa.findUnique).toHaveBeenCalledTimes(1);
      expect(t.prisma.detalleComprobante.findMany).not.toHaveBeenCalled();
      expect(t.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('los listados salen vacíos y el recálculo de soporte no hace nada', async () => {
      const t = armar({ activa: false, pedidos: [{ id: 1, lineas: [{ id: 11, productoId: 100, cantidad: 5 }] }] });
      const lista = await t.service.listar({ id: 50, rol: 'ADMIN_EMPRESA', empresaId: EMPRESA }, {});
      expect(lista.data).toEqual([]);
      expect(lista.total).toBe(0);
      expect(await t.service.porProducto({ id: 50, rol: 'ADMIN_EMPRESA', empresaId: EMPRESA })).toEqual([]);
      expect(await t.service.recalcularTodo(EMPRESA)).toEqual({ productos: 0, cambios: 0 });
      expect(t.prisma.detalleComprobante.findMany).not.toHaveBeenCalled();
    });
  });

  describe('recálculo', () => {
    const dosPedidos = (): PedidoFalso[] => [
      { id: 1, lineas: [{ id: 11, productoId: 100, cantidad: 5 }] },
      { id: 2, lineas: [{ id: 21, productoId: 100, cantidad: 3 }] },
    ];

    it('sin stock nadie tiene nada y no se escribe nada', async () => {
      const t = armar({ stock: { 100: 0 }, pedidos: dosPedidos() });
      await t.service.trasMovimientoDeStock(EMPRESA, [100], [SEDE]);
      expect(t.asignadas()).toEqual({ 11: 0, 21: 0 });
      expect(t.escrituras).toEqual([]);
    });

    it('el stock que entra se reparte por orden de llegada', async () => {
      const t = armar({ stock: { 100: 6 }, pedidos: dosPedidos() });
      await t.service.trasMovimientoDeStock(EMPRESA, [100], [SEDE]);
      expect(t.asignadas()).toEqual({ 11: 5, 21: 1 });
    });

    it('toma el candado de Postgres y recalcular otra vez no escribe nada', async () => {
      const previo = process.env.DATABASE_URL;
      process.env.DATABASE_URL = 'postgresql://prueba/nada';
      try {
        const t = armar({ stock: { 100: 6 }, pedidos: dosPedidos() });
        await t.service.recalcularAsignaciones(EMPRESA, 100, SEDE);
        expect(t.prisma.$executeRaw).toHaveBeenCalledTimes(1);
        const escritas = t.escrituras.length;
        const r = await t.service.recalcularAsignaciones(EMPRESA, 100, SEDE);
        expect(r.cambios).toBe(0);
        expect(t.escrituras.length).toBe(escritas);
      } finally {
        if (previo === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = previo;
      }
    });

    it('dos recálculos a la vez: lo asignado nunca pasa del stock', async () => {
      const t = armar({ stock: { 100: 6 }, pedidos: dosPedidos() });
      await Promise.all([
        t.service.recalcularAsignaciones(EMPRESA, 100, SEDE),
        t.service.recalcularAsignaciones(EMPRESA, 100, SEDE),
        t.service.recalcularAsignaciones(EMPRESA, 100, SEDE),
      ]);
      const a = t.asignadas();
      expect(a[11] + a[21]).toBe(6);
      expect(a).toEqual({ 11: 5, 21: 1 });
    });

    it('si el stock baja, pierde el último de la cola', async () => {
      const t = armar({ stock: { 100: 8 }, pedidos: dosPedidos() });
      await t.service.recalcularAsignaciones(EMPRESA, 100, SEDE);
      expect(t.asignadas()).toEqual({ 11: 5, 21: 3 });
      t.stock[100] = 5;
      await t.service.recalcularAsignaciones(EMPRESA, 100, SEDE);
      expect(t.asignadas()).toEqual({ 11: 5, 21: 0 });
    });

    it('las reservas activas no se apartan para preventas', async () => {
      const t = armar({ stock: { 100: 8 }, reservado: 4, pedidos: dosPedidos() });
      await t.service.recalcularAsignaciones(EMPRESA, 100, SEDE);
      expect(t.asignadas()).toEqual({ 11: 4, 21: 0 });
    });

    it('un pedido convertido sale de la cola; si su venta se anula, vuelve', async () => {
      const pedidos = dosPedidos();
      pedidos[0].comprobantesDerivados = [{ estadoEnvioSunat: 'NO_APLICA' }];
      const t = armar({ stock: { 100: 3 }, pedidos });
      await t.service.recalcularAsignaciones(EMPRESA, 100, SEDE);
      // El primero ya es una venta: el stock va al segundo.
      expect(t.asignadas()).toEqual({ 11: 0, 21: 3 });
      t.pedidos[0].comprobantesDerivados = [{ estadoEnvioSunat: 'ANULADO' }];
      await t.service.trasCambioDePedidos(EMPRESA, [1]);
      // Vuelve a la cola con su lugar de siempre (llegó primero).
      expect(t.asignadas()).toEqual({ 11: 3, 21: 0 });
    });

    it('un pedido anulado suelta lo suyo', async () => {
      const t = armar({ stock: { 100: 5 }, pedidos: dosPedidos() });
      await t.service.recalcularAsignaciones(EMPRESA, 100, SEDE);
      expect(t.asignadas()).toEqual({ 11: 5, 21: 0 });
      t.pedidos[0].estadoEnvioSunat = 'ANULADO';
      await t.service.trasCambioDePedidos(EMPRESA, [1]);
      expect(t.asignadas()[21]).toBe(3);
    });

    it('cada sede reparte su propio stock', async () => {
      const t = armar({
        stock: { 100: 5 },
        pedidos: [
          { id: 1, sedeId: 1, lineas: [{ id: 11, productoId: 100, cantidad: 5 }] },
          { id: 2, sedeId: 2, lineas: [{ id: 21, productoId: 100, cantidad: 5 }] },
        ],
      });
      await t.service.recalcularAsignaciones(EMPRESA, 100, 1);
      expect(t.asignadas()).toEqual({ 11: 5, 21: 0 });
    });

    it('un fallo del recálculo no se propaga (jamás rompe una venta ni un ingreso)', async () => {
      const t = armar({ stock: { 100: 6 }, pedidos: dosPedidos() });
      t.prisma.$transaction.mockRejectedValue(new Error('base caída'));
      await expect(t.service.trasMovimientoDeStock(EMPRESA, [100], [SEDE])).resolves.toBeUndefined();
      await expect(t.service.trasCambioDePedidos(EMPRESA, [1])).resolves.toBeUndefined();
      t.prisma.detalleComprobante.findMany.mockRejectedValue(new Error('base caída'));
      await expect(t.service.trasMovimientoDeStock(EMPRESA, [100], [SEDE])).resolves.toBeUndefined();
    });

    it('producto sin líneas de preventa: no abre transacción', async () => {
      const t = armar({ stock: { 200: 6 }, pedidos: dosPedidos() });
      await t.service.trasMovimientoDeStock(EMPRESA, [200], [SEDE]);
      expect(t.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('recalcularTodo recorre todos los productos abiertos (o solo el pedido)', async () => {
      const t = armar({
        stock: { 100: 5, 200: 2 },
        pedidos: [
          {
            id: 1,
            lineas: [
              { id: 11, productoId: 100, cantidad: 5 },
              { id: 12, productoId: 200, cantidad: 4 },
            ],
          },
        ],
      });
      expect(await t.service.recalcularTodo(EMPRESA, 200)).toEqual({ productos: 1, cambios: 1 });
      expect(t.asignadas()).toEqual({ 11: 0, 12: 2 });
      expect(await t.service.recalcularTodo(EMPRESA)).toEqual({ productos: 2, cambios: 1 });
      expect(t.asignadas()).toEqual({ 11: 5, 12: 2 });
    });
  });

  describe('aviso "pedido listo"', () => {
    it('avisa a los administradores y al asesor cuando el pedido queda completo, una sola vez', async () => {
      const t = armar({
        stock: { 100: 5 },
        pedidos: [{ id: 1, usuarioId: 50, lineas: [{ id: 11, productoId: 100, cantidad: 5 }] }],
      });
      await t.service.trasMovimientoDeStock(EMPRESA, [100], [SEDE]);
      expect(t.notificaciones.notificarAdminsEmpresa).toHaveBeenCalledTimes(1);
      const aviso = t.notificaciones.notificarAdminsEmpresa.mock.calls[0][0];
      expect(aviso.titulo).toBe('Pedido NP01-00000001 listo: llegó la mercadería');
      expect(aviso.metaData).toMatchObject({ tipo: 'PREVENTA_LISTA', comprobanteId: 1 });
      expect(t.notificaciones.crearNotificacion).toHaveBeenCalledWith(
        expect.objectContaining({ usuarioId: 50, empresaId: EMPRESA }),
      );
      // El stock baja y vuelve: el pedido se completa otra vez, pero ya se avisó.
      t.stock[100] = 0;
      await t.service.trasMovimientoDeStock(EMPRESA, [100], [SEDE]);
      t.stock[100] = 5;
      await t.service.trasMovimientoDeStock(EMPRESA, [100], [SEDE]);
      expect(t.notificaciones.notificarAdminsEmpresa).toHaveBeenCalledTimes(1);
    });

    it('no avisa mientras falte alguna línea de preventa del pedido', async () => {
      const t = armar({
        stock: { 100: 5, 200: 1 },
        pedidos: [
          {
            id: 1,
            lineas: [
              { id: 11, productoId: 100, cantidad: 5 },
              { id: 12, productoId: 200, cantidad: 4 },
            ],
          },
        ],
      });
      await t.service.trasMovimientoDeStock(EMPRESA, [100], [SEDE]);
      expect(t.notificaciones.notificarAdminsEmpresa).not.toHaveBeenCalled();
      t.stock[200] = 4;
      await t.service.trasMovimientoDeStock(EMPRESA, [200], [SEDE]);
      expect(t.notificaciones.notificarAdminsEmpresa).toHaveBeenCalledTimes(1);
    });

    it('el asesor administrador no recibe el aviso dos veces', async () => {
      const t = armar({
        stock: { 100: 5 },
        pedidos: [{ id: 1, lineas: [{ id: 11, productoId: 100, cantidad: 5 }] }],
      });
      t.prisma.usuario.findFirst.mockResolvedValue({ id: 50, rol: 'ADMIN_EMPRESA' });
      await t.service.trasMovimientoDeStock(EMPRESA, [100], [SEDE]);
      expect(t.notificaciones.notificarAdminsEmpresa).toHaveBeenCalledTimes(1);
      expect(t.notificaciones.crearNotificacion).not.toHaveBeenCalled();
    });

    it('si el aviso falla, el recálculo igual queda hecho', async () => {
      const t = armar({
        stock: { 100: 5 },
        pedidos: [{ id: 1, lineas: [{ id: 11, productoId: 100, cantidad: 5 }] }],
      });
      t.notificaciones.notificarAdminsEmpresa.mockRejectedValue(new Error('socket'));
      await expect(t.service.trasMovimientoDeStock(EMPRESA, [100], [SEDE])).resolves.toBeUndefined();
      expect(t.asignadas()).toEqual({ 11: 5 });
    });
  });

  describe('listados', () => {
    const escenario = () =>
      armar({
        stock: { 100: 6, 200: 0 },
        pedidos: [
          { id: 1, usuarioId: 50, lineas: [{ id: 11, productoId: 100, cantidad: 5, cantidadAsignada: 5 }] },
          {
            id: 2,
            usuarioId: 60,
            lineas: [
              { id: 21, productoId: 100, cantidad: 3, cantidadAsignada: 1 },
              { id: 22, productoId: 200, cantidad: 4, cantidadAsignada: 0 },
              { id: 23, productoId: 300, cantidad: 9, esPreventa: false },
            ],
          },
          {
            id: 3,
            usuarioId: 60,
            estadoEnvioSunat: 'ANULADO',
            lineas: [{ id: 31, productoId: 100, cantidad: 7 }],
          },
        ],
      });
    const admin = { id: 1, rol: 'ADMIN_EMPRESA', empresaId: EMPRESA, sedeId: SEDE };

    it('lista las líneas abiertas con su estado, el progreso y el resumen', async () => {
      const r = await escenario().service.listar(admin, {});
      expect(r.data.map((l) => [l.detalleId, l.estado, l.asignada, l.pendiente, l.pedidoListo])).toEqual([
        [11, 'LISTA', 5, 0, true],
        [21, 'PARCIAL', 1, 2, false],
        [22, 'PENDIENTE', 0, 4, false],
      ]);
      expect(r.data[0]).toMatchObject({
        referencia: 'NP01-00000001',
        cliente: 'CLIENTE 1',
        vendedor: 'ASESOR 50',
        codigo: 'P100',
      });
      expect(r.resumen).toEqual({
        pedidos: 2,
        unidadesComprometidas: 12,
        unidadesAsignadas: 6,
        unidadesPendientes: 6,
      });
      expect(r.total).toBe(3);
      expect(r.totalPages).toBe(1);
    });

    it('filtra por estado, producto y búsqueda, y pagina', async () => {
      const t = escenario();
      expect((await t.service.listar(admin, { estado: 'PENDIENTE' })).data.map((l) => l.detalleId)).toEqual([21, 22]);
      expect((await t.service.listar(admin, { estado: 'LISTA' })).data.map((l) => l.detalleId)).toEqual([11]);
      expect((await t.service.listar(admin, { productoId: 200 })).data.map((l) => l.detalleId)).toEqual([22]);
      expect((await t.service.listar(admin, { buscar: 'cliente 2' })).data.map((l) => l.detalleId)).toEqual([21, 22]);
      const pagina = await t.service.listar(admin, { limit: 2, page: 2 });
      expect(pagina.data.map((l) => l.detalleId)).toEqual([22]);
      expect(pagina.totalPages).toBe(2);
    });

    it('el asesor ve solo sus pedidos', async () => {
      const asesor = { id: 60, rol: 'USUARIO_EMPRESA', empresaId: EMPRESA, sedeId: SEDE, soloNotasPedido: true };
      const r = await escenario().service.listar(asesor, {});
      expect(r.data.map((l) => l.comprobanteId)).toEqual([2, 2]);
      expect(r.resumen.pedidos).toBe(1);
    });

    it('por producto: stock, comprometido, asignado, pendiente y en camino', async () => {
      const r = await escenario().service.porProducto(admin);
      expect(r).toEqual([
        {
          productoId: 200,
          codigo: 'P200',
          descripcion: 'PRODUCTO 200',
          stock: 0,
          comprometido: 4,
          asignado: 0,
          pendiente: 4,
          enCamino: 0,
        },
        {
          productoId: 100,
          codigo: 'P100',
          descripcion: 'PRODUCTO 100',
          stock: 6,
          comprometido: 8,
          asignado: 6,
          pendiente: 2,
          enCamino: 20,
        },
      ]);
    });
  });
});
