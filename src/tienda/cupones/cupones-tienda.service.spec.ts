/**
 * CuponesTiendaService: el panel (crear/editar/activar/borrar con sus
 * validaciones) y el canje contra la base (usos contados en pedidos no
 * cancelados, cliente por celular/documento normalizados, alcance por
 * categoría con subcategorías y variantes, y la reserva con bloqueo).
 */
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { CuponesTiendaService } from './cupones-tienda.service';
import { prismaCupones, type CuponMock, type PedidoMock } from './cupones-tienda.mock';
import { inicioDelDiaLima } from './cupon-tienda';

const EMPRESA = 85;

const cupon = (c: Partial<CuponMock> = {}): CuponMock => ({
  id: 1,
  empresaId: EMPRESA,
  codigo: 'BIENVENIDA',
  tipo: 'PORCENTAJE',
  valor: '10.00',
  activo: true,
  alcance: 'TODO',
  categoriaIds: [],
  productoIds: [],
  ...c,
});

const pedido = (p: Partial<PedidoMock> = {}): PedidoMock => ({
  empresaId: EMPRESA,
  clienteTelefono: '999888777',
  ...p,
});

const armar = (opts: Parameters<typeof prismaCupones>[0] = {}) => {
  const db = prismaCupones(opts);
  return { ...db, service: new CuponesTiendaService(db.prisma) };
};

const CARRITO = [{ productoId: 1, subtotal: 100 }];

describe('Panel · crear y editar', () => {
  const dto = (d: Record<string, unknown> = {}) =>
    ({ codigo: 'VERANO', tipo: 'PORCENTAJE', valor: 15, ...d }) as any;

  it('crea normalizando el código y guarda fechas en hora de Lima', async () => {
    const { service, cupones } = armar();
    const r: any = await service.crear(EMPRESA, dto({ codigo: ' verano 15 ', fechaInicio: '2026-12-01', fechaFin: '2026-12-31' }));
    expect(cupones[0].codigo).toBe('VERANO15');
    expect((cupones[0].fechaInicio as Date).toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect((cupones[0].fechaFin as Date).toISOString()).toBe('2027-01-01T04:59:59.999Z');
    // El panel recibe fechas calendario, no instantes.
    expect(r).toMatchObject({ fechaInicio: '2026-12-01', fechaFin: '2026-12-31', usos: 0 });
  });

  it('código repetido en la misma empresa → 409, aunque se escriba distinto', async () => {
    const { service } = armar({ cupones: [cupon({ codigo: 'VERANO' })] });
    await expect(service.crear(EMPRESA, dto({ codigo: 'verano' }))).rejects.toBeInstanceOf(ConflictException);
  });

  it('el mismo código en otra empresa no choca', async () => {
    const { service } = armar({ cupones: [cupon({ codigo: 'VERANO', empresaId: 99 })] });
    await expect(service.crear(EMPRESA, dto())).resolves.toBeTruthy();
  });

  it.each([
    [{ valor: 0 }, 'entre 1 y 100'],
    [{ valor: 101 }, 'entre 1 y 100'],
    [{ tipo: 'MONTO_FIJO', valor: 0 }, 'mayor a 0'],
    [{ fechaInicio: '2026-12-10', fechaFin: '2026-12-01' }, 'anterior'],
    [{ alcance: 'CATEGORIAS', categoriaIds: [] }, 'categoría'],
    [{ alcance: 'PRODUCTOS', productoIds: [] }, 'producto'],
  ])('rechaza %j', async (cambios, mensaje) => {
    const { service } = armar();
    await expect(service.crear(EMPRESA, dto(cambios))).rejects.toThrow(mensaje);
  });

  it('no acepta categorías o productos de otra empresa', async () => {
    const { service } = armar({
      categorias: [{ id: 3, empresaId: 99 }],
      productos: [{ id: 7, empresaId: 99 }],
    });
    await expect(service.crear(EMPRESA, dto({ alcance: 'CATEGORIAS', categoriaIds: [3] }))).rejects.toThrow('no es de tu tienda');
    await expect(service.crear(EMPRESA, dto({ alcance: 'PRODUCTOS', productoIds: [7] }))).rejects.toThrow('no es de tu tienda');
  });

  it('envío gratis guarda valor 0 y el tope solo aplica a porcentaje', async () => {
    const { service, cupones } = armar();
    await service.crear(EMPRESA, dto({ codigo: 'ENVIO', tipo: 'ENVIO_GRATIS', valor: 25, descuentoMaximo: 10 }));
    expect(cupones[0]).toMatchObject({ valor: 0, descuentoMaximo: null });
  });

  it('editar otro cupón de la empresa → 404; cambiar a un código ya usado → 409', async () => {
    const { service } = armar({ cupones: [cupon({ id: 1, codigo: 'A1B' }), cupon({ id: 2, codigo: 'B2C' })] });
    await expect(service.actualizar(99, 1, dto())).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.actualizar(EMPRESA, 1, dto({ codigo: 'b2c' }))).rejects.toBeInstanceOf(ConflictException);
    await expect(service.actualizar(EMPRESA, 1, dto({ codigo: 'A1B' }))).resolves.toBeTruthy();
  });

  it('activar/desactivar', async () => {
    const { service, cupones } = armar({ cupones: [cupon()] });
    await service.cambiarEstado(EMPRESA, 1, false);
    expect(cupones[0].activo).toBe(false);
    await expect(service.cambiarEstado(99, 1, true)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('borrar: sin pedidos se borra; con pedidos pide desactivarlo', async () => {
    const con = armar({ cupones: [cupon()], pedidos: [pedido({ cuponId: 1 })] });
    await expect(con.service.eliminar(EMPRESA, 1)).rejects.toThrow('desactívalo');
    const sin = armar({ cupones: [cupon()] });
    await expect(sin.service.eliminar(EMPRESA, 1)).resolves.toEqual({ eliminado: true });
  });

  it('el listado trae los usos (sin cancelados) y el descuento otorgado', async () => {
    const { service } = armar({
      cupones: [cupon()],
      pedidos: [
        { ...pedido({ cuponId: 1 }), descuentoCupon: 10 } as any,
        { ...pedido({ cuponId: 1 }), descuentoCupon: 5.5 } as any,
        { ...pedido({ cuponId: 1, estado: 'CANCELADO' }), descuentoCupon: 99 } as any,
      ],
    });
    const [c]: any[] = await service.listar(EMPRESA);
    expect(c).toMatchObject({ codigo: 'BIENVENIDA', valor: 10, usos: 2, descuentoOtorgado: 15.5 });
  });
});

describe('Canje · evaluar contra la base', () => {
  it('código con espacios y minúsculas encuentra el cupón', async () => {
    const { service } = armar({ cupones: [cupon()] });
    const r = await service.evaluar(EMPRESA, ' bienvenida ', CARRITO);
    expect(r).toMatchObject({ valido: true, descuento: 10, codigo: 'BIENVENIDA' });
  });

  it('código de otra empresa no sirve (mensaje genérico)', async () => {
    const { service } = armar({ cupones: [cupon({ empresaId: 99 })] });
    expect(await service.evaluar(EMPRESA, 'BIENVENIDA', CARRITO)).toMatchObject({ valido: false, motivo: 'Cupón no válido' });
  });

  it('vacío no consulta nada y es genérico', async () => {
    const { service, prisma } = armar({ cupones: [cupon()] });
    expect((await service.evaluar(EMPRESA, '   ', CARRITO)).valido).toBe(false);
    expect(prisma.cuponTienda.findFirst).not.toHaveBeenCalled();
  });

  it('usos máximos: los pedidos cancelados liberan su uso', async () => {
    const c = cupon({ usosMaximos: 2 });
    const llenos = armar({ cupones: [c], pedidos: [pedido({ cuponId: 1 }), pedido({ cuponId: 1, clienteTelefono: '911111111' })] });
    expect(await llenos.service.evaluar(EMPRESA, 'BIENVENIDA', CARRITO)).toMatchObject({ codigoMotivo: 'AGOTADO' });
    const unoCancelado = armar({
      cupones: [c],
      pedidos: [pedido({ cuponId: 1 }), pedido({ cuponId: 1, estado: 'CANCELADO' })],
    });
    expect((await unoCancelado.service.evaluar(EMPRESA, 'BIENVENIDA', CARRITO)).valido).toBe(true);
  });

  it('por cliente: reconoce el mismo celular escrito con +51 y espacios', async () => {
    const { service } = armar({
      cupones: [cupon({ usosPorCliente: 1 })],
      pedidos: [pedido({ cuponId: 1, clienteTelefono: '+51 999-888-777' })],
    });
    const r = await service.evaluar(EMPRESA, 'BIENVENIDA', CARRITO, { celular: '999888777' });
    expect(r).toMatchObject({ valido: false, codigoMotivo: 'YA_USADO' });
    // Otro celular sí puede.
    expect((await service.evaluar(EMPRESA, 'BIENVENIDA', CARRITO, { celular: '988777666' })).valido).toBe(true);
  });

  it('por cliente: también por documento aunque cambie de celular', async () => {
    const { service } = armar({
      cupones: [cupon({ usosPorCliente: 1 })],
      pedidos: [pedido({ cuponId: 1, clienteTelefono: '911000000', clienteDocumento: '4567-8912' })],
    });
    const r = await service.evaluar(EMPRESA, 'BIENVENIDA', CARRITO, { celular: '988777666', documento: '45678912' });
    expect(r.codigoMotivo).toBe('YA_USADO');
  });

  it('primera compra: cuenta cualquier pedido previo no cancelado, con o sin cupón', async () => {
    const c = cupon({ soloPrimeraCompra: true });
    const conPrevio = armar({ cupones: [c], pedidos: [pedido({ cuponId: null })] });
    expect((await conPrevio.service.evaluar(EMPRESA, 'BIENVENIDA', CARRITO, { celular: '999888777' })).codigoMotivo).toBe('PRIMERA_COMPRA');
    const soloCancelado = armar({ cupones: [c], pedidos: [pedido({ estado: 'CANCELADO' })] });
    expect((await soloCancelado.service.evaluar(EMPRESA, 'BIENVENIDA', CARRITO, { celular: '999888777' })).valido).toBe(true);
    // Pedidos de otra tienda no cuentan.
    const otraTienda = armar({ cupones: [c], pedidos: [pedido({ empresaId: 99 })] });
    expect((await otraTienda.service.evaluar(EMPRESA, 'BIENVENIDA', CARRITO, { celular: '999888777' })).valido).toBe(true);
  });

  it('alcance por categoría: entra la subcategoría y la variante por su padre', async () => {
    const { service } = armar({
      cupones: [cupon({ valor: 50, alcance: 'CATEGORIAS', categoriaIds: [3] })],
      productos: [
        { id: 10, empresaId: EMPRESA, categoriaId: 31 }, // subcategoría de 3
        { id: 20, empresaId: EMPRESA, categoriaId: 3 }, // padre de la variante
        { id: 21, empresaId: EMPRESA, productoPadreId: 20, categoriaId: null },
        { id: 30, empresaId: EMPRESA, categoriaId: 4 },
        { id: 40, empresaId: EMPRESA, categoriaId: 4, categoriasExtra: [3] }, // categoría extra
      ],
      categorias: [
        { id: 3, empresaId: EMPRESA },
        { id: 31, empresaId: EMPRESA, padreId: 3 },
        { id: 4, empresaId: EMPRESA },
      ],
    });
    const r = await service.evaluar(EMPRESA, 'BIENVENIDA', [
      { productoId: 10, subtotal: 20 },
      { productoId: 21, subtotal: 30 },
      { productoId: 30, subtotal: 100 },
      { productoId: 40, subtotal: 10 },
    ]);
    expect(r).toMatchObject({ valido: true, subtotalElegible: 60, descuento: 30 });
  });

  it('cupón aún no vigente en Lima', async () => {
    const { service } = armar({ cupones: [cupon({ fechaInicio: inicioDelDiaLima('2026-12-01') })] });
    const r = await service.evaluar(EMPRESA, 'BIENVENIDA', CARRITO, { ahora: new Date('2026-12-01T04:00:00Z') });
    expect(r.valido).toBe(false);
  });

  it('aplicable lanza CuponNoValido con el motivo', async () => {
    const { service } = armar({ cupones: [cupon({ montoMinimo: 500 })] });
    await expect(service.aplicable(EMPRESA, 'BIENVENIDA', CARRITO)).rejects.toMatchObject({
      name: 'CuponNoValido',
      message: 'Este cupón requiere una compra mínima de S/ 500.00',
    });
    await expect(service.aplicable(EMPRESA, 'BIENVENIDA', CARRITO)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('Canje · reservar el uso dentro de la transacción', () => {
  const limites = { usosMaximos: 1, usosPorCliente: null, soloPrimeraCompra: false };

  it('bloquea la fila del cupón antes de contar', async () => {
    const { service, prisma, bloqueos } = armar({ cupones: [cupon({ usosMaximos: 1 })] });
    expect(await service.reservarUso(prisma, EMPRESA, { cuponId: 1, limites }, {})).toBeNull();
    expect(bloqueos).toEqual([1]);
    const orden = prisma.$queryRaw.mock.invocationCallOrder[0];
    expect(orden).toBeLessThan(prisma.pedidoTienda.count.mock.invocationCallOrder[0]);
  });

  it('carrera del último uso: el segundo checkout ya ve el pedido del primero', async () => {
    const { service, prisma } = armar({ cupones: [cupon({ usosMaximos: 1 })] });
    // Ambos validaron cuando quedaba 1 uso…
    expect((await service.evaluar(EMPRESA, 'BIENVENIDA', CARRITO)).valido).toBe(true);
    expect((await service.evaluar(EMPRESA, 'BIENVENIDA', CARRITO)).valido).toBe(true);
    // …el primero reserva y crea su pedido dentro de la transacción…
    expect(await service.reservarUso(prisma, EMPRESA, { cuponId: 1, limites }, {})).toBeNull();
    await prisma.pedidoTienda.create({ data: { empresaId: EMPRESA, cuponId: 1, clienteTelefono: '911' } });
    // …y el segundo, al reservar, encuentra el cupón agotado.
    expect(await service.reservarUso(prisma, EMPRESA, { cuponId: 1, limites }, {})).toBe('Este cupón ya se agotó');
  });

  it('desactivado entre validar y confirmar → genérico', async () => {
    const { service, prisma, cupones } = armar({ cupones: [cupon()] });
    cupones[0].activo = false;
    expect(await service.reservarUso(prisma, EMPRESA, { cuponId: 1, limites }, {})).toBe('Cupón no válido');
  });

  it('por cliente dentro de la transacción', async () => {
    const { service, prisma } = armar({
      cupones: [cupon({ usosPorCliente: 1 })],
      pedidos: [pedido({ cuponId: 1 })],
    });
    expect(
      await service.reservarUso(prisma, EMPRESA, { cuponId: 1, limites: { ...limites, usosMaximos: null, usosPorCliente: 1 } }, { celular: '999 888 777' }),
    ).toBe('Ya usaste este cupón');
  });
});

describe('Reactivar un pedido cancelado con cupón', () => {
  it('si el cupón ya se agotó con otro pedido, no se reactiva', async () => {
    const { service, prisma, bloqueos } = armar({
      cupones: [cupon({ usosMaximos: 1 })],
      pedidos: [pedido({ cuponId: 1, estado: 'CANCELADO' }), pedido({ cuponId: 1, clienteTelefono: '911' })],
    });
    expect(await service.motivoParaReactivar(prisma, EMPRESA, { cuponId: 1, celular: '999888777' })).toBe('Este cupón ya se agotó');
    expect(bloqueos).toEqual([1]);
  });

  it('con usos libres se reactiva aunque el cupón esté apagado', async () => {
    const { service, prisma } = armar({
      cupones: [cupon({ usosMaximos: 1, activo: false })],
      pedidos: [pedido({ cuponId: 1, estado: 'CANCELADO' })],
    });
    expect(await service.motivoParaReactivar(prisma, EMPRESA, { cuponId: 1, celular: '999888777' })).toBeNull();
  });

  it('por cliente: el mismo celular ya lo volvió a usar', async () => {
    const { service, prisma } = armar({
      cupones: [cupon({ usosPorCliente: 1 })],
      pedidos: [pedido({ cuponId: 1, estado: 'CANCELADO' }), pedido({ cuponId: 1, clienteTelefono: '+51 999 888 777' })],
    });
    expect(await service.motivoParaReactivar(prisma, EMPRESA, { cuponId: 1, celular: '999888777' })).toBe('Ya usaste este cupón');
  });
});
