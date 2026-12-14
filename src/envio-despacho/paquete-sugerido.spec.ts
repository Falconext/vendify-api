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
    expect(p.shalomTamano).toBe('S');
    expect(p.tamanoSegun).toBe('PESO_Y_MEDIDAS');
    expect(p.excedeShalom).toBe(false);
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

  it('tabla de Shalom Pro (registro individual, 03-12): XXS 250 g … L 10 kg y 42×30×23', () => {
    expect(LIMITES_TAMANO_SHALOM.map((t) => [t.key, t.pesoMaxKg, t.ladosCm.join('x')])).toEqual([
      ['XXS', 0.25, '15x10x10'],
      ['XS', 0.5, '15x20x12'],
      ['S', 2, '20x30x12'],
      ['M', 5, '24x30x20'],
      ['L', 10, '42x30x23'],
    ]);
  });

  it('sin medidas pero con todos los pesos: elige el tamaño por peso', () => {
    const p = paqueteSugerido([
      { cantidad: 2, descripcion: 'Disco de corte', pesoGramos: 600 },
      { cantidad: 1, descripcion: 'Guantes', pesoGramos: 300, altoCm: 2, anchoCm: 10, largoCm: 20 },
    ]);
    expect(p.pesoKg).toBe(1.5);
    expect(p.completos).toBe(false);
    expect(p.sinPeso).toEqual([]);
    expect(p.sinDatos).toEqual(['Disco de corte']);
    expect(p.shalomTamano).toBe('S');
    expect(p.tamanoSegun).toBe('PESO');
  });

  it('PUNTO FERRETERO: cortadora 20 kg + máscara 1 kg = 21 kg, no entra en el L → sugiere OTRA MEDIDA', () => {
    const p = paqueteSugerido([
      { cantidad: 1, descripcion: 'CORTADORA DE PLASMA CUT 60 REDBO', pesoGramos: 20000 },
      { cantidad: 1, descripcion: 'MASCARAS DE SOLDAR XTD', pesoGramos: 1000 },
    ]);
    expect(p.pesoKg).toBe(21);
    expect(p.shalomTamano).toBe('OTRA');
    expect(p.tamanoSegun).toBe('PESO');
    expect(p.excedeShalom).toBe(true);
  });

  it('liviano pero más grande que la caja L → Otra medida', () => {
    const p = paqueteSugerido([{ cantidad: 1, descripcion: 'Escalera', pesoGramos: 4000, altoCm: 10, anchoCm: 40, largoCm: 150 }]);
    expect(p.shalomTamano).toBe('OTRA');
    expect(p.excedeShalom).toBe(true);
  });

  it('a un producto le falta el peso: no se adivina tamaño ni se avisa exceso', () => {
    const p = paqueteSugerido([
      { cantidad: 1, descripcion: 'Taladro', pesoGramos: 1200 },
      { cantidad: 1, descripcion: 'Brocas' },
    ]);
    expect(p.sinPeso).toEqual(['Brocas']);
    expect(p.shalomTamano).toBeNull();
    expect(p.excedeShalom).toBe(false);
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
      sinPeso: ['Clavo'],
      shalomTamano: null,
      tamanoSegun: null,
      excedeShalom: false,
      nroPaquetes: null,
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

describe('paqueteSugerido: N° de paquetes', () => {
  const escalera = { descripcion: 'Escalera', pesoGramos: 8000, altoCm: 10, anchoCm: 50, largoCm: 200, paquetesEnvio: 2 };

  it('sin ningún producto con paquetes propios no sugiere nada', () => {
    expect(paqueteSugerido([{ ...taladro, cantidad: 3 }]).nroPaquetes).toBeNull();
  });

  it('multiplica los paquetes de cada unidad por la cantidad', () => {
    expect(paqueteSugerido([{ ...escalera, cantidad: 3 }]).nroPaquetes).toBe(6);
  });

  it('los productos sin el dato suman UNA caja común, no una por unidad', () => {
    const p = paqueteSugerido([
      { ...escalera, cantidad: 1 },
      { ...taladro, cantidad: 2 },
      { ...brocas, cantidad: 5 },
    ]);
    expect(p.nroPaquetes).toBe(3);
  });

  it('una variante sin el dato usa el de su producto padre', () => {
    const p = paqueteSugerido([{ cantidad: 2, descripcion: 'Escalera roja', padre: { paquetesEnvio: 3 } }]);
    expect(p.nroPaquetes).toBe(6);
  });

  it('cantidad fraccionada cuenta como unidad completa', () => {
    expect(paqueteSugerido([{ ...escalera, cantidad: 1.5 }]).nroPaquetes).toBe(4);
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
    expect(tamanoShalomPara(0.2, [9, 14, 10])).toBe('XXS');
    expect(tamanoShalomPara(0.2, [10, 10, 18])).toBe('XS');
    expect(tamanoShalomPara(1.5, [12, 30, 20])).toBe('S');
  });

  it('el peso también sube de tamaño', () => {
    expect(tamanoShalomPara(3, [10, 10, 10])).toBe('M');
    expect(tamanoShalomPara(10, [10, 10, 10])).toBe('L');
    expect(tamanoShalomPara(10.01, [10, 10, 10])).toBeNull();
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
      shalomTipoProducto: 900004,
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

  describe('N° de paquetes', () => {
    const conBultos = paqueteSugerido([{ ...taladro, paquetesEnvio: 2, cantidad: 2 }]);

    it('se completa si no vino en el pedido y lo guardado sigue en 1', () => {
      expect(camposDesdePaquete(conBultos, {}, { nroPaquetes: 1 }, { esShalom: false, idDeTamano }).nroPaquetes).toBe(4);
    });

    it('respeta el número que mandó la pantalla, aunque sea 1', () => {
      expect(camposDesdePaquete(conBultos, { nroPaquetes: 1 }, null, { esShalom: false, idDeTamano }).nroPaquetes).toBeUndefined();
    });

    it('no pisa un número mayor a 1 ya guardado', () => {
      expect(camposDesdePaquete(conBultos, {}, { nroPaquetes: 3 }, { esShalom: false, idDeTamano }).nroPaquetes).toBeUndefined();
    });

    it('un solo paquete no cambia nada', () => {
      const uno = paqueteSugerido([{ ...taladro, paquetesEnvio: 1, cantidad: 1 }]);
      expect(camposDesdePaquete(uno, {}, null, { esShalom: false, idDeTamano }).nroPaquetes).toBeUndefined();
    });
  });

  it('con datos incompletos solo llena lo calculado', () => {
    const parcial = paqueteSugerido([{ cantidad: 1, descripcion: 'Cinta', pesoGramos: 40 }]);
    expect(camposDesdePaquete(parcial, {}, null, { esShalom: true, idDeTamano })).toEqual({ pesoKg: 0.1 });
  });
});
