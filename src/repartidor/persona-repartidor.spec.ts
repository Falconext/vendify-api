import { conPersona, normalizarPersona, normalizarPersonas, personaAlEditar } from './persona-repartidor';

// Gerni (04-12): INDRIVER agrupa a Pepe y Juan; al coordinar se elige quién lo lleva.
describe('personas del repartidor', () => {
  it('limpia la lista: sin vacíos ni repetidos, en su orden', () => {
    expect(normalizarPersonas(['  Pepe ', 'Juan', '', 'pepe', '  ', 'Juan  Pérez'])).toEqual(['Pepe', 'Juan', 'Juan Pérez']);
    expect(normalizarPersonas(null)).toEqual([]);
    expect(normalizarPersonas('Pepe')).toEqual([]);
  });

  it('no guarda más de 30 personas ni nombres larguísimos', () => {
    expect(normalizarPersonas(Array.from({ length: 40 }, (_, i) => `P${i}`))).toHaveLength(30);
    expect(normalizarPersona('x'.repeat(100))).toHaveLength(60);
  });

  it('"INDRIVER · Pepe" en el rótulo; sin persona, solo el repartidor', () => {
    expect(conPersona('INDRIVER', 'Pepe')).toBe('INDRIVER · Pepe');
    expect(conPersona('INDRIVER', '')).toBe('INDRIVER');
    expect(conPersona('INDRIVER', null)).toBe('INDRIVER');
    expect(conPersona(null, null)).toBeNull();
  });
});

describe('persona al editar el despacho', () => {
  const editar = (o: Partial<Parameters<typeof personaAlEditar>[0]>) =>
    personaAlEditar({ quitarRepartidor: false, persona: undefined, repartidorId: undefined, repartidorActual: 5, ...o });

  it('guarda la persona elegida', () => {
    expect(editar({ persona: ' Pepe ', repartidorId: 5 })).toEqual({ repartidorPersona: 'Pepe' });
  });
  it('vacía la quita', () => {
    expect(editar({ persona: '' })).toEqual({ repartidorPersona: null });
  });
  it('otro repartidor sin persona: la anterior ya no vale', () => {
    expect(editar({ repartidorId: 9 })).toEqual({ repartidorPersona: null });
  });
  it('pasa a Shalom/Olva o se quita el repartidor: sin persona', () => {
    expect(editar({ quitarRepartidor: true, persona: 'Pepe' })).toEqual({ repartidorPersona: null });
    expect(editar({ repartidorId: null })).toEqual({ repartidorPersona: null });
  });
  it('un guardado que no toca al repartidor no la cambia', () => {
    expect(editar({})).toEqual({});
    expect(editar({ repartidorId: 5 })).toEqual({});
  });
});
