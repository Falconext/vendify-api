import { ShalomService, documentoParaGuia, partirNombreSinReniec } from './shalom.service';
import { BadRequestException } from '@nestjs/common';

/**
 * QA del servicio Shalom: toda falconext-mype usa el proveedor api.shalom-api.lat
 * (`ShalomLatService`). El proveedor legacy quedó retirado.
 */
describe('ShalomService (proveedor único api.shalom-api.lat)', () => {
  const makeLat = () => ({
    getAgencias: jest.fn().mockResolvedValue({ success: true, data: [], total: 0 }),
    track: jest.fn().mockResolvedValue({ success: true, search: {}, statuses: {} }),
    quote: jest.fn().mockResolvedValue({ ok: true }),
    catalogoProductos: jest.fn().mockResolvedValue({}),
    createOrder: jest.fn().mockResolvedValue({
      data: { orderNumber: '66479331', orderCode: '3KTH' },
    }),
    crearInstancia: jest.fn().mockResolvedValue({ instanceId: 'inst-1' }),
    loginInstancia: jest.fn().mockResolvedValue({ ok: true }),
    pendingShipments: jest.fn().mockResolvedValue({ data: [] }),
    eliminarInstancia: jest.fn().mockResolvedValue({ success: true }),
    consultarDni: jest.fn().mockResolvedValue({
      data: { nombres: 'JOSE CARLOS', apellidoPaterno: 'MENDOZA', apellidoMaterno: 'BUSTAMANTE' },
    }),
    ticketImage: jest
      .fn()
      .mockResolvedValue({ buffer: Buffer.from('png'), contentType: 'image/png' }),
    label: jest
      .fn()
      .mockResolvedValue({ buffer: Buffer.from('pdf'), contentType: 'application/pdf' }),
  });
  const makePrisma = () => ({
    empresa: { findUnique: jest.fn(), update: jest.fn() },
    envioDespacho: {
      findFirst: jest.fn(),
      update: jest.fn(),
      findUnique: jest.fn(),
      // Historial de claves de retiro (estadoClavesRetiro): sin guías recientes.
      findMany: jest.fn().mockResolvedValue([]),
    },
  });

  // Agencia tal como la devuelve el proveedor ya normalizada por ShalomLatService.
  const agencia = (terId: string, nombre: string) => ({
    terId,
    nombre,
    departamento: 'CUSCO',
    provincia: 'CUSCO',
    distrito: 'WANCHAQ',
    estado: 'ACTIVO',
    aereo: false,
    label: `${nombre} - CUSCO - CUSCO`,
  });

  const empresaCorporativa = (extra: Record<string, unknown> = {}) => ({
    id: 100,
    nombreComercial: 'Tienda Demo',
    razonSocial: 'Tienda Demo SAC',
    shalomEmail: 'demo@tienda.com',
    shalomPassword: 'secreta',
    shalomInstanceId: 'inst-1',
    shalomInstanceNombre: 'Tienda Demo',
    shalomInstanceEstado: 'CONECTADA',
    shalomInstanceError: null,
    shalomInstanceSyncAt: new Date(),
    shalomSecurityCode: null,
    shalomAgenciaOrigenId: '7',
    shalomAgenciaOrigenNombre: 'Lima Centro - LIMA - LIMA',
    // El gate ya no mira el NOMBRE del plan sino sus características
    // (Sistema → Planes), así que el fixture trae la fila de PlanFeature.
    plan: {
      nombre: 'CORPORATIVO',
      features: [{ featureKey: 'tieneShalomGuias', enabled: true }],
    },
    ...extra,
  });

  const build = () => {
    const lat = makeLat();
    const prisma = makePrisma();
    const svc = new ShalomService(prisma as any, lat as any);
    return { svc, lat, prisma };
  };

  it('getAgencias/track delegan en el proveedor lat', async () => {
    const { svc, lat } = build();
    await svc.getAgencias(100);
    await svc.track('66479331', '3KTH', 100);
    expect(lat.getAgencias).toHaveBeenCalledTimes(1);
    expect(lat.track).toHaveBeenCalledWith('66479331', '3KTH', 100);
  });

  it('funciona sin empresaId', async () => {
    const { svc, lat } = build();
    await svc.getAgencias(undefined);
    expect(lat.getAgencias).toHaveBeenCalledTimes(1);
  });

  it('comprobante: passthrough de { buffer, contentType } del proveedor', async () => {
    const { svc, prisma } = build();
    prisma.empresa.findUnique.mockResolvedValue({ shalomInstanceId: 'inst-1' });
    const r = await svc.ticketImage('66479331', '3KTH', 400);
    expect(Buffer.isBuffer(r.buffer)).toBe(true);
    expect(r.contentType).toBe('image/png');
  });

  it('comprobante: envía la cuenta Pro y el ose_id, sin importar el estado de la guía', async () => {
    const { svc, prisma, lat } = build();
    prisma.empresa.findUnique.mockResolvedValue({ shalomInstanceId: 'inst-1' });
    await svc.ticketImage('101510298', 'WNMH', 86, '104982094');
    expect(lat.ticketImage).toHaveBeenCalledWith('101510298', 'WNMH', 'inst-1', '104982094');
  });

  it('comprobante: un oseId que no es numérico no se envía', async () => {
    const { svc, prisma, lat } = build();
    prisma.empresa.findUnique.mockResolvedValue({ shalomInstanceId: 'inst-1' });
    await svc.ticketImage('101510298', 'WNMH', 86, '1&instanceId=otra');
    expect(lat.ticketImage).toHaveBeenCalledWith('101510298', 'WNMH', 'inst-1', undefined);
  });

  it('comprobante: sin cuenta Pro conectada pide conectarla, sin llamar a Shalom', async () => {
    const { svc, prisma, lat } = build();
    prisma.empresa.findUnique.mockResolvedValue({ shalomInstanceId: null });
    await expect(svc.ticketImage('101510298', 'WNMH', 86)).rejects.toThrow(/Conecta tu cuenta Shalom Pro/);
    expect(lat.ticketImage).not.toHaveBeenCalled();
  });

  it('etiqueta: passthrough de { buffer, contentType }', async () => {
    const { svc, prisma, lat } = build();
    prisma.empresa.findUnique.mockResolvedValue({ shalomInstanceId: 'inst-1' });
    const r = await svc.label('66479331', '3KTH', 400);
    expect(lat.label).toHaveBeenCalledWith('66479331', '3KTH', 'inst-1');
    expect(r.contentType).toBe('application/pdf');
  });

  it('etiqueta: sin cuenta Shalom Pro conectada, rechaza antes de pedirla al proveedor', async () => {
    const { svc, prisma, lat } = build();
    prisma.empresa.findUnique.mockResolvedValue({ shalomInstanceId: null });
    await expect(svc.label('66479331', '3KTH', 400)).rejects.toThrow(
      /Conecta tu cuenta Shalom Pro/,
    );
    expect(lat.label).not.toHaveBeenCalled();
  });

  // ─── Cuenta Shalom Pro (crear guías) ──────────────────────────────────────

  it('sin empresa (ADMIN_SISTEMA) la sección Shalom Pro no aplica', async () => {
    const { svc, prisma } = build();
    const r = await svc.getInstancia(undefined);
    expect(r.habilitadoPorPlan).toBe(false);
    expect(prisma.empresa.findUnique).not.toHaveBeenCalled();
  });

  it('un plan sin la característica tieneShalomGuias no puede conectar la cuenta Shalom Pro', async () => {
    const { svc, prisma, lat } = build();
    prisma.empresa.findUnique.mockResolvedValue(
      empresaCorporativa({
        plan: {
          nombre: 'NEGOCIO_MENSUAL',
          features: [{ featureKey: 'tieneShalomGuias', enabled: false }],
        },
      }),
    );
    await expect(svc.conectarInstancia(100, {})).rejects.toThrow(
      /no incluye la creación de guías/,
    );
    expect(lat.crearInstancia).not.toHaveBeenCalled();
  });

  it('crea la guía resolviendo la agencia destino por nombre y guarda N° de orden', async () => {
    const { svc, prisma, lat } = build();
    lat.getAgencias.mockResolvedValue({
      success: true,
      data: [agencia('7', 'Lima Centro'), agencia('582', 'Cusco Centro')],
      total: 2,
    });
    prisma.empresa.findUnique.mockResolvedValue(empresaCorporativa());
    prisma.envioDespacho.findFirst.mockResolvedValue({
      id: 55,
      nroOrden: null,
      claveOrden: null,
      agenciaDestino: 'Cusco Centro - CUSCO - CUSCO',
      shalomAgenciaDestinoId: null,
      celularDest: '999888777',
      direccionDestino: null,
      nombreDestinatario: 'María Quispe',
      dniDestinatario: '44273815',
      contenidoPaquete: '1 Caja',
      nroPaquetes: 1,
      montoCOD: null,
      comprobante: { id: 9, serie: 'B001', correlativo: 12, cliente: null, detalles: [] },
    });
    prisma.envioDespacho.update.mockResolvedValue({
      id: 55,
      nroOrden: '66479331',
      claveOrden: '3KTH',
      claveEnvio: null,
      shalomGuiaCreadaEn: new Date(),
    });

    const r = await svc.crearGuiaDesdeDespacho(9, 100);

    expect(lat.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        instanceId: 'inst-1',
        origen: 7,
        destino: 582,
        documento: '44273815',
        name: 'JOSE CARLOS',
        phone: 999888777,
      }),
    );
    expect(prisma.envioDespacho.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ nroOrden: '66479331', claveOrden: '3KTH' }),
      }),
    );
    expect(r.nroOrden).toBe('66479331');
  });

  // Peso y medidas en los envíos (Empresa.envioPesoMedidas): las medidas del
  // despacho van a Shalom solo con el interruptor encendido; el peso escrito
  // va siempre, como antes.
  it.each([
    [false, false],
    [true, true],
  ])('con envioPesoMedidas=%s la guía lleva medidas: %s', async (activo, llevaMedidas) => {
    const { svc, prisma, lat } = build();
    lat.getAgencias.mockResolvedValue({
      success: true,
      data: [agencia('7', 'Lima Centro'), agencia('582', 'Cusco Centro')],
      total: 2,
    });
    prisma.empresa.findUnique.mockResolvedValue(empresaCorporativa({ envioPesoMedidas: activo }));
    prisma.envioDespacho.findFirst.mockResolvedValue({
      id: 55,
      nroOrden: null,
      claveOrden: null,
      agenciaDestino: 'Cusco Centro - CUSCO - CUSCO',
      shalomAgenciaDestinoId: null,
      celularDest: '999888777',
      direccionDestino: null,
      nombreDestinatario: 'María Quispe',
      dniDestinatario: '44273815',
      contenidoPaquete: '1 Caja',
      nroPaquetes: 1,
      montoCOD: null,
      pesoKg: 2,
      altoCm: 10,
      anchoCm: 20,
      largoCm: 30,
      comprobante: { id: 9, serie: 'B001', correlativo: 12, cliente: null, detalles: [] },
    });
    prisma.envioDespacho.update.mockResolvedValue({
      id: 55,
      nroOrden: '66479331',
      claveOrden: '3KTH',
      claveEnvio: null,
      shalomGuiaCreadaEn: new Date(),
    });

    await svc.crearGuiaDesdeDespacho(9, 100);

    const enviado = lat.createOrder.mock.calls[0][0];
    expect(enviado.peso).toBe('2');
    if (llevaMedidas) {
      expect(enviado).toMatchObject({ alto: '10', ancho: '20', largo: '30' });
    } else {
      expect(enviado).not.toHaveProperty('alto');
      expect(enviado).not.toHaveProperty('ancho');
      expect(enviado).not.toHaveProperty('largo');
    }
  });

  it('sin agencia de origen configurada no se genera la guía', async () => {
    const { svc, prisma, lat } = build();
    lat.getAgencias.mockResolvedValue({ success: true, data: [agencia('582', 'Cusco Centro')] });
    prisma.empresa.findUnique.mockResolvedValue(
      empresaCorporativa({ shalomAgenciaOrigenId: null, shalomAgenciaOrigenNombre: null }),
    );
    prisma.envioDespacho.findFirst.mockResolvedValue({
      id: 55,
      agenciaDestino: 'Cusco Centro - CUSCO - CUSCO',
      comprobante: { detalles: [] },
    });
    await expect(svc.crearGuiaDesdeDespacho(9, 100)).rejects.toThrow(/agencia Shalom de origen/);
    expect(lat.createOrder).not.toHaveBeenCalled();
  });

  it('no regenera la guía de un despacho que ya la tiene (salvo forzar)', async () => {
    const { svc, prisma, lat } = build();
    prisma.empresa.findUnique.mockResolvedValue(empresaCorporativa());
    prisma.envioDespacho.findFirst.mockResolvedValue({
      id: 55,
      nroOrden: '66479331',
      claveOrden: '3KTH',
      comprobante: { detalles: [] },
    });
    await expect(svc.crearGuiaDesdeDespacho(9, 100)).rejects.toThrow(/ya tiene la guía/);
    expect(lat.createOrder).not.toHaveBeenCalled();
  });

  it('un cliente con documento "0" no llega a Shalom: avisa que falta el DNI', async () => {
    const { svc, prisma, lat } = build();
    lat.getAgencias.mockResolvedValue({
      success: true,
      data: [agencia('7', 'Lima Centro'), agencia('582', 'Cusco Centro')],
      total: 2,
    });
    prisma.empresa.findUnique.mockResolvedValue(empresaCorporativa());
    prisma.envioDespacho.findFirst.mockResolvedValue({
      id: 56,
      nroOrden: null,
      claveOrden: null,
      agenciaDestino: 'Cusco Centro - CUSCO - CUSCO',
      celularDest: '958738281',
      dniDestinatario: '',
      nombreDestinatario: '',
      comprobante: { id: 9, serie: 'NV01', correlativo: 71, cliente: { nombre: 'JAIMITO EL CARTERO', nroDoc: '0' }, detalles: [] },
    });
    await expect(svc.crearGuiaDesdeDespacho(9, 100)).rejects.toThrow(/Falta el DNI del destinatario/);
    expect(lat.createOrder).not.toHaveBeenCalled();
  });

  it('un celular que no es de 9 dígitos no llega a Shalom', async () => {
    const { svc, prisma, lat } = build();
    lat.getAgencias.mockResolvedValue({
      success: true,
      data: [agencia('7', 'Lima Centro'), agencia('582', 'Cusco Centro')],
      total: 2,
    });
    prisma.empresa.findUnique.mockResolvedValue(empresaCorporativa());
    prisma.envioDespacho.findFirst.mockResolvedValue({
      id: 57,
      nroOrden: null,
      claveOrden: null,
      agenciaDestino: 'Cusco Centro - CUSCO - CUSCO',
      celularDest: '12345',
      dniDestinatario: '47065472',
      nombreDestinatario: 'ORTEGA ROLDAN, DIEGO JESUS',
      comprobante: { id: 9, serie: 'B0D1', correlativo: 169, cliente: null, detalles: [] },
    });
    await expect(svc.crearGuiaDesdeDespacho(9, 100)).rejects.toThrow(/no es válido: debe tener 9 dígitos/);
    expect(lat.createOrder).not.toHaveBeenCalled();
  });

  it('documentoParaGuia: solo DNI, RUC o carné reales', () => {
    expect(documentoParaGuia('47065472')).toBe('47065472');
    expect(documentoParaGuia(' 20616250010 ')).toBe('20616250010');
    expect(documentoParaGuia('001234567')).toBe('001234567');
    for (const malo of ['0', '', null, '10000000', '00000000', '11111111', '1234', 'SIN DOC']) {
      expect(documentoParaGuia(malo as any)).toBe('');
    }
  });

  it('partirNombreSinReniec: con coma APELLIDOS, NOMBRES; sin coma Nombres Paterno Materno', () => {
    expect(partirNombreSinReniec('BRITO VISCAYA, MIGDALIA COROMOTO')).toEqual({
      nombres: 'MIGDALIA COROMOTO', apellidoPaterno: 'BRITO', apellidoMaterno: 'VISCAYA',
    });
    expect(partirNombreSinReniec(' Migdalia  Coromoto Brito viscaya ')).toEqual({
      nombres: 'Migdalia Coromoto', apellidoPaterno: 'Brito', apellidoMaterno: 'viscaya',
    });
    expect(partirNombreSinReniec('Ana Pérez')).toEqual({ nombres: 'Ana', apellidoPaterno: 'Pérez', apellidoMaterno: '' });
  });

  it('desconectar elimina la instancia en el proveedor para liberar el cupo', async () => {
    const { svc, prisma, lat } = build();
    prisma.empresa.findUnique.mockResolvedValue(empresaCorporativa());
    prisma.empresa.update.mockResolvedValue({});
    await svc.desconectarInstancia(100);
    expect(lat.eliminarInstancia).toHaveBeenCalledWith('inst-1');
  });

  it('si el proveedor falla al eliminar, la desconexión local igual ocurre', async () => {
    const { svc, prisma, lat } = build();
    prisma.empresa.findUnique.mockResolvedValue(empresaCorporativa());
    prisma.empresa.update.mockResolvedValue({});
    lat.eliminarInstancia.mockRejectedValue(new Error('proveedor caído'));
    await expect(svc.desconectarInstancia(100)).resolves.toBeDefined();
    expect(prisma.empresa.update).toHaveBeenCalled();
  });

  it('cae al cliente del comprobante cuando el despacho guardó cadenas vacías', async () => {
    const { svc, prisma, lat } = build();
    lat.getAgencias.mockResolvedValue({
      success: true,
      data: [agencia('7', 'Lima Centro'), agencia('582', 'Cusco Centro')],
    });
    prisma.empresa.findUnique.mockResolvedValue(empresaCorporativa());
    prisma.envioDespacho.findFirst.mockResolvedValue({
      id: 55,
      agenciaDestino: 'Cusco Centro - CUSCO - CUSCO',
      // El modal de coordinación guarda '' (no null) cuando no se llenan.
      nombreDestinatario: '',
      dniDestinatario: '',
      celularDest: '',
      contenidoPaquete: '',
      nroPaquetes: 1,
      comprobante: {
        cliente: {
          nombre: 'ROJAS MALLQUI, ELSON ALFREDO',
          nroDoc: '48455339',
          telefono: '999888777',
          direccion: 'Av. Siempre Viva 123',
        },
        detalles: [{ descripcion: 'Zapatillas', cantidad: 2 }],
      },
    });
    prisma.envioDespacho.update.mockResolvedValue({ id: 55, nroOrden: '1', claveOrden: 'A' });

    await svc.crearGuiaDesdeDespacho(9, 100);

    expect(lat.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        documento: '48455339',
        name: 'JOSE CARLOS',
        firstname: 'MENDOZA',
        lastname: 'BUSTAMANTE',
        phone: 999888777,
      }),
    );
  });

  it('un 200 con success:false NO se guarda como guía creada', async () => {
    const { svc, prisma, lat } = build();
    lat.getAgencias.mockResolvedValue({
      success: true,
      data: [agencia('7', 'Lima Centro'), agencia('582', 'Cusco Centro')],
    });
    // Shalom responde HTTP 200 pero rechaza el registro.
    lat.createOrder.mockResolvedValue({ success: false, message: 'Seleccione un producto' });
    prisma.empresa.findUnique.mockResolvedValue(empresaCorporativa());
    prisma.envioDespacho.findFirst.mockResolvedValue({
      id: 55,
      agenciaDestino: 'Cusco Centro - CUSCO - CUSCO',
      nombreDestinatario: 'María Quispe',
      dniDestinatario: '44273815',
      celularDest: '999888777',
      nroPaquetes: 1,
      comprobante: { cliente: null, detalles: [] },
    });

    await expect(svc.crearGuiaDesdeDespacho(9, 100)).rejects.toThrow(/Seleccione un producto/);
    // Lo crítico: no debe quedar marcado como generado.
    expect(prisma.envioDespacho.update).not.toHaveBeenCalled();
  });

  describe('destinatario que no cuadra con la venta (ZABDI 02-11)', () => {
    function armarGuia(despacho: Record<string, unknown>) {
      const { svc, prisma, lat } = build();
      lat.getAgencias.mockResolvedValue({
        success: true,
        data: [agencia('7', 'Lima Centro'), agencia('582', 'Cusco Centro')],
        total: 2,
      });
      prisma.empresa.findUnique.mockResolvedValue(empresaCorporativa());
      prisma.envioDespacho.findFirst.mockResolvedValue({
        id: 55,
        nroOrden: null,
        claveOrden: null,
        agenciaDestino: 'Cusco Centro - CUSCO - CUSCO',
        shalomAgenciaDestinoId: null,
        celularDest: '968702413',
        direccionDestino: null,
        contenidoPaquete: '1 Caja',
        nroPaquetes: 1,
        montoCOD: null,
        comprobante: {
          id: 9,
          serie: 'NV01',
          correlativo: 47,
          cliente: { nombre: 'DIAZ ALTAMIRANO, SOLEDAD', nroDoc: '73479180', telefono: '900542174' },
          detalles: [],
        },
        ...despacho,
      });
      prisma.envioDespacho.update.mockResolvedValue({ id: 55, nroOrden: '66479331', claveOrden: '3KTH', claveEnvio: null, shalomGuiaCreadaEn: new Date() });
      return { svc, lat };
    }

    it('otro nombre sin su DNI: no llega a crear la guía', async () => {
      const { svc, lat } = armarGuia({ nombreDestinatario: 'ALFARO AVILA, ELIZABETH', dniDestinatario: '' });
      await expect(svc.crearGuiaDesdeDespacho(9, 100)).rejects.toThrow(/dice que recibe "ALFARO AVILA, ELIZABETH".*la venta es de "DIAZ ALTAMIRANO, SOLEDAD"/);
      expect(lat.createOrder).not.toHaveBeenCalled();
    });

    it('otro nombre con el DNI del cliente: tampoco', async () => {
      const { svc, lat } = armarGuia({ nombreDestinatario: 'SANCHEZ CUBAS, SANDRA', dniDestinatario: '73479180' });
      await expect(svc.crearGuiaDesdeDespacho(9, 100)).rejects.toThrow(/dice que recibe/);
      expect(lat.createOrder).not.toHaveBeenCalled();
    });

    it('un tercero con su propio DNI sí genera la guía', async () => {
      const { svc, lat } = armarGuia({ nombreDestinatario: 'ALFARO AVILA, ELIZABETH', dniDestinatario: '44273815' });
      await svc.crearGuiaDesdeDespacho(9, 100);
      expect(lat.createOrder).toHaveBeenCalledWith(expect.objectContaining({ documento: '44273815' }));
    });

    it('el propio cliente sí genera la guía', async () => {
      const { svc, lat } = armarGuia({ nombreDestinatario: 'DIAZ ALTAMIRANO, SOLEDAD', dniDestinatario: '', celularDest: '900542174' });
      await svc.crearGuiaDesdeDespacho(9, 100);
      expect(lat.createOrder).toHaveBeenCalledWith(expect.objectContaining({ documento: '73479180' }));
    });

    it('sin destinatario escrito sigue tomando al cliente', async () => {
      const { svc, lat } = armarGuia({ nombreDestinatario: '', dniDestinatario: '', celularDest: '900542174' });
      await svc.crearGuiaDesdeDespacho(9, 100);
      expect(lat.createOrder).toHaveBeenCalledTimes(1);
    });

    // Clienta venezolana con carné de extranjería (09-11): el panel solo dejaba
    // 8 dígitos. RENIEC no lo conoce, así que el nombre se parte a mano.
    it('carné de extranjería: genera la guía sin consultar RENIEC y con apellidos', async () => {
      const { svc, lat } = armarGuia({
        nombreDestinatario: 'Migdalia Coromoto Brito Viscaya',
        dniDestinatario: '007847630',
        celularDest: '955863262',
      });
      await svc.crearGuiaDesdeDespacho(9, 100);
      expect(lat.consultarDni).not.toHaveBeenCalled();
      expect(lat.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          documento: '007847630',
          name: 'Migdalia Coromoto',
          firstname: 'Brito',
          lastname: 'Viscaya',
        }),
      );
    });
  });

  describe('agencia guardada con el nombre anterior', () => {
    const carabayllo = { terId: '108', nombre: 'CARABAYLLO ESTABLO', provincia: 'LIMA', departamento: 'LIMA', distrito: 'CARABAYLLO', estado: '', aereo: false, label: 'CARABAYLLO ESTABLO - LIMA - LIMA', nombreAnterior: 'CARABAYLLO', labelAnterior: 'CARABAYLLO - LIMA - LIMA' };
    const otra = { ...carabayllo, terId: '536', nombre: 'SANTO DOMINGO', label: 'SANTO DOMINGO - LIMA - LIMA', nombreAnterior: 'SANTO DOMINGO', labelAnterior: 'SANTO DOMINGO - LIMA - LIMA' };

    it('el texto viejo sigue identificando a la agencia correcta', () => {
      const { svc } = build();
      expect((svc as any).resolverAgencia([otra, carabayllo], null, 'CARABAYLLO - LIMA - LIMA')?.terId).toBe('108');
    });

    it('el nombre oficial también', () => {
      const { svc } = build();
      expect((svc as any).resolverAgencia([otra, carabayllo], null, 'CARABAYLLO ESTABLO - LIMA - LIMA')?.terId).toBe('108');
    });
  });

  describe('declaración jurada con cuenta Shalom de empresa', () => {
    // TIENDA MINERA SAC (21-10): su cuenta Shalom Pro es de una empresa y
    // Shalom rechaza la guía si lleva declaración jurada.
    function armar() {
      const { svc, prisma, lat } = build();
      lat.getAgencias.mockResolvedValue({ success: true, data: [agencia('7', 'Lima Centro'), agencia('582', 'Cusco Centro')], total: 2 });
      prisma.empresa.findUnique.mockResolvedValue({ ...empresaCorporativa(), shalomClavesRetiro: '8080' });
      prisma.envioDespacho.findFirst.mockResolvedValue({
        id: 55, nroOrden: null, claveOrden: null, claveEnvio: '', agenciaDestino: 'Cusco Centro', shalomAgenciaDestinoId: '582',
        celularDest: '960501397', nroPaquetes: 1, dniDestinatario: '41829994', nombreDestinatario: 'ALVARADO ARELLANO, DAVID JOHAV',
        tipoMercaderia: 'Caja',
        comprobante: { id: 9, serie: 'B0A1', correlativo: 9, cliente: null, detalles: [] },
      });
      prisma.envioDespacho.update.mockResolvedValue({ id: 55, nroOrden: '77', claveOrden: 'ABCD' });
      return { svc, prisma, lat };
    }

    it('si Shalom la rechaza, registra la guía sin ella y con la misma clave', async () => {
      const { svc, lat } = armar();
      lat.createOrder
        .mockResolvedValueOnce({ success: false, message: 'La declaración jurada solo es para persona natural.' })
        .mockResolvedValueOnce({ success: true, data: { orderNumber: '77', orderCode: 'ABCD' } });
      const r = await svc.crearGuiaDesdeDespacho(9, 1, { clave: '8080' });
      expect(lat.createOrder).toHaveBeenCalledTimes(2);
      expect(lat.createOrder.mock.calls[0][0].declaracion_jurada).toBe('Artículos de uso personal');
      expect(lat.createOrder.mock.calls[1][0]).not.toHaveProperty('declaracion_jurada');
      expect(lat.createOrder.mock.calls[1][0].clave).toBe(lat.createOrder.mock.calls[0][0].clave);
      expect(r.nroOrden).toBe('77');
    });

    it('también cuando Shalom la rechaza con un 400 (así responde desde nov-2026)', async () => {
      const { svc, lat } = armar();
      lat.createOrder
        .mockRejectedValueOnce(new BadRequestException('La declaración jurada solo es para persona natural.'))
        .mockResolvedValueOnce({ success: true, data: { orderNumber: '77', orderCode: 'ABCD' } });
      const r = await svc.crearGuiaDesdeDespacho(9, 1, { clave: '8080' });
      expect(lat.createOrder).toHaveBeenCalledTimes(2);
      expect(lat.createOrder.mock.calls[1][0]).not.toHaveProperty('declaracion_jurada');
      expect(r.nroOrden).toBe('77');
    });

    it('si el reintento también falla con 400, se muestra el mensaje de Shalom tal cual', async () => {
      const { svc, lat } = armar();
      lat.createOrder
        .mockRejectedValueOnce(new BadRequestException('La declaración jurada solo es para persona natural.'))
        .mockRejectedValueOnce(new BadRequestException('Ingrese un producto válido'));
      await expect(svc.crearGuiaDesdeDespacho(9, 1, { clave: '8080' })).rejects.toThrow('Ingrese un producto válido');
    });

    it('a una cuenta de persona natural se le sigue mandando', async () => {
      const { svc, lat } = armar();
      lat.createOrder.mockResolvedValue({ success: true, data: { orderNumber: '77', orderCode: 'ABCD' } });
      await svc.crearGuiaDesdeDespacho(9, 1, { clave: '8080' });
      expect(lat.createOrder).toHaveBeenCalledTimes(1);
      expect(lat.createOrder.mock.calls[0][0].declaracion_jurada).toBe('Artículos de uso personal');
    });
  });

  describe('regenerar la guía (Hierba Sana 30-11: "cuando lo regeneró no se actualiza")', () => {
    function armar(nroOrden: string | null, claveOrden: string | null) {
      const { svc, prisma, lat } = build();
      lat.getAgencias.mockResolvedValue({ success: true, data: [agencia('7', 'Lima Centro'), agencia('582', 'Cusco Centro')], total: 2 });
      prisma.empresa.findUnique.mockResolvedValue({ ...empresaCorporativa(), shalomClavesRetiro: '8080' });
      prisma.envioDespacho.findFirst.mockResolvedValue({
        id: 55, nroOrden, claveOrden, claveEnvio: '8080', agenciaDestino: 'Cusco Centro', shalomAgenciaDestinoId: '582',
        celularDest: '960501397', nroPaquetes: 1, dniDestinatario: '41829994', nombreDestinatario: 'ALVARADO ARELLANO, DAVID JOHAV',
        tipoMercaderia: 'Caja',
        comprobante: { id: 9, serie: 'B0A1', correlativo: 9, cliente: null, detalles: [] },
      });
      prisma.envioDespacho.update.mockImplementation(async ({ data }: any) => ({ id: 55, ...data }));
      return { svc, prisma, lat };
    }
    // La última escritura es la nota del historial; la guía es la anterior.
    const datosGuardados = (prisma: any) =>
      prisma.envioDespacho.update.mock.calls.map((c: any) => c[0].data).filter((d: any) => !d.historial).at(-1);
    const notaHistorial = (prisma: any) =>
      prisma.envioDespacho.update.mock.calls.map((c: any) => c[0].data).find((d: any) => d.historial)?.historial.at(-1)?.nota;

    it('guía nueva sin código nuevo: se borra el de la guía anterior (no queda mezclado)', async () => {
      const { svc, prisma, lat } = armar('66479331', 'OLD1');
      lat.createOrder.mockResolvedValue({ success: true, data: { orderNumber: '78560415' } });
      lat.pendingShipments.mockResolvedValue({ data: [] });
      await svc.crearGuiaDesdeDespacho(9, 1, { clave: '8080', forzar: true });
      const d = datosGuardados(prisma);
      expect(d.nroOrden).toBe('78560415');
      expect(d.claveOrden).toBeNull();
    });

    it('guía nueva con código nuevo: se guardan los dos nuevos', async () => {
      const { svc, prisma, lat } = armar('66479331', 'OLD1');
      lat.createOrder.mockResolvedValue({ success: true, data: { orderNumber: '78560415', orderCode: 'NEW9' } });
      await svc.crearGuiaDesdeDespacho(9, 1, { clave: '8080', forzar: true });
      const d = datosGuardados(prisma);
      expect(d.nroOrden).toBe('78560415');
      expect(d.claveOrden).toBe('NEW9');
      // Queda escrito cuál reemplazó: la anterior puede ser la que lleva el paquete.
      expect(notaHistorial(prisma)).toMatch(/regenerada: orden 78560415\. Reemplazó a la orden 66479331 \(código OLD1/);
    });

    it('primera guía sin código: no inventa nada ni borra (no había uno anterior)', async () => {
      const { svc, prisma, lat } = armar(null, null);
      lat.createOrder.mockResolvedValue({ success: true, data: { orderNumber: '78560415' } });
      lat.pendingShipments.mockResolvedValue({ data: [] });
      await svc.crearGuiaDesdeDespacho(9, 1, { clave: '8080' });
      const d = datosGuardados(prisma);
      expect(d.nroOrden).toBe('78560415');
      expect(d.claveOrden).toBeNull();
    });
  });

  describe('claves de retiro', () => {
    const guia = (clave: string, diasAtras: number) => {
      const d = new Date();
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() - diasAtras);
      return { claveEnvio: clave, shalomGuiaCreadaEn: d };
    };

    it('repite la clave del día si hoy ya se generó una guía', async () => {
      const { svc, prisma } = build();
      prisma.empresa.findUnique.mockResolvedValue({ shalomClavesRetiro: '1010,1011' });
      prisma.envioDespacho.findMany.mockResolvedValue([guia('6167', 0), guia('7777', 0), guia('7777', 0), guia('1010', 1)]);
      const r = await svc.claveSugerida(1);
      // La más usada hoy (7777 ×2) gana sobre un intento aislado más reciente (6167).
      expect(r).toMatchObject({ clave: '7777', origen: 'HOY', usadasAyer: ['1010'], claveHoy: '7777' });
    });

    it('primera guía del día: toma la configurada que no se usó ayer', async () => {
      const { svc, prisma } = build();
      prisma.empresa.findUnique.mockResolvedValue({ shalomClavesRetiro: '1010, 1011' });
      prisma.envioDespacho.findMany.mockResolvedValue([guia('1010', 1)]);
      const r = await svc.claveSugerida(1);
      expect(r).toMatchObject({ clave: '1011', origen: 'CONFIGURADA', configuradas: ['1010', '1011'] });
    });

    it('sin claves configuradas ni guías de hoy: aleatoria de 4 dígitos distinta a la de ayer', async () => {
      const { svc, prisma } = build();
      prisma.empresa.findUnique.mockResolvedValue({ shalomClavesRetiro: null });
      prisma.envioDespacho.findMany.mockResolvedValue([guia('4321', 1)]);
      const r = await svc.claveSugerida(1);
      expect(r.origen).toBe('ALEATORIA');
      expect(r.clave).toMatch(/^\d{4}$/);
      expect(r.clave).not.toBe('4321');
    });

    it('la clave escrita por el usuario se respeta, salvo que sea la de ayer', async () => {
      const { svc, prisma } = build();
      prisma.empresa.findUnique.mockResolvedValue({ shalomClavesRetiro: '1010,1011' });
      prisma.envioDespacho.findMany.mockResolvedValue([guia('1010', 1)]);
      await expect((svc as any).generarClaveRetiro(1, '2468')).resolves.toBe('2468');
      // Shalom rechaza los años del calendario como clave.
      await expect((svc as any).generarClaveRetiro(1, '2024')).rejects.toThrow(/no acepta un año/);
      await expect((svc as any).generarClaveRetiro(1, '1010')).rejects.toThrow(/fue la de ayer.*1011/);
      await expect((svc as any).generarClaveRetiro(1, '12')).rejects.toThrow(/4 dígitos/);
    });

    it('si Shalom rechaza la clave, reintenta una vez con una aleatoria y guarda esa', async () => {
      const { svc, prisma, lat } = build();
      lat.getAgencias.mockResolvedValue({ success: true, data: [agencia('7', 'Lima Centro'), agencia('582', 'Cusco Centro')], total: 2 });
      prisma.empresa.findUnique.mockResolvedValue({ ...empresaCorporativa(), shalomClavesRetiro: '1010' });
      prisma.envioDespacho.findFirst.mockResolvedValue({
        id: 55, nroOrden: null, claveOrden: null, claveEnvio: '', agenciaDestino: 'Cusco Centro', shalomAgenciaDestinoId: '582',
        celularDest: '987654321', nroPaquetes: 1, dniDestinatario: '', nombreDestinatario: '',
        comprobante: { id: 9, serie: 'NV01', correlativo: 1, cliente: { nombre: 'JUAN PEREZ', nroDoc: '12345678', telefono: '987654321', direccion: '' }, detalles: [] },
      });
      prisma.envioDespacho.update.mockResolvedValue({ id: 55, nroOrden: '77', claveOrden: 'ABCD' });
      lat.createOrder
        .mockResolvedValueOnce({ success: false, message: 'No puede usar la clave del día anterior' })
        .mockResolvedValueOnce({ success: true, data: { orderNumber: '77', orderCode: 'ABCD' } });
      const r = await svc.crearGuiaDesdeDespacho(9, 1, {});
      expect(lat.createOrder).toHaveBeenCalledTimes(2);
      expect(lat.createOrder.mock.calls[0][0].clave).toBe('1010');
      const segunda = lat.createOrder.mock.calls[1][0].clave;
      expect(segunda).toMatch(/^\d{4}$/);
      expect(segunda).not.toBe('1010');
      expect(r.claveReemplazada).toMatchObject({ solicitada: '1010', usada: segunda });
      expect(prisma.envioDespacho.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ claveEnvio: segunda }) }));
      expect(r.nroOrden).toBe('77');
    });
  });

    it('si rechaza la clave escrita, prefiere otra clave configurada de la empresa antes que una aleatoria', async () => {
      const { svc, prisma, lat } = build();
      lat.getAgencias.mockResolvedValue({ success: true, data: [agencia('7', 'Lima Centro'), agencia('582', 'Cusco Centro')], total: 2 });
      prisma.empresa.findUnique.mockResolvedValue({ ...empresaCorporativa(), shalomClavesRetiro: '1010,1011' });
      prisma.envioDespacho.findFirst.mockResolvedValue({
        id: 55, nroOrden: null, claveOrden: null, claveEnvio: '', agenciaDestino: 'Cusco Centro', shalomAgenciaDestinoId: '582',
        celularDest: '987654321', nroPaquetes: 1, dniDestinatario: '', nombreDestinatario: '',
        comprobante: { id: 9, serie: 'NV01', correlativo: 1, cliente: { nombre: 'JUAN PEREZ', nroDoc: '12345678', telefono: '987654321', direccion: '' }, detalles: [] },
      });
      prisma.envioDespacho.update.mockResolvedValue({ id: 55, nroOrden: '78', claveOrden: 'EFGH' });
      lat.createOrder
        .mockResolvedValueOnce({ success: false, message: 'Por seguridad, su clave no puede ser...' })
        .mockResolvedValueOnce({ success: true, data: { orderNumber: '78', orderCode: 'EFGH' } });
      const r = await svc.crearGuiaDesdeDespacho(9, 1, { clave: '5555' });
      expect(lat.createOrder.mock.calls[1][0].clave).toBe('1010');
      expect(r.claveReemplazada).toMatchObject({ solicitada: '5555', usada: '1010' });
    });

  describe('tamaño del paquete y flete', () => {
    const quoteLimaArequipa = { success: true, data: { tariff: { sobre: 8, cajapaquetexxs: 8, cajapaquetexs: 10, cajapaquetes: 12, cajapaquetem: 20, cajapaquetel: 28 }, lead_time: '96 horas' } };
    const despachoBase = (extra: any = {}) => ({
      id: 55, nroOrden: null, claveOrden: null, claveEnvio: '', agenciaDestino: 'Cusco Centro', shalomAgenciaDestinoId: '582',
      celularDest: '987654321', nroPaquetes: 1, dniDestinatario: '', nombreDestinatario: '',
      comprobante: { id: 9, serie: 'NV01', correlativo: 1, cliente: { nombre: 'JUAN PEREZ', nroDoc: '12345678', telefono: '987654321', direccion: '' }, detalles: [] },
      ...extra,
    });

    it('productos(): lista fija universal, marca el tamaño por defecto de la empresa', async () => {
      const { svc, prisma } = build();
      prisma.empresa.findUnique.mockResolvedValue({ shalomTamanoDefault: 'XXS' });
      const r = await svc.productos(1);
      expect(r.map((t: any) => t.key)).toEqual(['SOBRE', 'XXS', 'XS', 'S', 'M', 'L', 'OTRA']);
      expect(r.find((t: any) => t.porDefecto)?.key).toBe('XXS');
      expect(r.find((t: any) => t.key === 'XS')?.content).toBe('PAQUETE XS');
    });

    it('tarifaPorTamano(): precio por tamaño desde /account/quote de la ruta', async () => {
      const { svc, prisma, lat } = build();
      prisma.empresa.findUnique.mockResolvedValue({ shalomAgenciaOrigenId: '128' });
      lat.quote.mockResolvedValue(quoteLimaArequipa);
      const r = await svc.tarifaPorTamano(1, '7');
      expect(lat.quote).toHaveBeenCalledWith(128, 7);
      expect(r.leadTime).toBe('96 horas');
      expect(r.tamanos.map((t: any) => [t.key, t.precio])).toEqual([['SOBRE', 8], ['XXS', 8], ['XS', 10], ['S', 12], ['M', 20], ['L', 28], ['OTRA', null]]);
    });

    it('crear guía con tamaño fijo XXS manda content "PAQUETE XXS" sin tocar el catálogo y guarda el flete', async () => {
      const { svc, prisma, lat } = build();
      lat.getAgencias.mockResolvedValue({ success: true, data: [agencia('7', 'Lima Centro'), agencia('582', 'Cusco Centro')], total: 2 });
      prisma.empresa.findUnique.mockResolvedValue(empresaCorporativa());
      prisma.envioDespacho.findFirst.mockResolvedValue(despachoBase({ shalomTipoProducto: 900002 }));
      prisma.envioDespacho.update.mockResolvedValue({ id: 55, nroOrden: '77', claveOrden: 'ABCD' });
      lat.quote.mockResolvedValue(quoteLimaArequipa);
      lat.createOrder.mockResolvedValue({ success: true, data: { orderNumber: '77', orderCode: 'ABCD' } });
      await svc.crearGuiaDesdeDespacho(9, 1, {});
      expect(lat.catalogoProductos).not.toHaveBeenCalled();
      expect(lat.createOrder.mock.calls[0][0].content).toBe('PAQUETE XXS');
      expect(prisma.envioDespacho.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ shalomTamano: 'XXS', shalomFleteCotizado: 8 }) }));
    });

    it('sin tamaño elegido usa el default de la empresa (SOBRE) y, sin default, XS', async () => {
      const { svc, prisma, lat } = build();
      lat.getAgencias.mockResolvedValue({ success: true, data: [agencia('7', 'Lima Centro'), agencia('582', 'Cusco Centro')], total: 2 });
      prisma.envioDespacho.update.mockResolvedValue({ id: 55, nroOrden: '77', claveOrden: 'ABCD' });
      lat.quote.mockResolvedValue(quoteLimaArequipa);
      lat.createOrder.mockResolvedValue({ success: true, data: { orderNumber: '77', orderCode: 'ABCD' } });
      prisma.empresa.findUnique.mockResolvedValue({ ...empresaCorporativa(), shalomTamanoDefault: 'SOBRE' });
      prisma.envioDespacho.findFirst.mockResolvedValue(despachoBase({ shalomTipoProducto: null }));
      await svc.crearGuiaDesdeDespacho(9, 1, {});
      expect(lat.createOrder.mock.calls[0][0].content).toBe('SOBRE');
      prisma.empresa.findUnique.mockResolvedValue({ ...empresaCorporativa(), shalomTamanoDefault: null });
      await svc.crearGuiaDesdeDespacho(9, 1, {});
      expect(lat.createOrder.mock.calls[1][0].content).toBe('PAQUETE XS');
    });
  });
});

describe('rótulo: la clave de retiro solo si la empresa lo pide (24-10)', () => {
  const { ShalomService: Svc } = require('./shalom.service');
  const envio = {
    nroOrden: '101070619', claveOrden: 'J7MH', claveEnvio: '8448', celularDest: '987780983', transportista: 'SHALOM_PRO',
    nombreDestinatario: 'ORTEGA ROLDAN, DIEGO JESUS', dniDestinatario: '47065472', tipoEnvio: 'AGENCIA',
    agenciaDestino: 'CERRO DE PASCO', direccionDestino: '', shalomAgenciaDestinoId: null,
    comprobante: { serie: 'B0A1', correlativo: 61, cliente: { nombre: 'DIEGO', nroDoc: '47065472', telefono: '987780983' } },
  };
  const armar = (claveEnRotulo: boolean, transportista = 'SHALOM_PRO') => {
    const prisma = {
      empresa: { findUnique: jest.fn().mockResolvedValue({ shalomClaveEnRotulo: claveEnRotulo }) },
      envioDespacho: { findFirst: jest.fn().mockResolvedValue({ ...envio, transportista }) },
    };
    return new Svc(prisma as any, { getAgencias: jest.fn().mockResolvedValue({ data: [] }) } as any);
  };

  it('por defecto no sale', async () => {
    expect((await armar(false).datosRotulo(1, 2)).claveEnvio).toBeNull();
  });
  it('sale si la empresa lo activó', async () => {
    expect((await armar(true).datosRotulo(1, 2)).claveEnvio).toBe('8448');
  });
  it('nunca para otro courier', async () => {
    expect((await armar(true, 'OLVA').datosRotulo(1, 2)).claveEnvio).toBeNull();
  });
});

describe('ShalomService · conectar la cuenta Shalom Pro con Mathyu', () => {
  const empresa = {
    id: 100,
    nombreComercial: 'Nexora',
    razonSocial: 'Nexora EIRL',
    shalomEmail: 'antes@correo.com',
    shalomPassword: 'vieja',
    shalomInstanceId: 'inst-1',
    plan: { nombre: 'CORPORATIVO', features: [{ featureKey: 'tieneShalomGuias', enabled: true }] },
  };
  const build = (mathyu: any) => {
    const lat: any = {
      mathyuCliente: mathyu,
      crearInstancia: jest.fn(),
      loginInstancia: jest.fn().mockRejectedValue(new BadRequestException('La API key de Shalom no es válida o no está configurada. Contacta al administrador.')),
    };
    const prisma: any = { empresa: { findUnique: jest.fn().mockResolvedValue(empresa), update: jest.fn().mockResolvedValue({}) } };
    return { svc: new ShalomService(prisma, lat), lat, prisma };
  };

  it('guarda la cuenta nueva si Mathyu la acepta, aunque .lat falle', async () => {
    const mathyu = { activo: true, conectarCuentaShalom: jest.fn().mockResolvedValue(undefined) };
    const { svc, prisma } = build(mathyu);
    await svc.conectarInstancia(100, { username: 'hermano@correo.com', password: 'nueva' } as any);
    // Con la cuenta propia del negocio en Mathyu (plan Plataforma).
    expect(mathyu.conectarCuentaShalom).toHaveBeenCalledWith({ email: 'hermano@correo.com', password: 'nueva', cuenta: 'emp-100' });
    const data = prisma.empresa.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ shalomEmail: 'hermano@correo.com', shalomPassword: 'nueva', shalomInstanceEstado: 'CONECTADA' });
  });

  it('si Shalom rechaza el correo o la contraseña lo dice así, sin hablar de API key', async () => {
    const err: any = new Error('Credenciales inválidas');
    err.mathyuStatus = 401;
    err.courierCaido = false;
    const { svc, prisma, lat } = build({ activo: true, conectarCuentaShalom: jest.fn().mockRejectedValue(err) });
    await expect(svc.conectarInstancia(100, { username: 'x@y.com', password: 'mal' } as any)).rejects.toThrow(/no aceptó ese correo y contraseña/);
    expect(lat.loginInstancia).not.toHaveBeenCalled();
    expect(prisma.empresa.update.mock.calls[0][0].data.shalomEmail).toBeUndefined();
  });

  it('si Shalom bloquea el ingreso (verificación de seguridad) no culpa a la contraseña ni marca la cuenta en error', async () => {
    const err: any = new Error('Shalom Pro no aceptó el ingreso: Verificación de seguridad fallida. Intenta de nuevo..');
    err.mathyuStatus = 400;
    err.courierCaido = false;
    const { svc, prisma } = build({ activo: true, conectarCuentaShalom: jest.fn().mockRejectedValue(err) });
    await expect(svc.conectarInstancia(100, { username: 'x@y.com', password: 'bien' } as any)).rejects.toThrow(/control de seguridad de Shalom, no tu contraseña/);
    expect(prisma.empresa.update).not.toHaveBeenCalled();
  });

  it('reconectar con Shalom caído no marca la cuenta en error', async () => {
    const { svc, prisma, lat } = build({ activo: true });
    lat.loginInstancia.mockRejectedValue(new BadRequestException('Shalom no está respondiendo desde las 9:36 a. m. (es un problema de su sistema). Tu venta y tu despacho están guardados. Intenta de nuevo en unos minutos.'));
    await expect(svc.reconectarInstancia(100)).rejects.toThrow(/no está respondiendo/);
    expect(prisma.empresa.update).not.toHaveBeenCalled();
  });

  it('con Mathyu caído sigue dependiendo de .lat como antes', async () => {
    const err: any = new Error('Mathyu respondió 503');
    err.mathyuStatus = 503;
    err.courierCaido = true;
    const { svc } = build({ activo: true, conectarCuentaShalom: jest.fn().mockRejectedValue(err) });
    await expect(svc.conectarInstancia(100, { username: 'x@y.com', password: 'p' } as any)).rejects.toThrow(/API key/);
  });
});

describe('ShalomService · toda lectura guardada avanza el despacho (i-Touch, 27-11)', () => {
  const destino = { search: { data: { entregado: false } }, statuses: { data: { destino: { fecha: '2026-11-26 15:40:00' } } } };
  const build = () => {
    const prisma: any = {
      envioDespacho: {
        findFirst: jest.fn().mockResolvedValue({ id: 7, shalomEstado: 'transito', shalomSyncAt: null, shalomTrackingJson: null }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const svc = new ShalomService(prisma, { mathyuCliente: { activo: true } } as any);
    const avance = jest.fn().mockResolvedValue(true);
    svc.alAvanzarEtapa(avance);
    return { svc, prisma, avance };
  };

  it('abrir el rastreo con "En destino" avanza el pedido, no solo lo muestra', async () => {
    const { svc, avance } = build();
    jest.spyOn(svc, 'track').mockResolvedValue(destino as any);
    await svc.trackConCache('105098265', 'TDHJ', 9, true);
    expect(avance).toHaveBeenCalledWith(7, 'destino');
  });

  it('el aviso o la suscripción de Mathyu también (guardarTracking)', async () => {
    const { svc, avance } = build();
    const d = await svc.guardarTracking(7, destino);
    expect(avance).toHaveBeenCalledWith(7, 'destino');
    expect(d.avanzo).toBe(true);
  });

  it('si avanzar falla, la lectura igual se guarda y responde', async () => {
    const { svc, prisma, avance } = build();
    avance.mockRejectedValue(new Error('WhatsApp caído'));
    const d = await svc.guardarTracking(7, destino);
    expect(d.estado).toBe('destino');
    expect(d.avanzo).toBe(false);
    expect(prisma.envioDespacho.update).toHaveBeenCalled();
  });

  it('mathyuActivo refleja si Mathyu está configurado', () => {
    expect(new ShalomService({} as any, { mathyuCliente: { activo: true } } as any).mathyuActivo()).toBe(true);
    expect(new ShalomService({} as any, { mathyuCliente: null } as any).mathyuActivo()).toBe(false);
  });
});

describe('ShalomService · Mathyu caído al crear la guía (30-11)', () => {
  const caida500 = () => Object.assign(new Error('Ocurrió un error inesperado'), { mathyuStatus: 500, courierCaido: true });
  const preparar = (opts: { sondeoFalla: boolean; error?: any; instancia?: string | null }) => {
    const mathyu = { activo: true, crearGuiaShalom: jest.fn().mockRejectedValue(opts.error ?? caida500()) };
    const lat: any = {
      mathyuCliente: mathyu,
      mathyuNoResponde: jest.fn().mockResolvedValue(opts.sondeoFalla),
      getAgencias: jest.fn().mockResolvedValue({
        success: true,
        data: ['7', '582'].map((terId) => ({ terId, nombre: terId === '7' ? 'Lima Centro' : 'Cusco Centro', departamento: 'CUSCO', provincia: 'CUSCO', distrito: 'WANCHAQ', estado: 'ACTIVO', aereo: false, label: `${terId === '7' ? 'Lima Centro' : 'Cusco Centro'} - CUSCO - CUSCO` })),
        total: 2,
      }),
      quote: jest.fn().mockResolvedValue({ ok: true }),
      catalogoProductos: jest.fn().mockResolvedValue({}),
      consultarDni: jest.fn().mockResolvedValue({ data: { nombres: 'JOSE CARLOS', apellidoPaterno: 'MENDOZA', apellidoMaterno: 'BUSTAMANTE' } }),
      createOrder: jest.fn().mockResolvedValue({ data: { orderNumber: '66479331', orderCode: '3KTH' } }),
    };
    const prisma: any = {
      empresa: {
        findUnique: jest.fn().mockResolvedValue({
          id: 100, nombreComercial: 'Tienda Demo', razonSocial: 'Tienda Demo SAC',
          shalomEmail: 'demo@tienda.com', shalomPassword: 'secreta',
          shalomInstanceId: opts.instancia === undefined ? 'inst-1' : opts.instancia,
          shalomInstanceEstado: 'CONECTADA', shalomAgenciaOrigenId: '7', shalomAgenciaOrigenNombre: 'Lima Centro - LIMA - LIMA',
          plan: { nombre: 'CORPORATIVO', features: [{ featureKey: 'tieneShalomGuias', enabled: true }] },
        }),
        update: jest.fn(),
      },
      envioDespacho: {
        findFirst: jest.fn().mockResolvedValue({
          id: 55, nroOrden: null, claveOrden: null, agenciaDestino: 'Cusco Centro - CUSCO - CUSCO',
          shalomAgenciaDestinoId: null, celularDest: '999888777', direccionDestino: null,
          nombreDestinatario: 'María Quispe', dniDestinatario: '44273815', contenidoPaquete: '1 Caja',
          nroPaquetes: 1, montoCOD: null, guiaPendiente: false,
          comprobante: { id: 9, serie: 'B001', correlativo: 12, cliente: null, detalles: [] },
        }),
        update: jest.fn().mockResolvedValue({ id: 55, nroOrden: '66479331', claveOrden: '3KTH', claveEnvio: null, shalomGuiaCreadaEn: new Date() }),
        updateMany: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    return { svc: new ShalomService(prisma, lat), lat, mathyu, prisma };
  };

  it('Mathyu responde 500 y tampoco da agencias → la guía sale por .lat', async () => {
    const { svc, lat, mathyu, prisma } = preparar({ sondeoFalla: true });
    await svc.crearGuiaDesdeDespacho(9, 100);
    expect(mathyu.crearGuiaShalom).toHaveBeenCalledTimes(1);
    // La guía se pide con la cuenta de ESTE negocio en Mathyu.
    expect(mathyu.crearGuiaShalom.mock.calls[0][0]).toMatchObject({ cuenta: 'emp-100' });
    expect(lat.createOrder).toHaveBeenCalledWith(expect.objectContaining({ instanceId: 'inst-1', origen: 7, destino: 582 }));
    expect(prisma.envioDespacho.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ nroOrden: '66479331' }) }),
    );
  });

  // PIERRE / Linna Moda (04-12): Shalom Pro exige "Usted declara enviar".
  it('manda la declaración jurada con la guía (Mathyu)', async () => {
    const { svc, mathyu } = preparar({ sondeoFalla: false });
    mathyu.crearGuiaShalom.mockReset().mockResolvedValue({ orderNumber: '66479331', orderCode: '3KTH' });
    await svc.crearGuiaDesdeDespacho(9, 100);
    expect(mathyu.crearGuiaShalom).toHaveBeenCalledTimes(1);
    // 04-12: Shalom quitó "personal"; si nada calza se declara ropa.
    expect(mathyu.crearGuiaShalom.mock.calls[0][1].declaration).toBe('clothes');
  });

  it.each([
    ['3 pares de zapatillas', 'shoes'],
    ['Taladro percutor', 'tools'],
    ['Set de maquillaje', 'cosmetics'],
    ['Peluche oso', 'toys'],
    ['Repuesto de faro', 'parts'],
    ['Laptop', 'appliances'],
    ['Sobre con documentos', 'documents'],
  ])('"%s" se declara como %s (opciones nuevas de Shalom)', async (contenido, esperado) => {
    const { svc, mathyu, prisma } = preparar({ sondeoFalla: false });
    prisma.envioDespacho.findFirst.mockResolvedValue({ ...(await prisma.envioDespacho.findFirst()), contenidoPaquete: contenido });
    mathyu.crearGuiaShalom.mockReset().mockResolvedValue({ orderNumber: '66479331', orderCode: '3KTH' });
    await svc.crearGuiaDesdeDespacho(9, 100);
    expect(mathyu.crearGuiaShalom.mock.calls[0][1].declaration).toBe(esperado);
  });

  it('ropa se declara como ropa', async () => {
    const { svc, mathyu, prisma } = preparar({ sondeoFalla: false });
    prisma.envioDespacho.findFirst.mockResolvedValue({ ...(await prisma.envioDespacho.findFirst()), contenidoPaquete: '2 polos' });
    mathyu.crearGuiaShalom.mockReset().mockResolvedValue({ orderNumber: '66479331', orderCode: '3KTH' });
    await svc.crearGuiaDesdeDespacho(9, 100);
    expect(mathyu.crearGuiaShalom.mock.calls[0][1].declaration).toBe('clothes');
  });

  it('cuenta de empresa: si Shalom la rechaza, reintenta sin la declaración y con la misma clave', async () => {
    const { svc, mathyu, lat } = preparar({ sondeoFalla: false });
    mathyu.crearGuiaShalom.mockReset()
      .mockRejectedValueOnce(Object.assign(new Error('La declaración jurada solo es para persona natural.'), { mathyuStatus: 400 }))
      .mockResolvedValueOnce({ orderNumber: '66479331', orderCode: '3KTH' });
    const r = await svc.crearGuiaDesdeDespacho(9, 100);
    expect(mathyu.crearGuiaShalom).toHaveBeenCalledTimes(2);
    expect(mathyu.crearGuiaShalom.mock.calls[1][1]).not.toHaveProperty('declaration');
    expect(mathyu.crearGuiaShalom.mock.calls[1][1].securityCode).toBe(mathyu.crearGuiaShalom.mock.calls[0][1].securityCode);
    expect(lat.createOrder).not.toHaveBeenCalled();
    expect(r.nroOrden).toBe('66479331');
  });

  it('si Mathyu la exige con guía de remisión, reintenta sin ella (demo.ropa 04-12)', async () => {
    const { svc, mathyu } = preparar({ sondeoFalla: false });
    mathyu.crearGuiaShalom.mockReset()
      .mockRejectedValueOnce(Object.assign(new Error('La declaración jurada va con al menos una guía de remisión (referralGuides).'), { mathyuStatus: 400 }))
      .mockResolvedValueOnce({ orderNumber: '66479331', orderCode: '3KTH' });
    const r = await svc.crearGuiaDesdeDespacho(9, 100);
    expect(mathyu.crearGuiaShalom).toHaveBeenCalledTimes(2);
    expect(mathyu.crearGuiaShalom.mock.calls[1][1]).not.toHaveProperty('declaration');
    expect(r.nroOrden).toBe('66479331');
  });

  it('otro rechazo de Shalom no se reintenta', async () => {
    const { svc, mathyu } = preparar({ sondeoFalla: false });
    mathyu.crearGuiaShalom.mockReset().mockRejectedValue(Object.assign(new Error('Ingrese un producto válido'), { mathyuStatus: 400 }));
    await expect(svc.crearGuiaDesdeDespacho(9, 100)).rejects.toThrow('Ingrese un producto válido');
    expect(mathyu.crearGuiaShalom).toHaveBeenCalledTimes(1);
  });

  it('si las agencias de Mathyu responden, no va a .lat: queda pendiente', async () => {
    const { svc, lat } = preparar({ sondeoFalla: false });
    await expect(svc.crearGuiaDesdeDespacho(9, 100)).rejects.toThrow(/pendiente/);
    expect(lat.createOrder).not.toHaveBeenCalled();
  });

  it('un timeout de Mathyu no pasa a .lat (la guía pudo quedar creada)', async () => {
    const { svc, lat } = preparar({ sondeoFalla: true, error: new Error('The operation was aborted due to timeout') });
    await expect(svc.crearGuiaDesdeDespacho(9, 100)).rejects.toThrow(/pendiente/);
    expect(lat.createOrder).not.toHaveBeenCalled();
  });

  it('si Shalom bloquea el ingreso (verificación de seguridad) la guía queda pendiente, no como rechazo (01-12)', async () => {
    const bloqueo = Object.assign(new Error('Shalom Pro no aceptó el ingreso: Verificación de seguridad fallida. Intenta de nuevo.. Si cambiaste la contraseña, vuelve a conectar la cuenta con PUT /v1/shalom/pro/account.'), { mathyuStatus: 400, courierCaido: false });
    const { svc, lat, prisma } = preparar({ sondeoFalla: false, error: bloqueo });
    const fallo: any = await svc.crearGuiaDesdeDespacho(9, 100).catch((e) => e);
    expect(fallo.getStatus()).toBe(503);
    expect(fallo.getResponse()).toMatchObject({ codigo: 'COURIER_CAIDO' });
    expect(fallo.getResponse().message).toMatch(/pendiente/);
    expect(fallo.getResponse().message).not.toMatch(/PUT|\/v1\//);
    expect(lat.createOrder).not.toHaveBeenCalled();
    expect(prisma.envioDespacho.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ guiaPendiente: true }) }),
    );
  });

  it('un rechazo 400 de Shalom vía Mathyu se avisa tal cual, sin .lat', async () => {
    const { svc, lat } = preparar({ sondeoFalla: true, error: Object.assign(new Error('Celular inválido'), { mathyuStatus: 400, courierCaido: false }) });
    await expect(svc.crearGuiaDesdeDespacho(9, 100)).rejects.toThrow(/Shalom rechazó el envío: Celular inválido/);
    expect(lat.createOrder).not.toHaveBeenCalled();
  });
});

describe('ShalomService · Mathyu caído al crear la guía con .lat sin plan (06-12)', () => {
  it('no pregunta a .lat: la guía queda pendiente', async () => {
    const mathyu = { activo: true, crearGuiaShalom: jest.fn().mockRejectedValue(Object.assign(new Error('Ocurrió un error inesperado'), { mathyuStatus: 500, courierCaido: true })) };
    const lat: any = {
      mathyuCliente: mathyu,
      latDisponible: jest.fn().mockReturnValue(false),
      mathyuNoResponde: jest.fn().mockResolvedValue(true),
      getAgencias: jest.fn().mockResolvedValue({
        success: true,
        data: ['7', '582'].map((terId) => ({ terId, nombre: `A${terId}`, departamento: 'LIMA', provincia: 'LIMA', distrito: 'LIMA', estado: 'ACTIVO', aereo: false, label: `A${terId} - LIMA - LIMA` })),
        total: 2,
      }),
      quote: jest.fn(),
      catalogoProductos: jest.fn().mockResolvedValue({}),
      consultarDni: jest.fn().mockResolvedValue({ data: { nombres: 'JOSE', apellidoPaterno: 'MENDOZA', apellidoMaterno: 'B' } }),
      createOrder: jest.fn(),
    };
    const prisma: any = {
      empresa: {
        findUnique: jest.fn().mockResolvedValue({
          id: 100, nombreComercial: 'Tienda Demo', razonSocial: 'Tienda Demo SAC', shalomEmail: 'demo@tienda.com', shalomPassword: 'secreta',
          shalomInstanceId: 'inst-1', shalomInstanceEstado: 'CONECTADA', shalomAgenciaOrigenId: '7', shalomAgenciaOrigenNombre: 'A7 - LIMA - LIMA',
          plan: { nombre: 'CORPORATIVO', features: [{ featureKey: 'tieneShalomGuias', enabled: true }] },
        }),
        update: jest.fn(),
      },
      envioDespacho: {
        findFirst: jest.fn().mockResolvedValue({
          id: 55, nroOrden: null, claveOrden: null, agenciaDestino: 'A582 - LIMA - LIMA', shalomAgenciaDestinoId: '582', celularDest: '999888777',
          direccionDestino: null, nombreDestinatario: 'María Quispe', dniDestinatario: '44273815', contenidoPaquete: '1 Caja', nroPaquetes: 1,
          montoCOD: null, guiaPendiente: false, comprobante: { id: 9, serie: 'B001', correlativo: 12, cliente: null, detalles: [] },
        }),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const svc = new ShalomService(prisma, lat);
    const fallo: any = await svc.crearGuiaDesdeDespacho(9, 100).catch((e) => e);
    expect(fallo.getStatus()).toBe(503);
    expect(fallo.getResponse().message).toMatch(/pendiente/);
    expect(lat.mathyuNoResponde).not.toHaveBeenCalled();
    expect(lat.createOrder).not.toHaveBeenCalled();
  });
});
