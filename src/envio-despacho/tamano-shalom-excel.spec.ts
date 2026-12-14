import { tamanoShalomDelEnvio } from './envio-despacho.service';
import { filaShalom } from './operaciones-logisticas';

describe('tamanoShalomDelEnvio (Excel masivo de Shalom Pro)', () => {
  it('usa el tamaño elegido en el formulario cuando no hay shalomTamano', () => {
    expect(tamanoShalomDelEnvio({ shalomTamano: null, shalomTipoProducto: 900005 })).toBe('M');
    expect(tamanoShalomDelEnvio({ shalomTamano: null, shalomTipoProducto: 900004 })).toBe('S');
    expect(tamanoShalomDelEnvio({ shalomTamano: null, shalomTipoProducto: 900002 })).toBe('XXS');
  });

  it('respeta shalomTamano si ya existe', () => {
    expect(tamanoShalomDelEnvio({ shalomTamano: 'L', shalomTipoProducto: 900003 })).toBe('L');
  });

  it('sin tamaño o con un id del catálogo antiguo queda vacío (cae al defecto del negocio)', () => {
    expect(tamanoShalomDelEnvio({ shalomTamano: null, shalomTipoProducto: null })).toBe('');
    expect(tamanoShalomDelEnvio({ shalomTamano: null, shalomTipoProducto: 1090 })).toBe('');
  });

  it('la fila del Excel sale con PAQUETE M y no con el XS por defecto', () => {
    const fila = filaShalom(
      { tamano: tamanoShalomDelEnvio({ shalomTamano: null, shalomTipoProducto: 900005 }), nroPaquetes: 1, items: [] } as any,
      { nombre: 'PRO - LIMA - LIMA', tamanoDefault: 'XS' },
    );
    expect(fila.MERCADERIA).toBe('PAQUETE M');
    expect(fila.PESO).toBe(5);
  });
});
