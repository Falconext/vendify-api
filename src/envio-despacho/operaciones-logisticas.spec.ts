import {
  consolidarProductos,
  distritoEva,
  filaEva,
  filaGeneral,
  agenciaShalomPlantilla,
  esCourierDeAgencia,
  filaShalom,
  metodoCobroEva,
  type OperacionEnvio,
} from './operaciones-logisticas';

const envio = (o: Partial<OperacionEnvio> = {}): OperacionEnvio => ({
  comprobanteId: 1,
  referencia: 'NV01-00000450',
  fechaEmision: '',
  fechaEnvio: '29/10/2026',
  estado: 'Preparando',
  courier: 'PROPIOS',
  courierLabel: 'Reparto propio',
  tipoEnvio: 'DOMICILIO',
  nombre: 'GOMEZ CUEVA KATIA BELZABETH',
  dni: '46531103',
  telefono: '907236450',
  agencia: '',
  distrito: 'San Martín de Porres',
  direccion: 'Av. Perú 123',
  coordenadas: '',
  montoCobrar: 318,
  totalVenta: 318,
  formaPago: 'EFECTIVO',
  tipoVenta: 'CONTRAENTREGA',
  empaquetador: '',
  repartidor: '',
  observaciones: '',
  turno: '',
  nroPaquetes: 1,
  tamano: '',
  revisarProducto: false,
  sede: 'Principal',
  faltan: [],
  items: [
    { codigo: '00022', descripcion: 'TRIPODE SMAR TRACK INTELIGENTE', cantidad: 1, unidad: 'NIU', imagenUrl: null },
    { codigo: '00051', descripcion: 'CABLE DE CARGA RAPIDA', cantidad: 2, unidad: 'NIU', imagenUrl: null },
  ],
  ...o,
});

describe('distrito para Eva Courier', () => {
  it('lo deja como lo lista Eva, sin importar tildes ni mayúsculas', () => {
    expect(distritoEva('San Martín de Porres')).toBe('SAN MARTIN DE PORRES');
    expect(distritoEva('breña')).toBe('BREÑA');
    expect(distritoEva('Pachacamac')).toBe('PACHACÁMAC');
  });

  it('entiende los nombres cortos de siempre', () => {
    expect(distritoEva('Surco')).toBe('SANTIAGO DE SURCO');
    expect(distritoEva('SJL')).toBe('SAN JUAN DE LURIGANCHO');
    expect(distritoEva('Lima')).toBe('CERCADO DE LIMA');
  });

  it('sin distrito y por agencia va como provincia del courier', () => {
    expect(distritoEva('', 'SHALOM_PRO')).toBe('PROVINCIA SHALOM');
    expect(distritoEva('', 'OLVA')).toBe('PROVINCIA OLVA');
  });
});

describe('método de cobro para Eva', () => {
  it('sin monto es solo entregar', () => {
    expect(metodoCobroEva({ montoCobrar: 0, formaPago: 'EFECTIVO', tipoVenta: 'CONTRAENTREGA' })).toBe('SOLO ENTREGAR');
  });
  it('Yape y transferencia van juntos, como en su lista', () => {
    expect(metodoCobroEva({ montoCobrar: 10, formaPago: 'YAPE', tipoVenta: '' })).toBe('TRANSFERENCIA / YAPE');
  });
  it('un cambio se marca como cambio aunque cobre', () => {
    expect(metodoCobroEva({ montoCobrar: 10, formaPago: 'EFECTIVO', tipoVenta: 'CONTRAENTREGA_CAMBIO' })).toBe(
      'CAMBIO / CAMBIO CON COBRO',
    );
  });
});

describe('plantillas', () => {
  it('Eva: las 14 columnas en su orden, con el detalle por línea', () => {
    const fila = filaEva(envio());
    expect(Object.keys(fila)).toHaveLength(14);
    expect(Object.keys(fila)[0]).toBe('(opcional) CÓDIGO PEDIDO');
    expect(fila['DISTRITO ENTREGA']).toBe('SAN MARTIN DE PORRES');
    expect(fila['IMPORTE A COBRAR (S/.)']).toBe(318);
    expect(fila['DESCRIPCION DEL PRODUCTO (especifique el nombre de producto a entregar)']).toBe(
      '1 TRIPODE SMAR TRACK INTELIGENTE\n2 CABLE DE CARGA RAPIDA',
    );
  });

  it('Shalom y Olva no usan repartidor propio; el resto sí', () => {
    for (const c of ['SHALOM_PRO', 'SHALOM_COD', 'shalom', 'OLVA']) expect(esCourierDeAgencia(c)).toBe(true);
    for (const c of ['PROPIOS', 'OTRA_AGENCIA', '', null, undefined]) expect(esCourierDeAgencia(c)).toBe(false);
  });

  it('Shalom: DNI, agencia de destino y tamaño como "PAQUETE XS"', () => {
    const fila = filaShalom(envio({ agencia: 'TAMBOPATA AV UCAYALI', tamano: 'XS', courier: 'SHALOM_PRO' }), 'PRO');
    // Mismas columnas y en el mismo orden que Formato-Pro-Masivo del 05-12-2026.
    expect(Object.keys(fila)).toEqual([
      'DESTINATARIO (DOC)', 'TELF. DESTINATARIO', 'CONTACTO (DOC)', 'TELF. CONTACTO', 'NRO GRR',
      'ORIGEN', 'DESTINO', 'MERCADERIA', 'ALTO', 'ANCHO', 'LARGO', 'PESO', 'CANTIDAD', 'DECLARACION JURADA',
    ]);
    expect(fila['DESTINATARIO (DOC)']).toBe('46531103');
    expect(fila.DESTINO).toBe('TAMBOPATA AV UCAYALI');
    expect(fila.MERCADERIA).toBe('PAQUETE XS');
    expect(fila.ORIGEN).toBe('PRO');
  });

  it('Shalom: las medidas y el peso de cada tamaño son los de su plantilla', () => {
    const medidas = (tamano: string) => {
      const f = filaShalom(envio({ tamano, courier: 'SHALOM_PRO' }), 'PRO');
      return [f.MERCADERIA, f.ALTO, f.ANCHO, f.LARGO, f.PESO];
    };
    expect(medidas('SOBRE')).toEqual(['SOBRE', 0.1, 0.1, 0.15, 0]);
    expect(medidas('XXS')).toEqual(['PAQUETE XXS', 0.15, 0.1, 0.1, 0.25]);
    expect(medidas('XS')).toEqual(['PAQUETE XS', 0.2, 0.15, 0.12, 0.5]);
    expect(medidas('S')).toEqual(['PAQUETE S', 0.3, 0.3, 0.12, 2]);
    expect(medidas('M')).toEqual(['PAQUETE M', 0.3, 0.24, 0.2, 5]);
    expect(medidas('L')).toEqual(['PAQUETE L', 0.42, 0.3, 0.23, 10]);
    // Sin tamaño, vacías como en la plantilla (no un 0 que Shalom tomaría como medida).
    expect(medidas('')).toEqual(['', '', '', '', '']);
  });

  it('Shalom: la agencia va escrita como en la lista de su plantilla', () => {
    // En el despacho se guarda "AGENCIA - PROVINCIA - DEPARTAMENTO"; la plantilla quiere solo la agencia.
    expect(agenciaShalomPlantilla('CHILCA HUANCAYO - HUANCAYO - JUNIN')).toBe('CHILCA HUANCAYO');
    expect(agenciaShalomPlantilla('PRO - LIMA - LIMA')).toBe('PRO');
    // Algunas vienen con doble espacio o espacio duro en la plantilla.
    expect(agenciaShalomPlantilla('TAMBOPATA AV UCAYALI CO - TAMBOPATA - MADRE DE DIOS')).toBe('TAMBOPATA AV UCAYALI  CO');
    expect(agenciaShalomPlantilla('AV ESPERANZA')).toBe('AV  ESPERANZA');
    expect(agenciaShalomPlantilla('Cruz de Motupe - Lima - Lima')).toBe('CRUZ\u00a0DE MOTUPE');
    // Una agencia con guion en su propio nombre no se corta de más.
    expect(agenciaShalomPlantilla('AV LOS VIRREYES - ATE - LIMA - LIMA')).toBe('AV LOS VIRREYES - ATE');
    // Con el id de Shalom manda el id, diga lo que diga el texto guardado.
    expect(agenciaShalomPlantilla('cualquier cosa', '175')).toBe('PRO');
    expect(agenciaShalomPlantilla('cualquier cosa', 175)).toBe('PRO');
    // Un nombre guardado antes de que Shalom le pusiera o quitara el "CO".
    expect(agenciaShalomPlantilla('ABANCAY - ABANCAY - APURIMAC')).toBe('ABANCAY CO');
    expect(agenciaShalomPlantilla('AV PARRA 379 CO - AREQUIPA - AREQUIPA')).toBe('AV PARRA 379');
    // Lo que no está en la plantilla queda como estaba, sin espacios de más.
    expect(agenciaShalomPlantilla('  AGENCIA   NUEVA ')).toBe('AGENCIA NUEVA');
    expect(agenciaShalomPlantilla('')).toBe('');
  });

  it('Shalom: origen por id, destino por id o por nombre, y tamaño por defecto del negocio', () => {
    const origen = { nombre: 'PRO - LIMA - LIMA', id: '175', tamanoDefault: 'XS' };
    const fila = filaShalom(envio({ agencia: 'AV ESPERANZA - LIMA - LIMA', agenciaShalomId: '', tamano: '', courier: 'SHALOM_PRO' }), origen);
    expect(fila.ORIGEN).toBe('PRO');
    expect(fila.DESTINO).toBe('AV  ESPERANZA');
    // Sin tamaño en el despacho, el del negocio, con sus medidas.
    expect([fila.MERCADERIA, fila.ALTO, fila.ANCHO, fila.LARGO, fila.PESO]).toEqual(['PAQUETE XS', 0.2, 0.15, 0.12, 0.5]);
    // El tamaño del despacho manda sobre el del negocio.
    expect(filaShalom(envio({ tamano: 'M', courier: 'SHALOM_PRO' }), origen).MERCADERIA).toBe('PAQUETE M');
    // Sin agencia (entrega a domicilio), la dirección como antes.
    expect(filaShalom(envio({ agencia: '', direccion: 'Av. Lima 123', courier: 'SHALOM_PRO' }), origen).DESTINO).toBe('Av. Lima 123');
  });

  // Gerni 04-12: "Está usando una plantilla antigua" (falta DECLARACION JURADA).
  it('Shalom: declaración jurada con el texto exacto de su lista', () => {
    const decl = (over: any) => filaShalom(envio({ courier: 'SHALOM_PRO', ...over }), 'PRO')['DECLARACION JURADA'];
    expect(decl({ contenido: '', items: [{ codigo: '', descripcion: 'Polo básico', cantidad: 1 }] })).toBe('ROPA (USO PERSONAL)');
    expect(decl({ contenido: 'Zapatillas urbanas' })).toBe('CALZADO (USO PERSONAL)');
    expect(decl({ contenido: 'Taladro percutor' })).toBe('HERRAMIENTAS / FERRETERÍA (USO PERSONAL)');
    expect(decl({ contenido: 'Set de maquillaje' })).toBe('COSMÉTICOS / BISUTERÍA (USO PERSONAL)');
    // Con RUC no es persona natural: Shalom no la pide.
    expect(decl({ dni: '20613466658' })).toBe('');
  });

  it('Shalom: agencias nuevas de la plantilla del 05-12', () => {
    expect(filaShalom(envio({ courier: 'SHALOM_PRO', agencia: 'X', agenciaShalomId: '745' }), 'PRO').DESTINO).toBe('MOCHUMI');
  });

  it('general: marca lo que falta para no despachar a ciegas', () => {
    expect(filaGeneral(envio({ faltan: ['teléfono'] }))['✔ DATOS']).toBe('Faltan: teléfono');
    expect(filaGeneral(envio())['UNIDADES']).toBe(3);
  });
});

describe('picking consolidado', () => {
  it('suma el mismo producto de varios pedidos y ordena por lo que más se saca', () => {
    const r = consolidarProductos([
      envio({ referencia: 'NV01-448' }),
      envio({ referencia: 'NV01-449', items: [{ codigo: '00022', descripcion: 'TRIPODE SMAR TRACK INTELIGENTE', cantidad: 2, unidad: 'NIU', imagenUrl: null }] }),
    ]);
    expect(r[0]).toMatchObject({ codigo: '00022', total: 3, pedidos: ['NV01-448', 'NV01-449'] });
    expect(r[1]).toMatchObject({ codigo: '00051', total: 2, pedidos: ['NV01-448'] });
  });
});
