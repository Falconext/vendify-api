import {
  ciudadConstancia,
  fechaLargaCarta,
  lugarYFechaConstancia,
  nombreCiudad,
} from './lugar-fecha-constancia';

describe('encabezado de la constancia de garantía', () => {
  // 16-11-2026 a las 21:00 de Lima ya es 17 en UTC: debe seguir siendo 16.
  const noche = new Date('2026-11-17T02:00:00Z');

  it('la fecha lleva un solo "del" antes del año', () => {
    expect(fechaLargaCarta(noche)).toBe('16 de noviembre del 2026');
  });

  it('la ciudad sale de la sede antes que de la empresa', () => {
    expect(
      ciudadConstancia({ provinciaSede: 'FERREÑAFE', provinciaEmpresa: 'LIMA' }),
    ).toBe('Ferreñafe');
  });

  it('sin sede usa la empresa, y sin datos no inventa Lima', () => {
    expect(ciudadConstancia({ provinciaEmpresa: ' chiclayo ' })).toBe('Chiclayo');
    expect(ciudadConstancia({ distritoEmpresa: 'SAN JUAN DE LURIGANCHO' })).toBe(
      'San Juan de Lurigancho',
    );
    expect(ciudadConstancia({ provinciaEmpresa: '-' })).toBe('');
    expect(lugarYFechaConstancia('', noche)).toBe('16 de noviembre del 2026');
  });

  it('arma la línea completa', () => {
    expect(lugarYFechaConstancia(nombreCiudad('FERREÑAFE'), noche)).toBe(
      'Ferreñafe, 16 de noviembre del 2026',
    );
  });
});
