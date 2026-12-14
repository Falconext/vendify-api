import {
  camposDesdePaquete,
  LIMITES_TAMANO_SHALOM,
  paqueteSugerido,
  tamanoShalomPara,
} from './paquete-sugerido';

const taladro = { descripcion: 'Taladro', pesoGramos: 1200, altoCm: 8, anchoCm: 20, largoCm: 25 };
const brocas = { descripcion: 'Juego de brocas', pesoGramos: 300, altoCm: 2, anchoCm: 10, largoCm: 15 };

describe('paqueteSugerido', () => {
  it('suma el peso y apila los productos en una caja', () => {
    const p = paqueteSugerido([
      { ...taladro, cantidad: 1 },
      { ...brocas, cantidad: 2 },
    ]);
    expect(p.pesoKg).toBe(1.8);
    expect(p.largoCm).toBe(25);
    expect(p.anchoCm).toBe(20);
    expect(p.altoCm).toBe(12);
    expect(p.volumenCm3).toBe(6000);
    expect(p.completos).toBe(true);
    expect(p.sinDatos).toEqual([]);
    expect(p.shalomTamano).toBe('XS');
  });

  it('redondea el peso a 2 decimales y acepta Decimal o texto', () => {
    const p = paqueteSugerido([
      { cantidad: '3', descripcion: 'Tornillo', pesoGramos: { toString: () => '3.335' }, altoCm: '1', anchoCm: '1', largoCm: '1' },
    ]);
    expect(p.pesoKg).toBe(0.01);
    expect(p.altoCm).toBe(3);
  });

  it('una variante sin dato propio usa el de su producto padre', () => {
    const p = paqueteSugerido([
      {
        cantidad: 1,
        descripcion: 'Guante - L',
        pesoGramos: null,
        altoCm: 4,
        padre: { pesoGramos: 150, altoCm: 3, anchoCm: 12, largoCm: 25 },
      },
    ]);
    expect(p.pesoKg).toBe(0.15);
    // El alto propio de la variante manda sobre el del padre.
    expect([p.largoCm, p.anchoCm, p.altoCm]).toEqual([25, 12, 4]);
    expect(p.completos).toBe(true);
  });

  it('con un producto sin datos calcula lo que puede y no sugiere tamaño', () => {
    const p = paqueteSugerido([
      { ...taladro, cantidad: 1 },
      { cantidad: 1, descripcion: 'Cinta métrica', pesoGramos: 200 },
      { cantidad: 2, descripcion: 'Lija', altoCm: 1, anchoCm: 10, largoCm: 10 },
    ]);
    expect(p.pesoKg).toBe(1.4);
    expect([p.largoCm, p.anchoCm, p.altoCm]).toEqual([25, 20, 10]);
    expect(p.completos).toBe(false);
    expect(p.sinDatos).toEqual(['Cinta métrica', 'Lija']);
    expect(p.shalomTamano).toBeNull();
  });

  it('sin ningún dato devuelve todo en null', () => {
    const p = paqueteSugerido([{ cantidad: 2, descripcion: 'Clavo' }, { cantidad: 1, descripcion: 'Clavo' }]);
    expect(p).toEqual({
      pesoKg: null,
      altoCm: null,
      anchoCm: null,
      largoCm: null,
      volumenCm3: null,
      completos: false,
      sinDatos: ['Clavo'],
      shalomTamano: null,
    });
  });

  it('sin líneas (o con cantidad 0) no está completo', () => {
    expect(paqueteSugerido([]).completos).toBe(false);
    expect(paqueteSugerido([{ ...taladro, cantidad: 0 }]).pesoKg).toBeNull();
  });

  it('un 0 guardado cuenta como dato faltante', () => {
    const p = paqueteSugerido([{ ...taladro, pesoGramos: 0, cantidad: 1 }]);
    expect(p.pesoKg).toBeNull();
    expect(p.sinDatos).toEqual(['Taladro']);
  });
});

describe('tamanoShalomPara', () => {
  it('la tabla va de menor a mayor', () => {
    const volumen = LIMITES_TAMANO_SHALOM.map((t) => t.ladosCm[0] * t.ladosCm[1] * t.ladosCm[2]);
    expect([...volumen].sort((a, b) => a - b)).toEqual(volumen);
    const pesos = LIMITES_TAMANO_SHALOM.map((t) => t.pesoMaxKg);
    expect([...pesos].sort((a, b) => a - b)).toEqual(pesos);
  });

  it('elige el más chico en el que entra, girando la caja', () => {
    expect(tamanoShalomPara(0.5, [12, 20, 15])).toBe('XXS');
    expect(tamanoShalomPara(0.5, [10, 10, 25])).toBe('XS');
  });

  it('el peso también sube de tamaño', () => {
    expect(tamanoShalomPara(5, [10, 10, 10])).toBe('S');
  });

  it('nunca sugiere SOBRE y devuelve null si no entra en ninguno', () => {
    expect(tamanoShalomPara(0.01, [1, 1, 1])).toBe('XXS');
    expect(tamanoShalomPara(1, [120, 10, 10])).toBeNull();
    expect(tamanoShalomPara(80, [10, 10, 10])).toBeNull();
  });
});

describe('camposDesdePaquete', () => {
  const paquete = paqueteSugerido([{ ...taladro, cantidad: 1 }]);
  const idDeTamano = (key: string) => ({ XS: 900003, S: 900004 } as Record<string, number>)[key];

  it('llena lo que nadie escribió ni está guardado', () => {
    expect(camposDesdePaquete(paquete, {}, null, { esShalom: true, idDeTamano })).toEqual({
      pesoKg: 1.2,
      altoCm: 8,
      anchoCm: 20,
      largoCm: 25,
      shalomTipoProducto: 900003,
    });
  });

  it('no pisa lo que escribió el usuario', () => {
    const campos = camposDesdePaquete(
      paquete,
      { pesoKg: 5, shalomTipoProducto: 900006, altoCm: 50 },
      null,
      { esShalom: true, idDeTamano },
    );
    expect(campos).toEqual({});
  });

  it('no pisa lo ya guardado en el despacho', () => {
    const campos = camposDesdePaquete(
      paquete,
      {},
      { pesoKg: 2, shalomTipoProducto: 900005, altoCm: null, anchoCm: null, largoCm: null },
      { esShalom: true, idDeTamano },
    );
    expect(campos).toEqual({ altoCm: 8, anchoCm: 20, largoCm: 25 });
  });

  it('el tamaño solo se propone si el envío va por Shalom', () => {
    const campos = camposDesdePaquete(paquete, {}, null, { esShalom: false, idDeTamano });
    expect(campos.shalomTipoProducto).toBeUndefined();
    expect(campos.pesoKg).toBe(1.2);
  });

  it('con datos incompletos solo llena lo calculado', () => {
    const parcial = paqueteSugerido([{ cantidad: 1, descripcion: 'Cinta', pesoGramos: 40 }]);
    expect(camposDesdePaquete(parcial, {}, null, { esShalom: true, idDeTamano })).toEqual({ pesoKg: 0.1 });
  });
});
