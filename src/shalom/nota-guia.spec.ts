import { notaGuiaGenerada } from './nota-guia';

describe('nota del historial al generar una guía Shalom', () => {
  it('primera guía', () => {
    expect(notaGuiaGenerada({ nroOrden: '', claveOrden: '', claveEnvio: '3618' }, '105916126')).toBe('Guía Shalom generada: orden 105916126');
    expect(notaGuiaGenerada(null, '105916126')).toBe('Guía Shalom generada: orden 105916126');
  });

  it('al regenerar conserva la orden, el código y la clave de la guía anterior (Hierba Sana, 01-12)', () => {
    expect(notaGuiaGenerada({ nroOrden: '105916126', claveOrden: 'WNWM', claveEnvio: '4471' }, '106096103')).toBe(
      'Guía Shalom regenerada: orden 106096103. Reemplazó a la orden 105916126 (código WNWM, clave 4471), que sigue registrada en Shalom',
    );
  });
});
