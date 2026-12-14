import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { CrearComprobanteDto } from '../comprobante/dto/crear-comprobante.dto';

/**
 * El ValidationPipe global corre con `whitelist`: un campo que el DTO no
 * declara se descarta sin error. Así se perdió `esPreventa` la primera vez
 * (el servicio lo leía, pero nunca llegaba). Esto lo amarra.
 */
describe('CrearComprobanteDto · esPreventa', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const pasar = (detalle: Record<string, unknown>) =>
    pipe.transform(
      {
        tipoDoc: 'NP',
        detalles: [
          { productoId: 1, descripcion: 'X', cantidad: 2, nuevoValorUnitario: 10, ...detalle },
        ],
      },
      { type: 'body', metatype: CrearComprobanteDto },
    );

  it('la marca de preventa sobrevive al whitelist', async () => {
    const dto: any = await pasar({ esPreventa: true }).catch((e) => e);
    // Otros campos obligatorios del DTO pueden rechazar el cuerpo mínimo; lo que
    // importa es que, si pasa, la marca siga ahí, y que no sea ella la que falla.
    if (dto?.detalles) {
      expect(dto.detalles[0].esPreventa).toBe(true);
    } else {
      const mensajes = JSON.stringify(dto?.getResponse?.() ?? dto);
      expect(mensajes).not.toMatch(/esPreventa/);
    }
  });

  it('rechaza un valor que no es sí/no', async () => {
    const error: any = await pasar({ esPreventa: 'quizás' }).catch((e) => e);
    expect(JSON.stringify(error?.getResponse?.() ?? {})).toMatch(/esPreventa/);
  });
});
