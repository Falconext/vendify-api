import { rastreoPublico } from './rastreo-publico';

describe('rastreo público del courier', () => {
  it('Olva: el número va en la URL', () => {
    expect(rastreoPublico('OLVA', '26-1211221')?.url).toBe('https://tracking.olvacourier.com/?tracking=26-1211221');
  });
  it('Shalom: página /rastrea con N° de orden y código', () => {
    const r = rastreoPublico('SHALOM_PRO', '12345678', 'AB12');
    expect(r?.url).toBe('https://shalom.com.pe/rastrea');
    expect(r?.texto).toMatch(/N° de orden 12345678 y el código AB12/);
  });
  it('sin número u otro courier: nada', () => {
    expect(rastreoPublico('OLVA', '')).toBeNull();
    expect(rastreoPublico('PROPIOS', '123')).toBeNull();
  });
});
