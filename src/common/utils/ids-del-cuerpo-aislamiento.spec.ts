/**
 * Ids que elige quien llama (cuerpo o URL) y que se guardaban sin revisar de
 * qué empresa eran: producto de una campaña, servicio de un contrato
 * vehicular, tipo de vehículo, productos de una lista de precios y el
 * "avisar ahora" de preventa.
 */
import { BadRequestException } from '@nestjs/common';
import { CampanasService } from '../../campanas/campanas.service';
import { ContratoVehicularService } from '../../contrato-vehicular/contrato-vehicular.service';
import { ListaPrecioService } from '../../lista-precio/lista-precio.service';

const EMPRESA = 5;

/** Prisma donde ningún id consultado es de la empresa: todo `count` da 0. */
function prismaAjeno() {
  const escrituras: string[] = [];
  const modelo = (nombre: string) =>
    new Proxy(
      {},
      {
        get: (_t, metodo: string) => {
          if (metodo === 'count') return jest.fn(async () => 0);
          if (metodo === 'findFirst' || metodo === 'findUnique')
            return jest.fn(async () =>
              // El registro que se edita SÍ es de la empresa; lo ajeno es el id del cuerpo.
              ['campanaMarketing', 'contratoVehicular', 'vehiculoLogistica', 'listaPrecio'].includes(nombre)
                ? { id: 1, empresaId: EMPRESA, estado: 'VIGENTE' }
                : null,
            );
          return jest.fn(async () => {
            escrituras.push(`${nombre}.${metodo}`);
            return {};
          });
        },
      },
    );
  const prisma: any = new Proxy({}, { get: (_t, nombre: string) => modelo(nombre) });
  return { prisma, escrituras };
}

function servicio<T>(Clase: new (...a: any[]) => T, prisma: unknown): any {
  const s = Object.create(Clase.prototype);
  s.prisma = prisma;
  return s;
}

describe('ids de otra empresa en el cuerpo', () => {
  it('campaña: productoId ajeno se rechaza al crear y al editar', async () => {
    const { prisma, escrituras } = prismaAjeno();
    const s = servicio(CampanasService, prisma);
    s.verificarPropietario = jest.fn(async () => undefined);
    const dto = { nombre: 'C', plataforma: 'META', productoId: 99, presupuestoDiario: 10, fechaInicio: '2026-12-01' };
    await expect(s.crear(EMPRESA, dto)).rejects.toThrow(BadRequestException);
    await expect(s.actualizar(EMPRESA, 1, { productoId: 99 })).rejects.toThrow(BadRequestException);
    expect(escrituras).toEqual([]);
  });

  it('contrato vehicular: productoId (servicio) ajeno se rechaza', async () => {
    const { prisma, escrituras } = prismaAjeno();
    const s = servicio(ContratoVehicularService, prisma);
    await expect(
      s.create(EMPRESA, { vehiculoId: 1, productoId: 99, fechaInicio: '2026-12-01' }),
    ).rejects.toThrow(new BadRequestException('El servicio no pertenece a la empresa'));
    await expect(s.update(1, EMPRESA, { productoId: 99 })).rejects.toThrow(BadRequestException);
    expect(escrituras).toEqual([]);
  });

  it('lista de precios: items[].productoId ajeno se rechaza al crear y al editar', async () => {
    const { prisma, escrituras } = prismaAjeno();
    const s = servicio(ListaPrecioService, prisma);
    const items = [{ productoId: 99, precioUnitario: 10 }];
    await expect(s.create({ nombre: 'L', items }, EMPRESA)).rejects.toThrow(
      new BadRequestException('Uno o más productos no pertenecen a tu empresa'),
    );
    await expect(s.update(1, { items }, EMPRESA)).rejects.toThrow(BadRequestException);
    expect(escrituras).toEqual([]);
  });

});

describe('ids propios: todo sigue funcionando', () => {

});
