import {
  calcularEnvio,
  costoEnvioDelPedido,
  envioPublico,
  exigirDistrito,
  leerZonasEnvio,
  MENSAJES_ENVIO,
  validarZonasEnvio,
} from './envio-tienda.util';

describe('envío de la tienda', () => {
  const empresa = { costoEnvioFijo: 15, envioGratisDesdeSoles: 100 };

  it('cobra el costo fijo bajo el umbral y nada al alcanzarlo', () => {
    expect(costoEnvioDelPedido(empresa, 'ENVIO', 99)).toBe(15);
    expect(costoEnvioDelPedido(empresa, 'ENVIO', 100)).toBe(0);
  });

  it('sin umbral nunca es gratis por monto', () => {
    expect(costoEnvioDelPedido({ costoEnvioFijo: 15, envioGratisDesdeSoles: 0 }, 'ENVIO', 900)).toBe(15);
  });

  it('el recojo no paga envío', () => {
    expect(costoEnvioDelPedido(empresa, 'RECOJO', 10)).toBe(0);
  });

  it('a coordinar no cobra aunque haya un costo guardado', () => {
    expect(costoEnvioDelPedido({ ...empresa, envioACoordinar: true }, 'ENVIO', 10)).toBe(0);
  });

  it('a coordinar no expone costo, umbral ni zonas en la tienda', () => {
    expect(envioPublico({ ...empresa, envioACoordinar: true, zonasEnvio: ZONAS })).toEqual({
      costoEnvioFijo: 0,
      envioGratisDesdeSoles: 0,
      envioACoordinar: true,
      tieneZonas: false,
      zonasEnvio: [],
    });
    expect(envioPublico(empresa)).toEqual({ ...empresa, tieneZonas: false, zonasEnvio: [] });
  });
});

const MIRAFLORES = '150122';
const SAN_ISIDRO = '150131';
const COMAS = '150110';
const CALLAO = '070101';
const AREQUIPA = '040101';

const ZONAS = [
  { id: 'centro', nombre: 'Lima centro', costo: 8, gratisDesde: null, tiempo: '24 horas', distritos: [MIRAFLORES, SAN_ISIDRO] },
  { id: 'norte', nombre: 'Lima norte', costo: 12, gratisDesde: 0, tiempo: null, distritos: [COMAS] },
  { id: 'callao', nombre: 'Callao', costo: 15, gratisDesde: 300, tiempo: '48 horas', distritos: [CALLAO] },
];

describe('envío por zona/distrito', () => {
  const conZonas = { costoEnvioFijo: 25, envioGratisDesdeSoles: 150, zonasEnvio: ZONAS };

  it('cada distrito paga la tarifa de su zona', () => {
    expect(calcularEnvio(conZonas, 'ENVIO', 50, MIRAFLORES)).toMatchObject({ costo: 8, disponible: true, zona: { id: 'centro' } });
    expect(costoEnvioDelPedido(conZonas, 'ENVIO', 50, COMAS)).toBe(12);
    expect(costoEnvioDelPedido(conZonas, 'ENVIO', 50, CALLAO)).toBe(15);
  });

  it('"gratis desde" de la zona: null hereda el general, 0 nunca es gratis, un monto manda', () => {
    expect(costoEnvioDelPedido(conZonas, 'ENVIO', 150, MIRAFLORES)).toBe(0);
    expect(costoEnvioDelPedido(conZonas, 'ENVIO', 999, COMAS)).toBe(12);
    expect(costoEnvioDelPedido(conZonas, 'ENVIO', 200, CALLAO)).toBe(15);
    expect(costoEnvioDelPedido(conZonas, 'ENVIO', 300, CALLAO)).toBe(0);
  });

  it('distrito sin zona: costo fijo general, o sin delivery si la tienda solo envía a sus zonas', () => {
    expect(calcularEnvio(conZonas, 'ENVIO', 50, AREQUIPA)).toEqual({ costo: 25, zona: null, disponible: true });
    expect(calcularEnvio({ ...conZonas, envioSoloZonas: true }, 'ENVIO', 50, AREQUIPA)).toEqual({ costo: 0, zona: null, disponible: false });
  });

  it('sin distrito elegido todavía se muestra el costo general', () => {
    expect(calcularEnvio({ ...conZonas, envioSoloZonas: true }, 'ENVIO', 50)).toEqual({ costo: 25, zona: null, disponible: true });
  });

  it('recojo y a coordinar no cobran aunque haya zonas', () => {
    expect(costoEnvioDelPedido(conZonas, 'RECOJO', 50, MIRAFLORES)).toBe(0);
    expect(costoEnvioDelPedido({ ...conZonas, envioACoordinar: true }, 'ENVIO', 50, MIRAFLORES)).toBe(0);
  });

  it('el pedido exige distrito solo si hay zonas, y dentro de zona si la tienda lo pide', () => {
    expect(() => exigirDistrito({ costoEnvioFijo: 15 }, null)).not.toThrow();
    expect(() => exigirDistrito(conZonas, null)).toThrow(MENSAJES_ENVIO.elegirDistrito);
    expect(() => exigirDistrito(conZonas, AREQUIPA)).not.toThrow();
    expect(() => exigirDistrito({ ...conZonas, envioSoloZonas: true }, AREQUIPA)).toThrow(MENSAJES_ENVIO.fueraDeZona);
    expect(() => exigirDistrito({ ...conZonas, envioSoloZonas: true }, MIRAFLORES)).not.toThrow();
    expect(() => exigirDistrito({ ...conZonas, envioACoordinar: true }, null)).not.toThrow();
  });

  it('la tienda pública ve las zonas sin la lista de distritos', () => {
    const pub = envioPublico(conZonas);
    expect(pub.tieneZonas).toBe(true);
    expect(pub.zonasEnvio[0]).toEqual({ id: 'centro', nombre: 'Lima centro', costo: 8, gratisDesde: null, tiempo: '24 horas' });
    expect(JSON.stringify(pub)).not.toContain(MIRAFLORES);
  });
});

describe('validar zonas desde el panel', () => {
  it('limpia: costos redondeados, distritos válidos y sin repetir', () => {
    const [z] = validarZonasEnvio([
      { nombre: '  Lima centro ', costo: '8.456', gratisDesde: '', distritos: [MIRAFLORES, MIRAFLORES, 'xx', 150131] },
    ]);
    expect(z).toEqual({ id: 'zona-1', nombre: 'Lima centro', costo: 8.46, gratisDesde: null, tiempo: null, distritos: [MIRAFLORES, SAN_ISIDRO] });
  });

  it('rechaza un distrito en dos zonas, zonas sin nombre o sin distritos', () => {
    expect(() =>
      validarZonasEnvio([
        { nombre: 'A', costo: 5, distritos: [MIRAFLORES] },
        { nombre: 'B', costo: 7, distritos: [MIRAFLORES] },
      ]),
    ).toThrow('Un distrito está en dos zonas ("A" y "B")');
    expect(() => validarZonasEnvio([{ nombre: '', costo: 5, distritos: [MIRAFLORES] }])).toThrow('no tiene nombre');
    expect(() => validarZonasEnvio([{ nombre: 'A', costo: 5, distritos: [] }])).toThrow('Agrega al menos un distrito');
    expect(() => validarZonasEnvio([{ nombre: 'A', costo: -1, distritos: [MIRAFLORES] }])).toThrow('no es válido');
  });

  it('ids únicos aunque el panel mande repetidos; null/[] = sin zonas', () => {
    const zonas = validarZonasEnvio([
      { id: 'x', nombre: 'A', costo: 5, distritos: [MIRAFLORES] },
      { id: 'x', nombre: 'B', costo: 7, distritos: [COMAS] },
    ]);
    expect(new Set(zonas.map((z) => z.id)).size).toBe(2);
    expect(validarZonasEnvio(null)).toEqual([]);
    expect(validarZonasEnvio([])).toEqual([]);
  });

  it('lo guardado roto no rompe la tienda', () => {
    expect(leerZonasEnvio('basura')).toEqual([]);
    expect(leerZonasEnvio([null, { nombre: 'Sin distritos', costo: 5, distritos: [] }])).toEqual([]);
  });
});
