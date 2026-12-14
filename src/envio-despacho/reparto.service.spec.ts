import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { RepartoService } from './reparto.service';

/**
 * Reparto propio: quién puede qué y, sobre todo, el dinero.
 *
 * Sin base de datos: Prisma, el servicio de despachos y el de pagos van
 * simulados. Lo que se defiende acá:
 *
 *  - un usuario cualquiera no entra al panel del jefe ni al del motorizado;
 *  - el motorizado no toca la entrega de un compañero;
 *  - declarar un cobro NO registra ningún pago;
 *  - confirmar un cobro registra el pago UNA sola vez, aunque se haga clic dos
 *    veces, y si el registro falla la confirmación se suelta.
 */
describe('RepartoService', () => {
  const EMPRESA = 3;
  const admin = { id: 1, rol: 'ADMIN_EMPRESA', empresaId: EMPRESA };
  const jefe = { id: 2, rol: 'USUARIO_EMPRESA', empresaId: EMPRESA, jefeReparto: true };
  const vendedora = { id: 4, rol: 'USUARIO_EMPRESA', empresaId: EMPRESA };
  const motorizado = { id: 9, rol: 'USUARIO_EMPRESA', empresaId: EMPRESA, repartidorId: 7 };

  const despachoBase = () => ({
    id: 50,
    comprobanteId: 120,
    transportista: 'PROPIOS',
    estado: 'ENTREGADO',
    repartidorId: 7,
    repartidor: { id: 7, nombre: 'Luis', color: '#ff0000', celular: '999111222' },
    tipoEnvio: 'DOMICILIO',
    agenciaDestino: 'Av. Los Olivos 123',
    direccionDestino: null,
    distrito: 'Comas',
    provincia: 'Lima',
    referencia: 'Frente al parque',
    observaciones: null,
    coordenadas: null,
    nombreDestinatario: 'Diego Ortega',
    celularDest: '991065217',
    nroPaquetes: 2,
    fechaEstimada: new Date('2026-11-28T12:00:00.000Z'),
    turnoEnvio: 'TARDE',
    tipoVentaReparto: 'CONTRAENTREGA',
    formaPagoCobro: 'YAPE',
    montoCOD: null,
    entregadoEn: new Date('2026-11-28T20:00:00.000Z'),
    noEntregadoEn: null,
    noEntregadoMotivo: null,
    intentosEntrega: 0,
    cobroDeclaradoMonto: 80,
    cobroDeclaradoMedio: 'YAPE',
    cobroDeclaradoReferencia: '55667788',
    cobroDeclaradoEn: new Date('2026-11-28T20:01:00.000Z'),
    cobroDeclaradoPor: 'Luis',
    cobroConfirmadoEn: null as Date | null,
    cobroConfirmadoPor: null as string | null,
    historial: [],
    notasExtra: [] as any[],
    comprobante: {
      id: 120,
      serie: 'NV01',
      correlativo: 12,
      mtoImpVenta: 80,
      saldo: 80,
      estadoPago: 'PENDIENTE_PAGO',
      estadoEnvioSunat: 'NO_ENVIADO',
      tipoMoneda: 'PEN',
      tipoCambio: null,
      empresaId: EMPRESA,
      cliente: { nombre: 'Diego Ortega', telefono: '991065217' },
      detalles: [{ cantidad: 2, descripcion: 'Cemento Sol 42.5 kg' }],
    },
  });

  let prisma: any;
  let despachos: any;
  let pagos: any;
  let servicio: RepartoService;

  beforeEach(() => {
    prisma = {
      envioDespacho: {
        findFirst: jest.fn(),
        findUnique: jest.fn().mockResolvedValue({ estado: 'ENTREGADO', historial: [], repartidor: { nombre: 'Luis' } }),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      evidenciaEntrega: { groupBy: jest.fn().mockResolvedValue([]) },
      repartidor: {
        findFirst: jest.fn().mockResolvedValue({ id: 7, nombre: 'Luis', activo: true }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      usuario: { findUnique: jest.fn().mockResolvedValue({ nombre: 'Ana Jefa' }) },
      empresa: { findUnique: jest.fn().mockResolvedValue({ nroOperacionUnico: false }) },
      comprobante: { findMany: jest.fn().mockResolvedValue([]) },
      pago: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(async (fn: any) => fn(prisma)),
    };
    despachos = {
      update: jest.fn().mockResolvedValue({}),
      marcarComoRepartidor: jest.fn().mockResolvedValue(undefined),
      marcarNoEntregado: jest.fn().mockResolvedValue(undefined),
      comprobanteDeToken: jest.fn(),
      entregaPorToken: jest.fn(),
    };
    pagos = { registrarPago: jest.fn().mockResolvedValue({}) };
    servicio = new RepartoService(prisma, despachos, pagos);
  });

  describe('quién entra', () => {
    it('el admin y el jefe de reparto entran al panel del jefe', () => {
      expect(servicio.exigirJefe(admin)).toBe(EMPRESA);
      expect(servicio.exigirJefe(jefe)).toBe(EMPRESA);
    });

    it('una vendedora o un motorizado no', () => {
      expect(() => servicio.exigirJefe(vendedora)).toThrow(ForbiddenException);
      expect(() => servicio.exigirJefe(motorizado)).toThrow(ForbiddenException);
      expect(() => servicio.exigirJefe(undefined)).toThrow(ForbiddenException);
    });

    it('un admin sin empresa (ADMIN_SISTEMA suelto) tampoco: no hay de quién listar', () => {
      expect(() => servicio.exigirJefe({ id: 1, rol: 'ADMIN_SISTEMA', empresaId: null })).toThrow(
        ForbiddenException,
      );
    });

    it('los endpoints del jefe rechazan a quien no lo es, sin consultar nada', async () => {
      await expect(servicio.pedidosDelJefe(vendedora, {})).rejects.toBeInstanceOf(ForbiddenException);
      await expect(servicio.asignar(motorizado, { comprobanteIds: [1], repartidorId: 7 })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(servicio.confirmarCobro(motorizado, 120, {})).rejects.toBeInstanceOf(ForbiddenException);
      await expect(servicio.motorizados(vendedora)).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.envioDespacho.findMany).not.toHaveBeenCalled();
      expect(prisma.envioDespacho.findFirst).not.toHaveBeenCalled();
    });

    it('"mis entregas" exige un repartidor ligado', async () => {
      await expect(servicio.misEntregas(vendedora, {})).rejects.toBeInstanceOf(ForbiddenException);
      // Ni siquiera el admin: sin repartidor no hay "mis" entregas.
      await expect(servicio.misEntregas(admin, {})).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('un repartidor de otra empresa no vale', async () => {
      prisma.repartidor.findFirst.mockResolvedValue(null);
      await expect(servicio.misEntregas(motorizado, {})).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.repartidor.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 7, empresaId: EMPRESA } }),
      );
    });
  });

  describe('el motorizado solo ve lo suyo', () => {
    it('lista solo PROPIOS de su repartidor y de su empresa, sin anulados', async () => {
      await servicio.misEntregas(motorizado, {});
      const where = prisma.envioDespacho.findMany.mock.calls[0][0].where;
      expect(where.AND[0]).toEqual({
        transportista: 'PROPIOS',
        repartidorId: 7,
        comprobante: {
          empresaId: EMPRESA,
          estadoEnvioSunat: { not: 'ANULADO' },
          NOT: { estadoPago: 'ANULADO' },
        },
      });
    });

    it('la entrega no lleva el total de la venta ni quién confirmó el cobro', async () => {
      prisma.envioDespacho.findMany.mockResolvedValue([
        { ...despachoBase(), estado: 'EN_CAMINO', cobroConfirmadoEn: new Date(), cobroConfirmadoPor: 'Ana Jefa' },
      ]);
      const res = await servicio.misEntregas(motorizado, { ver: 'TODAS' });
      const entrega = res.data[0];
      expect(entrega).toMatchObject({
        comprobanteId: 120,
        referencia: 'NV01-00000012',
        situacion: 'EN_CAMINO',
        destinatario: 'Diego Ortega',
        direccion: 'Av. Los Olivos 123',
        referencia_direccion: 'Frente al parque',
        paquetes: 2,
        items: [{ cantidad: 2, descripcion: 'Cemento Sol 42.5 kg' }],
      });
      const texto = JSON.stringify(res);
      for (const prohibido of ['total', 'saldoPendiente', 'mtoImpVenta', 'confirmadoPor', 'Ana Jefa', 'empresaId']) {
        expect(texto).not.toContain(prohibido);
      }
      expect(res.repartidor).toEqual({ id: 7, nombre: 'Luis' });
    });

    it('"ver" separa pendientes de hechas y el resumen cuenta todo', async () => {
      prisma.envioDespacho.findMany.mockResolvedValue([
        { ...despachoBase(), comprobanteId: 1, estado: 'CONFIRMADO', cobroDeclaradoEn: null },
        { ...despachoBase(), comprobanteId: 2, estado: 'EN_CAMINO', cobroDeclaradoEn: null },
        { ...despachoBase(), comprobanteId: 3, estado: 'CONFIRMADO', noEntregadoEn: new Date(), cobroDeclaradoEn: null },
        { ...despachoBase(), comprobanteId: 4, estado: 'ENTREGADO' },
      ]);
      const pendientes = await servicio.misEntregas(motorizado, {});
      expect(pendientes.data.map((e) => e.comprobanteId)).toEqual([1, 2, 3]);
      const hechas = await servicio.misEntregas(motorizado, { ver: 'HECHAS' });
      expect(hechas.data.map((e) => e.comprobanteId)).toEqual([4]);
      expect(hechas.resumen).toEqual({
        pendientes: 1,
        enCamino: 1,
        entregados: 1,
        noEntregados: 1,
        cobradoDeclarado: 80,
      });
    });

    it('la entrega de un compañero responde 404 y no se marca nada', async () => {
      prisma.envioDespacho.findFirst.mockResolvedValue(null);
      await expect(servicio.marcarEstado(motorizado, 999, 'ENTREGADO')).rejects.toBeInstanceOf(NotFoundException);
      // Se buscó con SU repartidor: el id de la ruta solo no alcanza.
      expect(prisma.envioDespacho.findFirst.mock.calls[0][0].where).toMatchObject({
        comprobanteId: 999,
        repartidorId: 7,
        transportista: 'PROPIOS',
      });
      expect(despachos.marcarComoRepartidor).not.toHaveBeenCalled();
    });

    it('marca por el camino común, firmado con su usuario', async () => {
      prisma.envioDespacho.findFirst.mockResolvedValue({ ...despachoBase(), estado: 'EN_CAMINO' });
      await servicio.marcarEstado(motorizado, 120, 'entregado');
      expect(despachos.marcarComoRepartidor).toHaveBeenCalledWith(120, EMPRESA, 'ENTREGADO', {
        usuarioId: 9,
        origen: 'su usuario',
        hechoEn: expect.any(Date),
      });
    });

    it('"no entregado" con un motivo inválido no llega al despacho', async () => {
      prisma.envioDespacho.findFirst.mockResolvedValue({ ...despachoBase(), estado: 'EN_CAMINO' });
      await expect(servicio.noEntregado(motorizado, 120, { motivo: 'PORQUE_SI' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(servicio.noEntregado(motorizado, 120, { motivo: 'OTRO' })).rejects.toThrow(/nota es obligatoria/);
      expect(despachos.marcarNoEntregado).not.toHaveBeenCalled();
    });

    it('"no entregado" queda firmado con el nombre de su repartidor', async () => {
      prisma.envioDespacho.findFirst.mockResolvedValue({ ...despachoBase(), estado: 'EN_CAMINO' });
      await servicio.noEntregado(motorizado, 120, { motivo: 'CLIENTE_AUSENTE', nota: 'nadie abrió' });
      expect(despachos.marcarNoEntregado).toHaveBeenCalledWith(120, EMPRESA, {
        guardado: 'CLIENTE_AUSENTE: nadie abrió',
        texto: 'Cliente ausente — nadie abrió',
        usuarioId: 9,
        quien: 'Luis',
        en: expect.any(Date),
      });
    });

    describe('sin señal: la cola del celular reenvía', () => {
      it('"entregado" repetido sobre un pedido ya entregado responde bien y no toca nada', async () => {
        prisma.envioDespacho.findFirst.mockResolvedValue({ ...despachoBase(), estado: 'ENTREGADO' });
        const res = await servicio.marcarEstado(motorizado, 120, 'ENTREGADO');
        expect(res.comprobanteId).toBe(120);
        expect(despachos.marcarComoRepartidor).not.toHaveBeenCalled();
        expect(prisma.envioDespacho.updateMany).not.toHaveBeenCalled();
      });

      it('"en camino" repetido responde bien y no toca nada', async () => {
        prisma.envioDespacho.findFirst.mockResolvedValue({ ...despachoBase(), estado: 'EN_CAMINO' });
        await servicio.marcarEstado(motorizado, 120, 'EN_CAMINO');
        expect(despachos.marcarComoRepartidor).not.toHaveBeenCalled();
      });

      it('"no entregado" repetido con el mismo motivo responde bien; otro motivo sigue la regla', async () => {
        prisma.envioDespacho.findFirst.mockResolvedValue({
          ...despachoBase(),
          estado: 'CONFIRMADO',
          noEntregadoEn: new Date(),
          noEntregadoMotivo: 'CLIENTE_AUSENTE: nadie abrió',
        });
        await servicio.noEntregado(motorizado, 120, { motivo: 'CLIENTE_AUSENTE', nota: 'nadie abrió' });
        expect(despachos.marcarNoEntregado).not.toHaveBeenCalled();
        await servicio.noEntregado(motorizado, 120, { motivo: 'DIRECCION_INCORRECTA' });
        expect(despachos.marcarNoEntregado).toHaveBeenCalledTimes(1);
      });

      it('la hora real llega al despacho: ahora − (enviadoEn − hechoEn)', async () => {
        prisma.envioDespacho.findFirst.mockResolvedValue({ ...despachoBase(), estado: 'EN_CAMINO' });
        const antes = Date.now();
        // Reloj del celular adelantado 2 h; lo hizo 30 min antes de mandarlo.
        await servicio.marcarEstado(motorizado, 120, 'ENTREGADO', {
          hechoEn: new Date(antes + 2 * 3600_000 - 30 * 60_000).toISOString(),
          enviadoEn: new Date(antes + 2 * 3600_000).toISOString(),
        });
        const hecho: Date = despachos.marcarComoRepartidor.mock.calls[0][3].hechoEn;
        expect(Math.abs(hecho.getTime() - (antes - 30 * 60_000))).toBeLessThan(5_000);
      });
    });
  });

  describe('declarar el cobro', () => {
    beforeEach(() => {
      prisma.envioDespacho.findFirst.mockResolvedValue({
        ...despachoBase(),
        cobroDeclaradoEn: null,
        cobroDeclaradoMonto: null,
      });
    });

    it('guarda lo declarado y NO registra ningún pago', async () => {
      await servicio.declararCobro(motorizado, 120, { monto: 80.004, medio: 'yape', referencia: ' 55667788 ' });
      expect(prisma.envioDespacho.updateMany).toHaveBeenCalledWith({
        where: { id: 50, cobroConfirmadoEn: null },
        data: {
          cobroDeclaradoMonto: 80,
          cobroDeclaradoMedio: 'YAPE',
          cobroDeclaradoReferencia: '55667788',
          cobroDeclaradoEn: expect.any(Date),
          cobroDeclaradoPor: 'Luis',
        },
      });
      expect(pagos.registrarPago).not.toHaveBeenCalled();
    });

    it('rechaza un medio que no existe y un monto en cero', async () => {
      await expect(servicio.declararCobro(motorizado, 120, { monto: 80, medio: 'BITCOIN' })).rejects.toThrow(
        /efectivo, Yape, Plin, transferencia o POS/,
      );
      await expect(servicio.declararCobro(motorizado, 120, { monto: 0, medio: 'EFECTIVO' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.envioDespacho.updateMany).not.toHaveBeenCalled();
    });

    it('si el jefe ya lo confirmó, no se puede cambiar', async () => {
      prisma.envioDespacho.findFirst.mockResolvedValue({ ...despachoBase(), cobroConfirmadoEn: new Date() });
      await expect(servicio.declararCobro(motorizado, 120, { monto: 80, medio: 'EFECTIVO' })).rejects.toThrow(
        /ya confirmó este cobro/,
      );
      expect(prisma.envioDespacho.updateMany).not.toHaveBeenCalled();
    });

    it('si el jefe lo confirma justo en ese instante, tampoco', async () => {
      prisma.envioDespacho.updateMany.mockResolvedValue({ count: 0 });
      await expect(servicio.declararCobro(motorizado, 120, { monto: 80, medio: 'EFECTIVO' })).rejects.toThrow(
        /ya confirmó este cobro/,
      );
    });

  });

  describe('confirmar el cobro', () => {
    beforeEach(() => {
      prisma.envioDespacho.findFirst.mockResolvedValue(despachoBase());
    });

    it('registra el pago con el usuario del jefe y lo que declaró el motorizado', async () => {
      await servicio.confirmarCobro(jefe, 120, {});
      expect(pagos.registrarPago).toHaveBeenCalledTimes(1);
      expect(pagos.registrarPago).toHaveBeenCalledWith(
        120,
        expect.objectContaining({ monto: 80, medioPago: 'YAPE', referencia: '55667788' }),
        2,
        EMPRESA,
      );
      // La confirmación se toma ANTES de registrar, condicionada a que esté libre.
      expect(prisma.envioDespacho.updateMany.mock.calls[0][0]).toMatchObject({
        where: { id: 50, cobroConfirmadoEn: null },
        data: { cobroConfirmadoEn: expect.any(Date), cobroConfirmadoPor: 'Ana Jefa' },
      });
      expect(prisma.envioDespacho.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
        pagos.registrarPago.mock.invocationCallOrder[0],
      );
    });

    it('dos clics seguidos registran UN solo pago', async () => {
      // Los dos leen el despacho sin confirmar; solo el primero toma la confirmación.
      prisma.envioDespacho.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });
      const [uno, dos] = await Promise.allSettled([
        servicio.confirmarCobro(jefe, 120, {}),
        servicio.confirmarCobro(jefe, 120, {}),
      ]);
      expect([uno.status, dos.status].sort()).toEqual(['fulfilled', 'rejected']);
      expect(pagos.registrarPago).toHaveBeenCalledTimes(1);
    });

    it('un cobro ya confirmado da 400 y no toca la venta', async () => {
      prisma.envioDespacho.findFirst.mockResolvedValue({
        ...despachoBase(),
        cobroConfirmadoEn: new Date(),
        cobroConfirmadoPor: 'Ana Jefa',
      });
      await expect(servicio.confirmarCobro(jefe, 120, {})).rejects.toThrow(/ya fue confirmado por Ana Jefa/);
      expect(pagos.registrarPago).not.toHaveBeenCalled();
      expect(prisma.envioDespacho.updateMany).not.toHaveBeenCalled();
    });

    it('sin saldo no hay nada que registrar', async () => {
      const d = despachoBase();
      d.comprobante.saldo = 0;
      d.comprobante.estadoPago = 'COMPLETADO';
      prisma.envioDespacho.findFirst.mockResolvedValue(d);
      await expect(servicio.confirmarCobro(jefe, 120, {})).rejects.toThrow(/ya no tiene saldo/);
      expect(pagos.registrarPago).not.toHaveBeenCalled();
    });

    it('un monto explícito mayor a la deuda se rechaza', async () => {
      await expect(servicio.confirmarCobro(jefe, 120, { monto: 90 })).rejects.toThrow(
        /S\/ 90\.00.*mayor.*S\/ 80\.00/,
      );
      expect(pagos.registrarPago).not.toHaveBeenCalled();
    });

    it('el jefe puede corregir monto, medio y referencia', async () => {
      await servicio.confirmarCobro(admin, 120, { monto: 50.5, medio: 'efectivo', referencia: '' });
      const dto = pagos.registrarPago.mock.calls[0][1];
      expect(pagos.registrarPago.mock.calls[0].slice(2)).toEqual([1, EMPRESA]);
      expect(dto).toMatchObject({ monto: 50.5, medioPago: 'EFECTIVO' });
      // Referencia vacía = el jefe la quitó (lo declarado como Yape fue efectivo).
      expect(dto).not.toHaveProperty('referencia');
      expect(prisma.envioDespacho.updateMany.mock.calls[0][0].data).toMatchObject({
        cobroDeclaradoMonto: 50.5,
        cobroDeclaradoMedio: 'EFECTIVO',
        cobroDeclaradoReferencia: null,
      });
    });

    it('un medio inválido escrito por el jefe se rechaza', async () => {
      await expect(servicio.confirmarCobro(jefe, 120, { medio: 'CHEQUE' })).rejects.toThrow(
        /efectivo, Yape, Plin, transferencia o POS/,
      );
    });

    it('lo declarado por encima de la deuda (un flete) no entra a la venta', async () => {
      prisma.envioDespacho.findFirst.mockResolvedValue({ ...despachoBase(), cobroDeclaradoMonto: 90 });
      await servicio.confirmarCobro(jefe, 120, {});
      expect(pagos.registrarPago).toHaveBeenCalledWith(120, expect.objectContaining({ monto: 80 }), 2, EMPRESA);
    });

    it('sin declaración previa, confirma el saldo en efectivo o con la forma de pago del despacho', async () => {
      prisma.envioDespacho.findFirst.mockResolvedValue({
        ...despachoBase(),
        cobroDeclaradoEn: null,
        cobroDeclaradoMonto: null,
        cobroDeclaradoMedio: null,
        cobroDeclaradoReferencia: null,
        formaPagoCobro: 'NO_COBRAR',
      });
      await servicio.confirmarCobro(jefe, 120, {});
      const dto = pagos.registrarPago.mock.calls[0][1];
      expect(dto).toMatchObject({ monto: 80, medioPago: 'EFECTIVO' });
      expect(dto).not.toHaveProperty('referencia');
    });

    it('un paquete con varias notas reparte el cobro, con la operación solo en la primera', async () => {
      const d = despachoBase();
      d.cobroDeclaradoMonto = 110;
      d.notasExtra = [
        {
          comprobante: {
            id: 121, serie: 'NV01', correlativo: 13, mtoImpVenta: 30, saldo: 30,
            estadoPago: 'PENDIENTE_PAGO', estadoEnvioSunat: 'NO_ENVIADO', tipoMoneda: 'PEN', tipoCambio: null,
          },
        },
        {
          // Anulada: no se cobra.
          comprobante: {
            id: 122, serie: 'NV01', correlativo: 14, mtoImpVenta: 500, saldo: 500,
            estadoPago: 'ANULADO', estadoEnvioSunat: 'ANULADO', tipoMoneda: 'PEN', tipoCambio: null,
          },
        },
      ];
      prisma.envioDespacho.findFirst.mockResolvedValue(d);
      await servicio.confirmarCobro(jefe, 120, {});
      expect(pagos.registrarPago).toHaveBeenCalledTimes(2);
      expect(pagos.registrarPago.mock.calls[0].slice(0, 2)).toEqual([
        120,
        expect.objectContaining({ monto: 80, referencia: '55667788' }),
      ]);
      expect(pagos.registrarPago.mock.calls[1][0]).toBe(121);
      expect(pagos.registrarPago.mock.calls[1][1]).toMatchObject({ monto: 30 });
      expect(pagos.registrarPago.mock.calls[1][1]).not.toHaveProperty('referencia');
      expect(pagos.registrarPago.mock.calls[1][1].observacion).toMatch(/NV01-00000012.*55667788/);
    });

    it('si el pago no se registra, la confirmación se suelta y el error llega tal cual', async () => {
      pagos.registrarPago.mockRejectedValue(new BadRequestException('El N° de operación 55667788 ya se registró'));
      await expect(servicio.confirmarCobro(jefe, 120, {})).rejects.toThrow(/ya se registró/);
      const suelta = prisma.envioDespacho.updateMany.mock.calls[1][0];
      expect(suelta.where).toEqual({ id: 50, cobroConfirmadoEn: expect.any(Date) });
      expect(suelta.data).toMatchObject({
        cobroConfirmadoEn: null,
        cobroConfirmadoPor: null,
        cobroDeclaradoMonto: 80,
      });
    });

    it('si entró una parte y falló otra, NO se suelta: se avisa qué falta', async () => {
      const d = despachoBase();
      d.cobroDeclaradoMonto = 110;
      d.notasExtra = [
        {
          comprobante: {
            id: 121, serie: 'NV01', correlativo: 13, mtoImpVenta: 30, saldo: 30,
            estadoPago: 'PENDIENTE_PAGO', estadoEnvioSunat: 'NO_ENVIADO', tipoMoneda: 'PEN', tipoCambio: null,
          },
        },
      ];
      prisma.envioDespacho.findFirst.mockResolvedValue(d);
      pagos.registrarPago.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('caída'));
      await expect(servicio.confirmarCobro(jefe, 120, {})).rejects.toThrow(
        /Se registraron S\/ 80\.00, pero S\/ 30\.00 no se pudieron registrar/,
      );
      // Solo la escritura que tomó la confirmación: nada la devolvió a null.
      expect(prisma.envioDespacho.updateMany).toHaveBeenCalledTimes(1);
    });

    it('valida el N° de operación único antes de tomar la confirmación', async () => {
      prisma.empresa.findUnique.mockResolvedValue({ nroOperacionUnico: true });
      prisma.pago.findMany.mockResolvedValue([
        {
          referencia: '55667788',
          monto: 80,
          fecha: new Date('2026-11-20T15:00:00Z'),
          comprobante: { serie: 'NV01', correlativo: 5, cliente: { nombre: 'Otro Cliente' } },
        },
      ]);
      await expect(servicio.confirmarCobro(jefe, 120, {})).rejects.toThrow(/ya se registró en NV01-5/);
      expect(prisma.envioDespacho.updateMany).not.toHaveBeenCalled();
      expect(pagos.registrarPago).not.toHaveBeenCalled();
    });

    it('un pedido que no es de reparto propio no se confirma por acá', async () => {
      prisma.envioDespacho.findFirst.mockResolvedValue({ ...despachoBase(), transportista: 'SHALOM_PRO' });
      await expect(servicio.confirmarCobro(jefe, 120, {})).rejects.toThrow(/no es de reparto propio/);
    });
  });

  describe('pago del flete al confirmar el cobro', () => {
    const conPlan = (enabled: boolean) =>
      prisma.empresa.findUnique.mockImplementation(async (args: any) =>
        args?.select?.plan
          ? { plan: { nombre: 'X', features: [{ featureKey: 'tieneGastosEnvio', enabled }] } }
          : { nroOperacionUnico: false },
      );
    const datosDelHistorial = () =>
      prisma.envioDespacho.update.mock.calls.map((c: any[]) => c[0].data);

    beforeEach(() => {
      prisma.envioDespacho.findFirst.mockResolvedValue({ ...despachoBase(), costoCourier: 5 });
    });

    it('con el plan, guarda el flete en el despacho y lo anota en el historial', async () => {
      conPlan(true);
      await servicio.confirmarCobro(jefe, 120, { pagoFlete: 12.345 } as any);
      expect(pagos.registrarPago).toHaveBeenCalledTimes(1);
      const datos = datosDelHistorial().find((d: any) => 'costoCourier' in d);
      expect(datos.costoCourier).toBe(12.35);
      expect(datos.historial.at(-1).nota).toMatch(/Pago del flete: S\/ ?12\.35/);
    });

    it('sin el plan responde 403 y NO confirma ni registra el pago', async () => {
      conPlan(false);
      await expect(servicio.confirmarCobro(jefe, 120, { pagoFlete: 10 } as any)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.envioDespacho.updateMany).not.toHaveBeenCalled();
      expect(pagos.registrarPago).not.toHaveBeenCalled();
    });

    it('sin el campo no lee el plan ni toca el flete (apps viejas)', async () => {
      conPlan(false);
      await servicio.confirmarCobro(jefe, 120, {});
      expect(pagos.registrarPago).toHaveBeenCalledTimes(1);
      expect(datosDelHistorial().some((d: any) => 'costoCourier' in d)).toBe(false);
      expect(prisma.empresa.findUnique.mock.calls.some((c: any[]) => c[0]?.select?.plan)).toBe(false);
    });

    it('si falla el pago, el flete no se guarda', async () => {
      conPlan(true);
      pagos.registrarPago.mockRejectedValueOnce(new Error('caja cerrada'));
      await expect(servicio.confirmarCobro(jefe, 120, { pagoFlete: 10 } as any)).rejects.toThrow(/caja cerrada/);
      expect(datosDelHistorial().some((d: any) => 'costoCourier' in d)).toBe(false);
    });

    it('la fila del jefe trae lo que se pagó de flete', async () => {
      conPlan(true);
      const fila: any = await servicio.confirmarCobro(jefe, 120, {});
      expect(fila.costoCourier).toBe(5);
    });
  });

  describe('asignar en lote', () => {
    const fila = (comprobanteId: number, extra: Record<string, unknown> = {}) => ({
      id: comprobanteId * 10,
      comprobanteId,
      estado: 'PREPARANDO',
      transportista: 'PROPIOS',
      repartidorId: null,
      historial: [],
      comprobante: { estadoEnvioSunat: 'NO_ENVIADO', estadoPago: 'PENDIENTE_PAGO' },
      ...extra,
    });

    it('asigna los que puede y devuelve el motivo de los que no', async () => {
      prisma.envioDespacho.findMany.mockResolvedValue([
        fila(1),
        fila(2, { estado: 'ENTREGADO' }),
        fila(3, { estado: 'DEVUELTO' }),
        fila(4, { transportista: 'OLVA' }),
        fila(5, { comprobante: { estadoEnvioSunat: 'ANULADO', estadoPago: 'ANULADO' } }),
        fila(6, { repartidorId: 7 }),
        fila(7, { estado: 'EN_CAMINO', repartidorId: 8 }),
      ]);
      const res = await servicio.asignar(jefe, { comprobanteIds: [1, 2, 3, 4, 5, 6, 7, 99, 1], repartidorId: 7 });
      expect(res.asignados).toBe(3);
      expect(res.omitidos).toEqual([
        { comprobanteId: 2, motivo: 'Ya fue entregado.' },
        { comprobanteId: 3, motivo: 'Ya fue devuelto.' },
        { comprobanteId: 4, motivo: 'No es de reparto propio.' },
        { comprobanteId: 5, motivo: 'La venta está anulada.' },
        { comprobanteId: 99, motivo: 'No se encontró el pedido o no tiene despacho.' },
      ]);
      // Dentro de una transacción, y sin reescribir el que ya estaba con ese repartidor.
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.envioDespacho.updateMany).toHaveBeenCalledTimes(2);
      expect(prisma.envioDespacho.updateMany.mock.calls[0][0]).toMatchObject({
        where: { id: 10, estado: { notIn: ['ENTREGADO', 'DEVUELTO'] } },
        data: { repartidorId: 7 },
      });
      // Solo busca dentro de la empresa del jefe.
      expect(prisma.envioDespacho.findMany.mock.calls[0][0].where).toEqual({
        comprobanteId: { in: [1, 2, 3, 4, 5, 6, 7, 99] },
        comprobante: { empresaId: EMPRESA },
      });
    });

    it('con null quita la asignación, sin pedir repartidor', async () => {
      prisma.envioDespacho.findMany.mockResolvedValue([fila(1, { repartidorId: 7 })]);
      const res = await servicio.asignar(admin, { comprobanteIds: [1], repartidorId: null });
      expect(res).toEqual({ asignados: 1, omitidos: [] });
      expect(prisma.repartidor.findFirst).not.toHaveBeenCalled();
      expect(prisma.envioDespacho.updateMany.mock.calls[0][0].data.repartidorId).toBeNull();
    });

    it('un repartidor de otra empresa o inactivo se rechaza', async () => {
      prisma.repartidor.findFirst.mockResolvedValue(null);
      await expect(servicio.asignar(jefe, { comprobanteIds: [1], repartidorId: 70 })).rejects.toThrow(
        /no existe en tu empresa/,
      );
      prisma.repartidor.findFirst.mockResolvedValue({ id: 7, nombre: 'Luis', activo: false });
      await expect(servicio.asignar(jefe, { comprobanteIds: [1], repartidorId: 7 })).rejects.toThrow(/está inactivo/);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('si se cerró mientras se asignaba, queda omitido', async () => {
      prisma.envioDespacho.findMany.mockResolvedValue([fila(1)]);
      prisma.envioDespacho.updateMany.mockResolvedValue({ count: 0 });
      const res = await servicio.asignar(jefe, { comprobanteIds: [1], repartidorId: 7 });
      expect(res).toEqual({ asignados: 0, omitidos: [{ comprobanteId: 1, motivo: 'Se cerró mientras lo asignabas.' }] });
    });
  });

  describe('reprogramar y devolver', () => {
    it('reprogramar limpia el "no entregado" y deja la nota en el historial', async () => {
      prisma.envioDespacho.findFirst.mockResolvedValue({
        ...despachoBase(),
        estado: 'CONFIRMADO',
        noEntregadoEn: new Date(),
        noEntregadoMotivo: 'CLIENTE_AUSENTE',
      });
      await servicio.reprogramar(jefe, 120, { fechaEstimada: '2026-11-30', turnoEnvio: 'MANANA', repartidorId: null });
      const data = prisma.envioDespacho.update.mock.calls[0][0].data;
      expect(data).toMatchObject({
        fechaEstimada: new Date('2026-11-30T12:00:00.000Z'),
        turnoEnvio: 'MANANA',
        repartidorId: null,
        noEntregadoEn: null,
        noEntregadoMotivo: null,
      });
      expect(data.historial.at(-1).nota).toBe('Reprogramado para el 30/11/2026, turno mañana, sin repartidor asignado');
      // No estaba en la calle: el estado no se toca.
      expect(despachos.update).not.toHaveBeenCalled();
    });

    it('si estaba en camino, vuelve al almacén sin avisar al cliente', async () => {
      prisma.envioDespacho.findFirst.mockResolvedValue({ ...despachoBase(), estado: 'EN_CAMINO' });
      await servicio.reprogramar(jefe, 120, { fechaEstimada: '2026-11-30' });
      expect(despachos.update).toHaveBeenCalledWith(
        120,
        EMPRESA,
        { estado: 'CONFIRMADO', notificar: false },
        2,
        expect.any(String),
      );
    });

    it('no se reprograma lo cerrado, ni sin decir qué cambia, ni a una fecha que no existe', async () => {
      prisma.envioDespacho.findFirst.mockResolvedValue(despachoBase());
      await expect(servicio.reprogramar(jefe, 120, { fechaEstimada: '2026-11-30' })).rejects.toThrow(
        /ya fue entregado/,
      );
      prisma.envioDespacho.findFirst.mockResolvedValue({ ...despachoBase(), estado: 'CONFIRMADO' });
      await expect(servicio.reprogramar(jefe, 120, {})).rejects.toThrow(/Indica la nueva fecha/);
      await expect(servicio.reprogramar(jefe, 120, { fechaEstimada: '2026-02-31' })).rejects.toThrow(/no existe/);
    });

    it('devolver pasa a DEVUELTO sin aviso', async () => {
      prisma.envioDespacho.findFirst.mockResolvedValue({ ...despachoBase(), estado: 'CONFIRMADO' });
      await servicio.devolver(jefe, 120, ' cliente canceló ');
      expect(despachos.update).toHaveBeenCalledWith(
        120,
        EMPRESA,
        { estado: 'DEVUELTO', notificar: false },
        2,
        'Devuelto por el jefe de reparto: cliente canceló',
      );
    });

    it('no se devuelve lo entregado ni lo ya devuelto', async () => {
      prisma.envioDespacho.findFirst.mockResolvedValue(despachoBase());
      await expect(servicio.devolver(jefe, 120)).rejects.toThrow(/ya fue entregado/);
      prisma.envioDespacho.findFirst.mockResolvedValue({ ...despachoBase(), estado: 'DEVUELTO' });
      await expect(servicio.devolver(jefe, 120)).rejects.toThrow(/ya figura como devuelto/);
      expect(despachos.update).not.toHaveBeenCalled();
    });
  });

  describe('panel del jefe', () => {
    it('arma filas, contadores del día y resumen por motorizado', async () => {
      const porSalir = { ...despachoBase(), id: 51, comprobanteId: 1, estado: 'PREPARANDO', repartidorId: null, repartidor: null, cobroDeclaradoEn: null, cobroDeclaradoMonto: null };
      const enCamino = { ...despachoBase(), id: 52, comprobanteId: 2, estado: 'EN_CAMINO', cobroDeclaradoEn: null, cobroDeclaradoMonto: null };
      const entregado = { ...despachoBase(), id: 53, comprobanteId: 3 };
      prisma.envioDespacho.findMany
        .mockResolvedValueOnce([porSalir, enCamino, entregado]) // página
        .mockResolvedValueOnce([porSalir, enCamino, entregado]); // día completo
      prisma.envioDespacho.count.mockResolvedValue(3);
      prisma.repartidor.findMany.mockResolvedValue([
        { id: 7, nombre: 'Luis', color: '#ff0000', celular: '999111222', activo: true, usuario: { id: 9 } },
        { id: 8, nombre: 'Marco', color: null, celular: null, activo: true, usuario: null },
        { id: 6, nombre: 'Viejo', color: null, celular: null, activo: false, usuario: null },
      ]);
      prisma.evidenciaEntrega.groupBy.mockResolvedValue([
        { despachoId: 53, etapa: 'ENTREGA', _count: { _all: 2 } },
        { despachoId: 53, etapa: 'DESPACHO', _count: { _all: 1 } },
      ]);

      const res = await servicio.pedidosDelJefe(jefe, { fecha: '2026-11-28' });

      expect(res.total).toBe(3);
      expect(res.page).toBe(1);
      expect(res.totalPages).toBe(1);
      expect(res.resumen).toEqual({
        sinAsignar: 1,
        asignados: 0,
        enCamino: 1,
        entregados: 1,
        noEntregados: 0,
        devueltos: 0,
        porConfirmarCobro: 1,
        montoPorConfirmar: 80,
        montoPorCobrar: 160,
      });
      expect(res.porRepartidor).toEqual([
        {
          repartidorId: 7, nombre: 'Luis', color: '#ff0000', celular: '999111222', tieneUsuario: true,
          asignados: 0, enCamino: 1, entregados: 1, noEntregados: 0, montoDeclarado: 80,
        },
        {
          repartidorId: 8, nombre: 'Marco', color: null, celular: null, tieneUsuario: false,
          asignados: 0, enCamino: 0, entregados: 0, noEntregados: 0, montoDeclarado: 0,
        },
      ]);
      expect(res.data[2]).toMatchObject({
        comprobanteId: 3,
        referencia: 'NV01-00000012',
        situacion: 'ENTREGADO',
        cliente: 'Diego Ortega',
        repartidor: { id: 7, nombre: 'Luis', color: '#ff0000', celular: '999111222' },
        total: 80,
        saldoPendiente: 80,
        aCobrar: 80,
        cobro: { monto: 80, medio: 'YAPE', declaradoPor: 'Luis', confirmadoEn: null },
        noEntregado: null,
        fotosDespacho: 1,
        fotosEntrega: 2,
      });
      expect(res.data[0]).toMatchObject({ situacion: 'SIN_ASIGNAR', repartidorId: null, repartidor: null, cobro: null });
    });

    it('siempre acota a PROPIOS de la empresa y sin anulados; los filtros se suman', async () => {
      await servicio.pedidosDelJefe(jefe, {
        fecha: '2026-11-28',
        situacion: 'NO_ENTREGADO',
        repartidorId: 7,
        sinAsignar: '1',
        buscar: '12',
        page: 2,
        limit: 500,
      });
      const args = prisma.envioDespacho.findMany.mock.calls[0][0];
      expect(args.where.AND[0]).toEqual({
        transportista: 'PROPIOS',
        comprobante: { empresaId: EMPRESA, estadoEnvioSunat: { not: 'ANULADO' }, NOT: { estadoPago: 'ANULADO' } },
      });
      expect(args.where.AND).toHaveLength(6);
      expect(args.take).toBe(200);
      expect(args.skip).toBe(200);
      // Los contadores salen del día, sin los filtros de la lista.
      expect(prisma.envioDespacho.findMany.mock.calls[1][0].where.AND).toHaveLength(2);
    });
  });
});
