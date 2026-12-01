import { Prisma } from '@prisma/client';
import { OCULTO, diferencias, foto, normalizar } from './auditoria.util';

describe('auditoría · diferencias', () => {
  it('devuelve solo lo que cambió', () => {
    const d = diferencias(
      { nombre: 'Polo', precioUnitario: 50, stock: 3 },
      { nombre: 'Polo', precioUnitario: 35, stock: 3 },
    );
    expect(d.campos).toEqual(['precioUnitario']);
    expect(d.antes).toEqual({ precioUnitario: 50 });
    expect(d.despues).toEqual({ precioUnitario: 35 });
  });

  it('un Decimal igual al número no cuenta como cambio', () => {
    const d = diferencias(
      { precioUnitario: new Prisma.Decimal('50.00') },
      { precioUnitario: 50 },
    );
    expect(d.campos).toEqual([]);
  });

  it('mira solo los campos pedidos', () => {
    const d = diferencias(
      { precioUnitario: 50, descripcion: 'a' },
      { precioUnitario: 40, descripcion: 'b' },
      ['precioUnitario'],
    );
    expect(d.campos).toEqual(['precioUnitario']);
  });

  it('un secreto se anota como cambiado, sin el valor', () => {
    const d = diferencias(
      { contrasenaPse: 'vieja', yapeNumero: '900' },
      { contrasenaPse: 'nueva', yapeNumero: '911' },
    );
    expect(d.campos).toEqual(['contrasenaPse', 'yapeNumero']);
    expect(d.antes.contrasenaPse).toBe(OCULTO);
    expect(d.despues.contrasenaPse).toBe(OCULTO);
    expect(JSON.stringify(d)).not.toContain('vieja');
    expect(JSON.stringify(d)).not.toContain('nueva');
    expect(d.despues.yapeNumero).toBe('911');
  });

  it('null, undefined y ausente son lo mismo', () => {
    expect(diferencias({ a: null }, {}).campos).toEqual([]);
    expect(diferencias({ a: undefined }, { a: null }).campos).toEqual([]);
  });

  it('compara listas y objetos por contenido', () => {
    expect(
      diferencias({ c: ['OLVA', 'SHALOM'] }, { c: ['OLVA', 'SHALOM'] }).campos,
    ).toEqual([]);
    expect(
      diferencias({ c: ['OLVA', 'SHALOM'] }, { c: ['OLVA'] }).campos,
    ).toEqual(['c']);
    expect(
      diferencias({ o: { a: 1, b: 2 } }, { o: { b: 2, a: 1 } }).campos,
    ).toEqual([]);
  });
});

describe('auditoría · foto', () => {
  it('tapa los secretos y normaliza fechas y decimales', () => {
    const f = foto({
      nombre: 'Ana',
      password: 'hash',
      total: new Prisma.Decimal('10.5'),
      creadoEn: new Date('2026-12-01T05:00:00.000Z'),
    });
    expect(f).toEqual({
      nombre: 'Ana',
      password: OCULTO,
      total: 10.5,
      creadoEn: '2026-12-01T05:00:00.000Z',
    });
  });

  it('sin registro no hay foto', () => {
    expect(foto(null)).toBeNull();
    expect(normalizar(undefined)).toBeNull();
  });
});
