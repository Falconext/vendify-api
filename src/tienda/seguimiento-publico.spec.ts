import { NotFoundException } from '@nestjs/common';
import {
  PedidoParaSeguimiento,
  notaPublicaHistorial,
  seguimientoPublico,
} from './seguimiento-publico';
import { TiendaService } from './tienda.service';

const base = (extra: Partial<PedidoParaSeguimiento> = {}): PedidoParaSeguimiento => ({
  codigoSeguimiento: 'PED-ABC-1234',
  estado: 'PENDIENTE',
  estadoEntrega: 'PENDIENTE',
  estadoEnvio: 'SIN_ASIGNAR',
  tipoEntrega: 'RECOJO',
  creadoEn: new Date('2026-11-12T15:00:00Z'),
  clienteNombre: 'María José Pérez',
  subtotal: 100,
  igv: 0,
  total: 100,
  costoEnvio: 0,
  items: [
    {
      id: 1,
      productoId: 7,
      cantidad: 2,
      precioUnit: 50,
      subtotal: 100,
      producto: { descripcion: 'Polo', imagenUrl: null },
    },
  ],
  empresa: {
    nombreComercial: 'Mi Tienda',
    direccionRecojo: 'Av. Tienda 123',
    horarioAtencion: 'Lun-Sáb 9am-7pm',
    costoEnvioFijo: 10,
    envioGratisDesdeSoles: 150,
    tiempoPreparacionMin: 45,
  },
  sede: null,
  historialEstados: [],
  ...extra,
});

describe('seguimiento público del pedido', () => {
  it('recojo: lugar, dirección de la tienda, horario y preparación reales; sin costo de envío', () => {
    const r = seguimientoPublico(base(), null);
    expect(r.entrega).toEqual({
      tipo: 'RECOJO',
      costo: 0,
      motivoSinCosto: null,
      envioGratisDesde: null,
      tiempoPreparacionMin: 45,
      recojo: { lugar: null, direccion: 'Av. Tienda 123', horario: 'Lun-Sáb 9am-7pm' },
      agencia: null,
    });
  });

  it('recojo en una sede: su nombre y dirección ganan a la dirección general', () => {
    const r = seguimientoPublico(base({ sede: { nombre: 'Sede Norte', direccion: 'Jr. Norte 5' } }), null);
    expect(r.entrega.recojo).toEqual({ lugar: 'Sede Norte', direccion: 'Jr. Norte 5', horario: 'Lun-Sáb 9am-7pm' });
  });

  it('sin tiempo de preparación configurado no se inventa uno', () => {
    const r = seguimientoPublico(base({ empresa: { tiempoPreparacionMin: null } }), null);
    expect(r.entrega.tiempoPreparacionMin).toBeNull();
    expect(seguimientoPublico(base({ empresa: { tiempoPreparacionMin: 0 } }), null).entrega.tiempoPreparacionMin).toBeNull();
  });

  it('delivery pagado: el costo real, sin motivo de gratis', () => {
    const r = seguimientoPublico(base({ tipoEntrega: 'ENVIO', costoEnvio: 10, total: 110 }), null);
    expect(r.entrega).toMatchObject({ tipo: 'DOMICILIO', costo: 10, motivoSinCosto: null, recojo: null, agencia: null });
    expect(r.total).toBe(110);
  });

  it('delivery gratis por umbral: dice el umbral', () => {
    const r = seguimientoPublico(base({ tipoEntrega: 'ENVIO', subtotal: 200, total: 200 }), null);
    expect(r.entrega).toMatchObject({ tipo: 'DOMICILIO', costo: 0, motivoSinCosto: 'UMBRAL', envioGratisDesde: 150 });
  });

  it('delivery a coordinar no se presenta como gratis', () => {
    const r = seguimientoPublico(
      base({ tipoEntrega: 'ENVIO', empresa: { envioACoordinar: true, costoEnvioFijo: 10 } }),
      null,
    );
    expect(r.entrega.motivoSinCosto).toBe('A_COORDINAR');
  });

  it('delivery en 0 por un cupón de envío gratis', () => {
    const r = seguimientoPublico(
      base({ tipoEntrega: 'ENVIO', subtotal: 20, cupon: { tipo: 'ENVIO_GRATIS' }, cuponCodigo: 'ENVIOFREE' }),
      null,
    );
    expect(r.entrega.motivoSinCosto).toBe('CUPON');
    expect(r.cuponCodigo).toBe('ENVIOFREE');
  });

  it('tienda sin costo de envío: SIN_COSTO', () => {
    const r = seguimientoPublico(
      base({ tipoEntrega: 'ENVIO', subtotal: 20, empresa: { costoEnvioFijo: 0, envioGratisDesdeSoles: 0 } }),
      null,
    );
    expect(r.entrega.motivoSinCosto).toBe('SIN_COSTO');
  });

  it('agencia: courier, agencia, número de orden y si hay clave, nunca la clave', () => {
    const r = seguimientoPublico(
      base({ tipoEntrega: 'ENVIO', costoEnvio: 10, envioCourier: 'SHALOM', envioAgenciaNombre: 'Shalom Cusco Centro' }),
      { estado: 'EN_AGENCIA', nroOrden: '12345678', claveEnvio: '4821', codigoGuia: 'G-1' },
    );
    expect(r.entrega.agencia).toEqual({
      courier: 'Shalom',
      agencia: 'Shalom Cusco Centro',
      numeroOrden: '12345678',
      tieneClave: true,
      estado: 'EN_AGENCIA',
    });
    expect(JSON.stringify(r)).not.toContain('4821');
  });

  it('agencia todavía sin despacho: sin número ni clave', () => {
    const r = seguimientoPublico(base({ tipoEntrega: 'ENVIO', envioCourier: 'OLVA', envioAgenciaNombre: 'Olva Arequipa' }), null);
    expect(r.entrega.agencia).toEqual({ courier: 'Olva Courier', agencia: 'Olva Arequipa', numeroOrden: null, tieneClave: false, estado: null });
  });

  it('cupón y promociones del pedido', () => {
    const r = seguimientoPublico(
      base({
        descuentoCupon: 10,
        cuponCodigo: 'BIENVENIDA',
        descuentoPromociones: 15.5,
        promocionesAplicadas: [
          { promocionId: 3, nombre: '2x1 polos', descuento: 15.5, lineas: [] },
          { promocionId: 4, nombre: 'Sin efecto', descuento: 0 },
        ],
        total: 74.5,
      }),
      null,
    );
    expect(r).toMatchObject({
      descuentoCupon: 10,
      cuponCodigo: 'BIENVENIDA',
      descuentoPromociones: 15.5,
      promociones: [{ nombre: '2x1 polos', descuento: 15.5 }],
      total: 74.5,
    });
  });
  it('cupón del pedido: descuento, código y total cobrado', () => {
    const r = seguimientoPublico(
      base({ descuentoCupon: '10.00', cuponCodigo: 'BIENVENIDA', total: '90.00', subtotal: '100.00' }),
      null,
    );
    expect(r).toMatchObject({ descuentoCupon: 10, cuponCodigo: 'BIENVENIDA', subtotal: 100, total: 90 });
  });

  it('un cupón que no descontó no se muestra', () => {
    expect(seguimientoPublico(base({ cuponCodigo: 'X', descuentoCupon: 0 }), null).cuponCodigo).toBeNull();
  });

  it('no expone datos sensibles aunque vengan en la fila', () => {
    const fila = {
      ...base(),
      clienteDocumento: '12345678',
      clienteTelefono: '999888777',
      clienteEmail: 'a@b.pe',
      clienteDireccion: 'Calle Secreta 9',
      notasInternas: 'cliente moroso',
      clienteReferencia: 'frente al parque',
      observaciones: 'tocar fuerte',
      medioPago: 'YAPE',
      montoPagado: 100,
      saldoPendiente: 0,
      mpPreferenceId: 'pref-9',
      mpPaymentId: 'mp-1',
      referenciaTransf: 'OP-77',
      vendedorNombre: 'Vendedora Ana',
      repartidorId: 44,
      comprobanteId: 900,
      empresaId: 3,
      id: 321,
      historialEstados: [
        {
          estadoAnterior: 'PENDIENTE',
          estadoNuevo: 'CONFIRMADO',
          creadoEn: new Date(),
          notas: 'Pago confirmado por Mercado Pago (mp-pay-555) vía webhook',
        },
        {
          estadoAnterior: 'CONFIRMADO',
          estadoNuevo: 'CONFIRMADO',
          creadoEn: new Date(),
          notas: 'Entrega: EN_TRANSITO · Repartidor ID: 44 · Pagado: S/ 100.00',
        },
      ],
    } as PedidoParaSeguimiento;
    const r = seguimientoPublico(fila, null);
    const json = JSON.stringify(r);
    for (const s of [
      '12345678', '999888777', 'a@b.pe', 'Calle Secreta', 'parque', 'tocar fuerte', 'moroso',
      'pref-9', 'mp-1', 'mp-pay-555', 'OP-77', 'Ana', 'Repartidor', 'Pagado', 'Pérez',
    ]) {
      expect(json).not.toContain(s);
    }
    expect(r.clienteNombre).toBe('María');
    for (const k of ['comprobanteId', 'empresaId', 'id', 'medioPago', 'montoPagado', 'saldoPendiente', 'observaciones']) {
      expect(r).not.toHaveProperty(k);
    }
    expect(r.historialEstados.map((h) => h.notas)).toEqual([null, 'Entrega: EN_TRANSITO']);
  });

  it('mantiene los campos que usan la página general, Moda y Urbano', () => {
    const r = seguimientoPublico(
      base({
        sede: { nombre: 'Sede Norte', direccion: 'Jr. Norte 5' },
        empresa: { envioACoordinar: true, whatsappTienda: '51999000111', direccionRecojo: 'Av. 1' },
        historialEstados: [{ estadoAnterior: null, estadoNuevo: 'PENDIENTE', creadoEn: new Date(), notas: 'Pedido creado' }],
      }),
      null,
    );
    for (const k of [
      'codigoSeguimiento', 'estado', 'estadoEntrega', 'tipoEntrega', 'creadoEn', 'subtotal', 'igv', 'total',
      'costoEnvio', 'descuentoCupon', 'cuponCodigo', 'descuentoPromociones', 'promociones',
      'items', 'empresa', 'sede', 'historialEstados', 'entrega',
    ]) {
      expect(r).toHaveProperty(k);
    }
    expect(r.items[0]).toMatchObject({ id: 1, cantidad: 2, precioUnit: 50, subtotal: 100, producto: { descripcion: 'Polo' } });
    expect(typeof r.items[0].subtotal).toBe('number');
    expect(r.empresa).toMatchObject({ envioACoordinar: true, whatsappTienda: '51999000111' });
    expect(r.sede).toEqual({ nombre: 'Sede Norte', direccion: 'Jr. Norte 5' });
    expect(r.historialEstados[0]).toMatchObject({ estadoNuevo: 'PENDIENTE', notas: null });
  });

  it('nota pública del historial: solo el tramo "Entrega: ESTADO"', () => {
    expect(notaPublicaHistorial('Entrega: LISTO')).toBe('Entrega: LISTO');
    expect(notaPublicaHistorial('Estado comercial: PENDIENTE -> CONFIRMADO · Entrega: EN_TRANSITO · Tracking: X1')).toBe('Entrega: EN_TRANSITO');
    expect(notaPublicaHistorial('Comprobante B001-00000012')).toBeNull();
    expect(notaPublicaHistorial(null)).toBeNull();
    expect(notaPublicaHistorial('Pago confirmado por Mercado Pago (123) vía retorno')).toBeNull();
  });
});

describe('TiendaService.obtenerPedidoPorCodigo', () => {
  function servicio(pedido: unknown, despacho: unknown = null) {
    const prisma: any = {
      pedidoTienda: { findUnique: jest.fn().mockResolvedValue(pedido) },
      envioDespacho: { findUnique: jest.fn().mockResolvedValue(despacho) },
    };
    const s3: any = { getSignedGetUrl: jest.fn() };
    const svc = new TiendaService(prisma, s3, {} as any, {} as any, {} as any, {} as any, {} as any);
    return { svc, prisma };
  }

  it('código inexistente → 404', async () => {
    const { svc } = servicio(null);
    await expect(svc.obtenerPedidoPorCodigo('NADA')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('pide solo columnas de la lista blanca y busca el despacho del comprobante', async () => {
    const { svc, prisma } = servicio(
      { ...base({ tipoEntrega: 'ENVIO', envioCourier: 'SHALOM' }), comprobanteId: 900 },
      { nroOrden: '555', claveEnvio: '1111' },
    );
    const r = await svc.obtenerPedidoPorCodigo('PED-ABC-1234');
    const select = prisma.pedidoTienda.findUnique.mock.calls[0][0].select;
    for (const k of ['clienteDocumento', 'clienteTelefono', 'clienteEmail', 'clienteDireccion', 'notasInternas', 'mpPaymentId']) {
      expect(select[k]).toBeUndefined();
    }
    expect(prisma.envioDespacho.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { comprobanteId: 900 } }),
    );
    expect(r.entrega.agencia).toMatchObject({ numeroOrden: '555', tieneClave: true });
    expect(r).not.toHaveProperty('comprobanteId');
    expect(JSON.stringify(r)).not.toContain('1111');
  });

  it('recojo no consulta despachos', async () => {
    const { svc, prisma } = servicio({ ...base(), comprobanteId: 900 });
    await svc.obtenerPedidoPorCodigo('PED-ABC-1234');
    expect(prisma.envioDespacho.findUnique).not.toHaveBeenCalled();
  });
});
