import {
  empresaConPesoMedidas,
  medidasParaGuiaShalom,
  paqueteSinSugerencia,
} from './envio-peso-medidas';
import { EnvioDespachoService } from './envio-despacho.service';

/**
 * Peso y medidas en los envíos (Empresa.envioPesoMedidas). Apagado, que es el
 * valor por defecto, todo queda como antes de "Datos para envío"; encendido,
 * como hoy.
 */
describe('empresaConPesoMedidas', () => {
  const prismaCon = (empresa: unknown) => ({
    empresa: { findUnique: jest.fn(async () => empresa) },
  });

  it('solo true enciende; false, null o empresa inexistente no', async () => {
    expect(await empresaConPesoMedidas(prismaCon({ envioPesoMedidas: true }), 7)).toBe(true);
    expect(await empresaConPesoMedidas(prismaCon({ envioPesoMedidas: false }), 7)).toBe(false);
    expect(await empresaConPesoMedidas(prismaCon({ envioPesoMedidas: null }), 7)).toBe(false);
    expect(await empresaConPesoMedidas(prismaCon(null), 7)).toBe(false);
  });

  it('hace una sola lectura, solo de ese campo', async () => {
    const prisma = prismaCon({ envioPesoMedidas: true });
    await empresaConPesoMedidas(prisma, 7);
    expect(prisma.empresa.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.empresa.findUnique).toHaveBeenCalledWith({
      where: { id: 7 },
      select: { envioPesoMedidas: true },
    });
  });

  it('sin empresa o si la lectura falla responde false, sin lanzar', async () => {
    const prisma = prismaCon({ envioPesoMedidas: true });
    expect(await empresaConPesoMedidas(prisma, 0)).toBe(false);
    expect(prisma.empresa.findUnique).not.toHaveBeenCalled();
    expect(await empresaConPesoMedidas({}, 7)).toBe(false);
    const rota = { empresa: { findUnique: jest.fn(async () => { throw new Error('sin columna'); }) } };
    expect(await empresaConPesoMedidas(rota, 7)).toBe(false);
  });
});

describe('paqueteSinSugerencia', () => {
  it('tiene la forma de siempre y no sugiere nada', () => {
    expect(paqueteSinSugerencia()).toEqual({
      pesoKg: null,
      altoCm: null,
      anchoCm: null,
      largoCm: null,
      volumenCm3: null,
      completos: false,
      sinDatos: [],
      sinPeso: [],
      shalomTamano: null,
      tamanoSegun: null,
      excedeShalom: false,
      shalomTipoProducto: null,
      nroPaquetes: null,
    });
  });
});

describe('medidasParaGuiaShalom', () => {
  const envio = { altoCm: 10, anchoCm: 20.5, largoCm: 30 };

  it('apagado no manda medidas aunque el despacho las tenga', () => {
    expect(medidasParaGuiaShalom(false, envio)).toEqual({});
    expect(medidasParaGuiaShalom(undefined, envio)).toEqual({});
    expect(medidasParaGuiaShalom(null, envio)).toEqual({});
  });

  it('encendido manda las tres, como texto', () => {
    expect(medidasParaGuiaShalom(true, envio)).toEqual({ alto: '10', ancho: '20.5', largo: '30' });
  });

  it('encendido, si falta alguna no manda ninguna', () => {
    expect(medidasParaGuiaShalom(true, { altoCm: 10, anchoCm: 20, largoCm: null })).toEqual({});
    expect(medidasParaGuiaShalom(true, { altoCm: 10, anchoCm: 0, largoCm: 30 })).toEqual({});
    expect(medidasParaGuiaShalom(true, null)).toEqual({});
  });
});

describe('EnvioDespachoService: paquete sugerido según el interruptor', () => {
  // Un producto de 2 kg y 10×20×30 cm; la venta lleva una unidad.
  const armar = (activo: boolean) => {
    const prisma = {
      empresa: { findUnique: jest.fn(async () => ({ envioPesoMedidas: activo })) },
      comprobante: { findFirst: jest.fn(async () => ({ id: 9, empresaId: 7 })) },
      envioDespachoNota: { findMany: jest.fn(async () => []) },
      detalleComprobante: {
        findMany: jest.fn(async () => [
          { productoId: 1, comboId: null, cantidad: 1, descripcion: 'Taladro', unidad: 'NIU' },
        ]),
      },
      combo: { findMany: jest.fn(async () => []) },
      producto: {
        findMany: jest.fn(async () => [
          {
            id: 1,
            descripcion: 'Taladro',
            atributosTecnicos: null,
            pesoGramos: 2000,
            altoCm: 10,
            anchoCm: 20,
            largoCm: 30,
            productoPadre: null,
          },
        ]),
      },
    };
    const service: any = new EnvioDespachoService(
      prisma as never, {} as never, {} as never, {} as never, {} as never,
    );
    return { service, prisma };
  };

  it('apagado: el carrito del POS no sugiere nada ni lee productos', async () => {
    const { service, prisma } = armar(false);
    const r = await service.paqueteSugeridoDeItems(7, [{ productoId: 1, cantidad: 1 }]);
    expect(r).toEqual(paqueteSinSugerencia());
    expect(prisma.producto.findMany).not.toHaveBeenCalled();
    expect(prisma.combo.findMany).not.toHaveBeenCalled();
  });

  it('encendido: el carrito del POS trae peso, medidas y tamaño de Shalom', async () => {
    const { service } = armar(true);
    const r = await service.paqueteSugeridoDeItems(7, [{ productoId: 1, cantidad: 1 }]);
    expect(r).toMatchObject({ pesoKg: 2, altoCm: 10, anchoCm: 20, largoCm: 30, completos: true, shalomTamano: 'S' });
    expect(r.shalomTipoProducto).toEqual(expect.any(Number));
  });

  it('apagado: la venta guardada no sugiere nada, pero sigue validando que sea de la empresa', async () => {
    const { service, prisma } = armar(false);
    expect(await service.paqueteSugeridoDeComprobante(9, 7)).toEqual(paqueteSinSugerencia());
    expect(prisma.comprobante.findFirst).toHaveBeenCalled();
    expect(prisma.detalleComprobante.findMany).not.toHaveBeenCalled();
    expect(prisma.producto.findMany).not.toHaveBeenCalled();
  });

  it('encendido: la venta guardada trae el paquete de sus productos', async () => {
    const { service } = armar(true);
    expect(await service.paqueteSugeridoDeComprobante(9, 7)).toMatchObject({
      pesoKg: 2, altoCm: 10, anchoCm: 20, largoCm: 30, shalomTamano: 'S',
    });
  });

  it('apagado: al guardar el despacho no se completa nada desde los productos (Shalom ni Olva)', async () => {
    const { service, prisma } = armar(false);
    expect(await service.camposDePaqueteSugerido(9, 7, { transportista: 'SHALOM' }, null)).toEqual({});
    expect(await service.camposDePaqueteSugerido(9, 7, { transportista: 'OLVA' }, null)).toEqual({});
    expect(prisma.producto.findMany).not.toHaveBeenCalled();
  });

  it('encendido: Olva recibe el peso y Shalom además medidas y tamaño; lo escrito no se pisa', async () => {
    const { service } = armar(true);
    expect(await service.camposDePaqueteSugerido(9, 7, { transportista: 'OLVA' }, null)).toEqual({
      pesoKg: 2, altoCm: 10, anchoCm: 20, largoCm: 30,
    });
    const shalom = await service.camposDePaqueteSugerido(9, 7, { transportista: 'SHALOM', pesoKg: 5 }, null);
    expect(shalom.pesoKg).toBeUndefined();
    expect(shalom).toMatchObject({ altoCm: 10, anchoCm: 20, largoCm: 30 });
    expect(shalom.shalomTipoProducto).toEqual(expect.any(Number));
  });

  it('otro transportista no consulta nada, con o sin interruptor', async () => {
    const { service, prisma } = armar(true);
    expect(await service.camposDePaqueteSugerido(9, 7, { transportista: 'MOTORIZADO' }, null)).toEqual({});
    expect(prisma.empresa.findUnique).not.toHaveBeenCalled();
  });
});
