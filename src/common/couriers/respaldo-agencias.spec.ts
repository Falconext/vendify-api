import { agenciaDesdeEtiqueta } from './respaldo-agencias';

describe('agencias del historial de despachos', () => {
  it('parte la etiqueta guardada', () => {
    expect(agenciaDesdeEtiqueta('108', 'CARABAYLLO ESTABLO - LIMA - LIMA')).toMatchObject({
      terId: '108', nombre: 'CARABAYLLO ESTABLO', provincia: 'LIMA', departamento: 'LIMA', label: 'CARABAYLLO ESTABLO - LIMA - LIMA',
    });
  });
  it('etiqueta corta o solo nombre', () => {
    expect(agenciaDesdeEtiqueta('5', 'ILO')).toMatchObject({ nombre: 'ILO', provincia: '', departamento: '', label: 'ILO' });
  });
});
