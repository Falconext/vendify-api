import { agenciaParaAviso, nombreDeOtraAgencia, normalizarAgenciaTransporte } from './agencia-transporte';
import { destinoDelEnvio } from './destino-envio';

describe('Envío por otra agencia (Cavassa, Emtrafesa…)', () => {
  it('el panel y los reportes muestran el nombre de la agencia', () => {
    expect(nombreDeOtraAgencia('OTRA_AGENCIA', '  Cavassa   Cargo ')).toBe('Cavassa Cargo');
    expect(nombreDeOtraAgencia('OTRA_AGENCIA', '')).toBe('Otra agencia');
    expect(nombreDeOtraAgencia('SHALOM_PRO', 'Cavassa')).toBeNull();
  });

  it('el aviso de llegada dice a qué agencia ir aunque solo pongan la ciudad', () => {
    expect(agenciaParaAviso('Arequipa', 'OTRA_AGENCIA', 'Cavassa Cargo')).toBe('Cavassa Cargo – Arequipa');
    expect(agenciaParaAviso('Emtrafesa Trujillo', 'OTRA_AGENCIA', 'Emtrafesa')).toBe('Emtrafesa Trujillo');
    expect(agenciaParaAviso('', 'OTRA_AGENCIA', 'Cavassa Cargo')).toBe('Cavassa Cargo');
    expect(agenciaParaAviso('Shalom Cusco', 'SHALOM_PRO', null)).toBe('Shalom Cusco');
    expect(agenciaParaAviso('', 'PROPIOS', null)).toBe('la agencia');
  });

  it('cuenta como envío por agencia (textos de provincia)', () => {
    expect(destinoDelEnvio({ transportista: 'OTRA_AGENCIA' })).toBe('AGENCIA');
  });

  it('normaliza el nombre y lo corta a 80', () => {
    expect(normalizarAgenciaTransporte('   ')).toBeNull();
    expect(normalizarAgenciaTransporte('x'.repeat(90))).toHaveLength(80);
  });
});
