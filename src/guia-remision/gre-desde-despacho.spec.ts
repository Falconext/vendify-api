import { armarGreDesdeDespacho, courierDelDespacho, TRANSPORTISTA_COURIER, ubigeoPorNombres } from './gre-desde-despacho';

const base = () => ({
  comprobanteId: 4823,
  courier: 'SHALOM' as const,
  prefill: {
    clienteId: 6976,
    destinatarioTipoDoc: '6',
    destinatarioNumDoc: '',
    destinatarioRazonSocial: 'CLIENTES VARIOS',
    observaciones: 'Ref. NOTA DE VENTA NV01-00000244',
    documentosRelacionados: [],
    detalles: [{ productoId: 8178, codigoProducto: 'T1', descripcion: 'Turrón', cantidad: 2, unidadMedida: 'NIU' }],
  },
  envio: {
    nombreDestinatario: 'ORTEGA ROLDAN, DIEGO JESUS',
    dniDestinatario: '47065472',
    nroPaquetes: 1,
    pesoKg: null,
    shalomTamano: 'XS',
    nroOrden: '104643960',
    agenciaDestino: 'CARABAYLLO ESTABLO - LIMA - LIMA',
  },
  agencia: { nombre: 'CARABAYLLO ESTABLO', direccion: 'AV. TUPAC AMARU 441', ubigeo: '150106' },
  partida: { direccion: 'Cal. Los Crisantemos Mz N Lt 13', ubigeo: '150143', codigoEstablecimiento: '0000' },
  remitente: { ruc: '20601811333', razonSocial: 'INVERSIONES SUMAQ', direccion: 'Cal. Los Crisantemos' },
  hoy: '2026-11-20',
});

describe('courierDelDespacho', () => {
  it('por agencia elegida o por transportista', () => {
    expect(courierDelDespacho({ shalomAgenciaDestinoId: '108' })).toBe('SHALOM');
    expect(courierDelDespacho({ transportista: 'SHALOM_PRO' })).toBe('SHALOM');
    expect(courierDelDespacho({ olvaAgenciaDestinoCodigo: '344' })).toBe('OLVA');
    expect(courierDelDespacho({ transportista: 'OLVA' })).toBe('OLVA');
    expect(courierDelDespacho({ transportista: 'MOTORIZADO' })).toBeNull();
  });
});

describe('armarGreDesdeDespacho', () => {
  it('guía completa y sin faltantes: destinatario del despacho, Shalom de transportista, llegada en la agencia', () => {
    const { dto, faltantes } = armarGreDesdeDespacho(base());
    expect(faltantes).toEqual([]);
    expect(dto).toMatchObject({
      tipoTraslado: '01',
      modoTransporte: '01',
      comprobanteOrigenId: 4823,
      destinatarioTipoDoc: '1',
      destinatarioNumDoc: '47065472',
      destinatarioRazonSocial: 'ORTEGA ROLDAN, DIEGO JESUS',
      transportistaRuc: TRANSPORTISTA_COURIER.SHALOM.ruc,
      transportistaRazonSocial: 'SHALOM EMPRESARIAL S.A.C.',
      llegadaUbigeo: '150106',
      llegadaDireccion: 'AV. TUPAC AMARU 441',
      partidaCodigoEstablecimiento: '0000',
      pesoTotal: 1,
      numeroBultos: 1,
      fechaEmision: '2026-11-20',
      fechaInicioTraslado: '2026-11-20',
    });
    expect(dto).not.toHaveProperty('clienteId');
    expect(dto.observaciones).toBe('Ref. NOTA DE VENTA NV01-00000244 · Envío por Shalom a la agencia CARABAYLLO ESTABLO · Orden Shalom 104643960');
  });

  it('sin destinatario válido en el despacho usa el cliente de la venta', () => {
    const e = base();
    e.envio.dniDestinatario = '00000000';
    e.prefill.destinatarioNumDoc = '20123456789';
    e.prefill.destinatarioRazonSocial = 'FERRETERIA SAC';
    const { dto } = armarGreDesdeDespacho(e);
    expect(dto).toMatchObject({ destinatarioTipoDoc: '6', destinatarioNumDoc: '20123456789', clienteId: 6976 });
  });

  it('peso: productos > despacho > tamaño Shalom', () => {
    const e = base();
    expect(armarGreDesdeDespacho({ ...e, envio: { ...e.envio, shalomTamano: 'M' } }).dto.pesoTotal).toBe(5);
    expect(armarGreDesdeDespacho({ ...e, envio: { ...e.envio, pesoKg: 3.2 } }).dto.pesoTotal).toBe(3.2);
    expect(armarGreDesdeDespacho({ ...e, prefill: { ...e.prefill, pesoTotal: 0.75 } }).dto.pesoTotal).toBe(0.75);
  });

  it('Olva de transportista', () => {
    const { dto } = armarGreDesdeDespacho({ ...base(), courier: 'OLVA' });
    expect(dto).toMatchObject({ transportistaRuc: '20100686814', transportistaRazonSocial: 'OLVA COURIER S.A.C' });
    expect(dto.observaciones).toContain('Envío por Olva');
  });

  it('sin agencia ni ubigeo de llegada: lo dice como faltante', () => {
    const { faltantes } = armarGreDesdeDespacho({ ...base(), agencia: null });
    expect(faltantes[0]).toMatch(/agencia Shalom de destino/);
    expect(faltantes).toContain('el ubigeo del punto de llegada');
  });

  it('sin documento de nadie: falta el documento del destinatario', () => {
    const e = base();
    e.envio.dniDestinatario = '';
    expect(armarGreDesdeDespacho(e).faltantes).toContain('el documento del destinatario');
  });
});

describe('ubigeoPorNombres', () => {
  const tabla = [
    { codigo: '150101', departamento: 'Lima', provincia: 'Lima', distrito: 'Lima' },
    { codigo: '150106', departamento: 'Lima', provincia: 'Lima', distrito: 'Carabayllo' },
    { codigo: '100101', departamento: 'Huánuco', provincia: 'Huánuco', distrito: 'Huánuco' },
  ];
  it('exacto, sin tildes ni mayúsculas', () => {
    expect(ubigeoPorNombres(tabla, 'LIMA', 'LIMA', 'CARABAYLLO')).toBe('150106');
    expect(ubigeoPorNombres(tabla, 'HUANUCO', 'HUANUCO', 'HUANUCO')).toBe('100101');
  });
  it('distrito desconocido → capital de la provincia; provincia desconocida → null', () => {
    expect(ubigeoPorNombres(tabla, 'LIMA', 'LIMA', 'ZONA RARA')).toBe('150101');
    expect(ubigeoPorNombres(tabla, 'LIMA', 'CAÑETE', 'MALA')).toBeNull();
  });
});
