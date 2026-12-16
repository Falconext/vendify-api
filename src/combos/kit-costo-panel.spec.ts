import { PRODUCTO_DE_KIT_EXTRA, PRODUCTO_DE_KIT_PANEL, sinCostoParaUsuario } from './kit-variantes';
import { CombosService } from './combos.service';

const comboConCosto = () => ({
  id: 1,
  items: [{ productoId: 9, producto: { id: 9, codigo: 'PEL-0099', costoPromedio: 11.8644 } }],
});

describe('Editor de kits: costo de cada producto', () => {
  it('el panel recibe código, marca y costo; lo compartido con la tienda no', () => {
    expect(PRODUCTO_DE_KIT_PANEL).toMatchObject({ codigo: true, costoPromedio: true });
    expect(PRODUCTO_DE_KIT_EXTRA).not.toHaveProperty('costoPromedio');
  });

  it('findAll y findOne piden el costo del producto (no dependen del catálogo cargado)', async () => {
    const llamadas: any[] = [];
    const prisma: any = {
      combo: {
        findMany: jest.fn(async (args) => (llamadas.push(args), [comboConCosto()])),
        findFirst: jest.fn(async (args) => (llamadas.push(args), comboConCosto())),
      },
    };
    const service = new CombosService(prisma, {} as any);
    await service.findAll(134);
    await service.findOne(1, 134);
    for (const args of llamadas) {
      expect(args.include.items.include.producto.select).toMatchObject({ codigo: true, costoPromedio: true });
    }
  });

  it('quita el costo al usuario con "ocultar costos"', () => {
    const lista = sinCostoParaUsuario([comboConCosto()], { rol: 'USUARIO_EMPRESA', ocultarPrecioCosto: true });
    expect(lista[0].items[0].producto).not.toHaveProperty('costoPromedio');
    expect(lista[0].items[0].producto.codigo).toBe('PEL-0099');
    const uno = sinCostoParaUsuario(comboConCosto(), { rol: 'USUARIO_EMPRESA', ocultarPrecioCosto: true });
    expect(uno.items[0].producto).not.toHaveProperty('costoPromedio');
  });

  it('el administrador y el vendedor sin restricción sí lo ven', () => {
    expect(sinCostoParaUsuario(comboConCosto(), { rol: 'ADMIN_EMPRESA', ocultarPrecioCosto: true }).items[0].producto.costoPromedio).toBe(11.8644);
    expect(sinCostoParaUsuario(comboConCosto(), { rol: 'USUARIO_EMPRESA' }).items[0].producto.costoPromedio).toBe(11.8644);
  });
});
