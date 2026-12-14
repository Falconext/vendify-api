import { ProductoService } from './producto.service';

// Pañales para hembra (pedido 2026-11-12): S cuesta 7, M 8, L 9, XL 10. Antes
// todas las tallas tomaban el costo del producto.
function servicio(variantes: any[]) {
  const prisma: any = {
    producto: {
      findMany: jest.fn().mockResolvedValue(variantes),
      update: jest.fn().mockResolvedValue(undefined),
    },
    productoStock: { updateMany: jest.fn().mockResolvedValue(undefined) },
  };
  return Object.assign(Object.create(ProductoService.prototype), { prisma }) as any;
}
const TALLAS = ['S', 'M', 'L', 'XL'].map((t, i) => ({
  id: 100 + i,
  valoresAtributos: { Talla: t },
  costoPromedio: 6,
}));
const corregidas = (svc: any) =>
  svc.prisma.producto.update.mock.calls.map(([a]: any[]) => [a.where.id, Number(a.data.costoPromedio)]);

describe('Costo por talla', () => {
  it('aplica el costo escrito a cada talla y las sedes vuelven a leerlo', async () => {
    const svc = servicio(TALLAS);
    await svc.aplicarCostosDeVariantes(1, 9, [
      { valoresAtributos: { Talla: 'S' }, costoUnitario: 5.9322 },
      { valoresAtributos: { talla: ' xl ' }, costoUnitario: 8.4746 },
    ]);
    expect(corregidas(svc)).toEqual([
      [100, 5.9322],
      [103, 8.4746],
    ]);
    expect(svc.prisma.productoStock.updateMany.mock.calls.map(([a]: any[]) => a.where.productoId)).toEqual([100, 103]);
  });

  it('las tallas que no se tocaron no se envían y no se corrigen', async () => {
    const svc = servicio(TALLAS);
    await svc.aplicarCostosDeVariantes(1, 9, [
      { valoresAtributos: { Talla: 'M' }, precioUnitario: 30, stock: 4 },
    ]);
    expect(svc.prisma.producto.update).not.toHaveBeenCalled();
    expect(svc.prisma.producto.findMany).not.toHaveBeenCalled();
  });

  it('el mismo costo (redondeo del IGV) no reescribe nada', async () => {
    const svc = servicio(TALLAS);
    await svc.aplicarCostosDeVariantes(1, 9, [
      { valoresAtributos: { Talla: 'S' }, costoUnitario: 6.004 },
    ]);
    expect(svc.prisma.producto.update).not.toHaveBeenCalled();
  });

  it('ignora costos inválidos y tallas que no existen', async () => {
    const svc = servicio(TALLAS);
    await svc.aplicarCostosDeVariantes(1, 9, [
      { valoresAtributos: { Talla: 'S' }, costoUnitario: -1 },
      { valoresAtributos: { Talla: 'M' }, costoUnitario: Number.NaN },
      { valoresAtributos: { Talla: 'XXL' }, costoUnitario: 12 },
      { valoresAtributos: { Talla: 'L' }, costoUnitario: 0 },
    ]);
    expect(corregidas(svc)).toEqual([[102, 0]]);
  });
});
