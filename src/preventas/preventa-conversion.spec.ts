/**
 * Preventas y la validación de stock de la venta
 * (ComprobanteService.validarStockDisponibleParaVenta):
 *   - lo apartado para pedidos en preventa no se le vende a otro;
 *   - al convertir un pedido, lo apartado para ESE pedido es suyo;
 *   - convertir antes de que llegue todo se rechaza diciendo cuánto falta,
 *     salvo que la empresa permita vender sin stock;
 *   - sin el interruptor, la cuenta y las consultas son las de siempre.
 * Y qué líneas acepta el backend como preventa (marcarLineasDePreventa).
 */
import { BadRequestException } from '@nestjs/common';
import { ComprobanteService } from '../comprobante/comprobante.service';
import { olvidarInterruptorPreventa } from './preventa-stock';

const EMPRESA = 9;
const SEDE = 1;
const PRODUCTO = 7;

function armar(
  opts: {
    preventa?: boolean;
    permitirVentaSinStock?: boolean;
    stock?: number;
    reservado?: number;
    /** Líneas abiertas con algo apartado: [pedidoId, unidades]. */
    apartado?: Array<[number, number]>;
    /** El producto es una línea de preventa del pedido de origen. */
    esPreventaDelOrigen?: boolean;
    servicio?: boolean;
  } = {},
) {
  const service = Object.create(ComprobanteService.prototype) as any;
  service.prisma = {
    empresa: {
      findUnique: jest.fn().mockResolvedValue({
        permitirVentaSinStock: opts.permitirVentaSinStock ?? false,
        preventaEnPedidos: opts.preventa ?? true,
      }),
    },
    producto: {
      findFirst: jest.fn().mockResolvedValue({
        id: PRODUCTO,
        descripcion: 'CEMENTO SOL',
        stock: opts.stock ?? 10,
        atributosTecnicos: {},
        porcentajeProvision: 0,
        factorConversion: 1,
      }),
      findMany: jest
        .fn()
        .mockResolvedValue([
          { id: PRODUCTO, atributosTecnicos: opts.servicio ? { tipoProducto: 'SERVICIO' } : {} },
        ]),
    },
    productoStock: {
      findUnique: jest.fn().mockResolvedValue({ stock: opts.stock ?? 10 }),
    },
    reserva: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { cantidad: opts.reservado ?? 0 } }),
    },
    detalleComprobante: {
      findMany: jest.fn().mockResolvedValue(
        (opts.apartado ?? []).map(([comprobanteId, cantidadAsignada]) => ({
          productoId: PRODUCTO,
          comprobanteId,
          cantidadAsignada,
          unidadesPorPaquete: null,
          comprobante: { sedeId: SEDE },
        })),
      ),
      count: jest.fn().mockResolvedValue(opts.esPreventaDelOrigen ? 1 : 0),
    },
  };
  const validar = (cantidad: number, origenPreventaId?: number) =>
    service.validarStockDisponibleParaVenta([{ productoId: PRODUCTO, cantidad }], {
      empresaId: EMPRESA,
      sedeId: SEDE,
      origenPreventaId,
    });
  return { service, validar };
}

describe('Preventas: validación de stock de la venta', () => {
  beforeEach(() => olvidarInterruptorPreventa());

  it('empresa sin preventas: no consulta líneas de preventa y valida como siempre', async () => {
    const { service, validar } = armar({ preventa: false, stock: 10, apartado: [[40, 8]] });
    await expect(validar(10)).resolves.toBe(SEDE);
    expect(service.prisma.detalleComprobante.findMany).not.toHaveBeenCalled();
    // El interruptor quedó en memoria: la segunda venta no vuelve a leerlo.
    const lecturas = service.prisma.empresa.findUnique.mock.calls.filter(
      (c: any[]) => c[0]?.select?.preventaEnPedidos,
    ).length;
    await validar(10);
    expect(
      service.prisma.empresa.findUnique.mock.calls.filter((c: any[]) => c[0]?.select?.preventaEnPedidos)
        .length,
    ).toBe(lecturas);
  });

  it('lo apartado para un pedido en preventa no se le vende a otro cliente', async () => {
    const { validar } = armar({ stock: 10, apartado: [[40, 8]] });
    await expect(validar(2)).resolves.toBe(SEDE);
    await expect(validar(3)).rejects.toBeInstanceOf(BadRequestException);
    await expect(validar(3)).rejects.toThrow(
      'Stock no disponible para venta en "CEMENTO SOL". Disponible para venta: 2, solicitado: 3. (8 apartadas para pedidos en preventa.)',
    );
  });

  it('al convertir el pedido, lo apartado para ÉL es suyo', async () => {
    // 10 en almacén: 8 apartadas para el pedido 40 y nada más.
    const { validar } = armar({ stock: 10, apartado: [[40, 8]] });
    await expect(validar(8, 40)).resolves.toBe(SEDE);
    await expect(validar(10, 40)).resolves.toBe(SEDE);
  });

  it('pero no lo apartado para OTRO pedido', async () => {
    // 10 en almacén: 4 del pedido 40 y 5 del pedido 41. Libres: 1.
    const { validar } = armar({ stock: 10, apartado: [[40, 4], [41, 5]], esPreventaDelOrigen: true });
    await expect(validar(5, 40)).resolves.toBe(SEDE);
    await expect(validar(6, 40)).rejects.toThrow(/^Faltan 1 de "CEMENTO SOL" por llegar/);
  });

  it('convertir antes de que llegue la mercadería: dice cuánto falta', async () => {
    const { validar } = armar({ stock: 4, apartado: [[40, 4]], esPreventaDelOrigen: true });
    await expect(validar(10, 40)).rejects.toThrow(/^Faltan 6 de "CEMENTO SOL" por llegar/);
  });

  it('si el producto no era preventa en el pedido, el mensaje es el de stock de siempre', async () => {
    const { validar } = armar({ stock: 4, esPreventaDelOrigen: false });
    await expect(validar(10, 40)).rejects.toThrow(
      'Stock no disponible para venta en "CEMENTO SOL". Disponible para venta: 4, solicitado: 10.',
    );
  });

  it('con "permitir venta sin stock" la conversión incompleta pasa', async () => {
    const { validar } = armar({
      stock: 4,
      apartado: [[40, 4]],
      esPreventaDelOrigen: true,
      permitirVentaSinStock: true,
    });
    await expect(validar(10, 40)).resolves.toBe(SEDE);
  });

  it('las reservas activas siguen restando además de lo apartado', async () => {
    const { validar } = armar({ stock: 10, reservado: 3, apartado: [[41, 5]] });
    await expect(validar(2)).resolves.toBe(SEDE);
    await expect(validar(3)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('Preventas: qué líneas se guardan como preventa', () => {
  beforeEach(() => olvidarInterruptorPreventa());

  const lineaFinal = (productoId: number | null, extra: Record<string, unknown> = {}) => ({
    productoId,
    cantidad: 1,
    ...extra,
  });

  it('marca las líneas que el punto de venta pidió', async () => {
    const { service } = armar();
    const detalles = [{ productoId: PRODUCTO, esPreventa: true }, { productoId: 8 }];
    const final = [lineaFinal(PRODUCTO), lineaFinal(8)];
    await service.marcarLineasDePreventa(detalles, final, EMPRESA);
    expect(final.map((l: any) => l.esPreventa === true)).toEqual([true, false]);
  });

  it('sin ninguna línea que lo pida no consulta nada', async () => {
    const { service } = armar();
    const final = [lineaFinal(PRODUCTO)];
    await service.marcarLineasDePreventa([{ productoId: PRODUCTO }], final, EMPRESA);
    expect(service.prisma.empresa.findUnique).not.toHaveBeenCalled();
    expect((final[0] as any).esPreventa).toBeUndefined();
  });

  it('con el interruptor apagado ignora el flag (no falla)', async () => {
    const { service } = armar({ preventa: false });
    const final = [lineaFinal(PRODUCTO)];
    await expect(
      service.marcarLineasDePreventa([{ productoId: PRODUCTO, esPreventa: true }], final, EMPRESA),
    ).resolves.toBeUndefined();
    expect((final[0] as any).esPreventa).toBeUndefined();
  });

  it('un kit no puede ir en preventa: mensaje claro', async () => {
    const { service } = armar();
    await expect(
      service.marcarLineasDePreventa(
        [{ productoId: null, comboId: 3, esPreventa: true, descripcion: 'KIT: Baño' }],
        [lineaFinal(null, { comboId: 3 })],
        EMPRESA,
      ),
    ).rejects.toThrow('"KIT: Baño" es un kit y los kits no se venden en preventa.');
  });

  it('con el interruptor apagado ni el kit falla: el pedido se guarda como siempre', async () => {
    const { service } = armar({ preventa: false });
    await expect(
      service.marcarLineasDePreventa(
        [{ productoId: null, comboId: 3, esPreventa: true, descripcion: 'KIT: Baño' }],
        [lineaFinal(null, { comboId: 3 })],
        EMPRESA,
      ),
    ).resolves.toBeUndefined();
  });

  it('un servicio no espera mercadería: no se marca', async () => {
    const { service } = armar({ servicio: true });
    const final = [lineaFinal(PRODUCTO)];
    await service.marcarLineasDePreventa([{ productoId: PRODUCTO, esPreventa: true }], final, EMPRESA);
    expect((final[0] as any).esPreventa).toBeUndefined();
  });
});
