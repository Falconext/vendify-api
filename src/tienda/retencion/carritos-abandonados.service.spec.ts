import { CarritosAbandonadosService, TEXTO_CONSENTIMIENTO } from './carritos-abandonados.service';
import { CuentaClienteService } from './cuenta-cliente.service';
import { envioFalso, prismaRetencion } from './retencion.mock';
import { emitirSesion, firmarEnlace, hashSha256 } from './retencion.util';

/** 10:00 de Lima. */
const DIA = new Date('2026-11-20T15:00:00Z');
const h = (horas: number, desde = DIA) => new Date(desde.getTime() + horas * 3600_000);
const IP = '200.1.2.3';
const ITEMS = [
  { id: 10, productoId: 10, cantidad: 2, descripcion: 'Polo negro', precioUnitario: 1, imagenUrl: 'https://cdn/x.jpg' },
  { productoId: 11, cantidad: 1, descripcion: 'Short', precioUnitario: 1 },
];

function montar(opts: { activo?: boolean; segundo?: boolean; cuponId?: number | null; canales?: { whatsapp: boolean; email: boolean } } = {}) {
  const prisma = prismaRetencion({
    empresas: [
      { id: 1, slugTienda: 'mi-tienda', nombreComercial: 'Mi Tienda' },
      { id: 2, slugTienda: 'otra', nombreComercial: 'Otra' },
    ],
    productos: [
      { id: 10, empresaId: 1, precioUnitario: 50, precioOferta: 40, estado: 'ACTIVO', publicarEnTienda: true },
      { id: 11, empresaId: 1, precioUnitario: 30, precioOferta: null, estado: 'ACTIVO', publicarEnTienda: true },
      { id: 12, empresaId: 1, precioUnitario: 99, estado: 'INACTIVO', publicarEnTienda: true },
    ],
    cupones: [
      { id: 5, empresaId: 1, codigo: 'VUELVE10', tipo: 'PORCENTAJE', valor: 10, activo: true, fechaInicio: null, fechaFin: null },
      { id: 6, empresaId: 1, codigo: 'VENCIDO', tipo: 'MONTO_FIJO', valor: 5, activo: true, fechaInicio: null, fechaFin: new Date('2020-01-01') },
    ],
    config:
      opts.activo === false
        ? []
        : [{ id: 1, empresaId: 1, carritoActivo: true, carritoHoras: 2, carritoSegundo: !!opts.segundo, carritoCuponId: opts.cuponId ?? null }],
  });
  const envio = envioFalso(opts.canales ?? { whatsapp: true, email: true });
  const cuentas = new CuentaClienteService(prisma, envio as never);
  const svc = new CarritosAbandonadosService(prisma, envio as never, cuentas);
  return { prisma, envio, cuentas, svc };
}

const conConsentimiento = { consentimiento: true, canal: 'WHATSAPP' as const, celular: '987 654 321', nombre: 'Ana Pérez', items: ITEMS };

describe('Carritos abandonados · guardar con consentimiento', () => {
  it('sin la casilla marcada no se guarda nada', async () => {
    const { svc, prisma } = montar();
    await expect(svc.guardar('mi-tienda', { celular: '987654321', items: ITEMS }, IP, undefined, DIA)).resolves.toEqual({
      guardado: false,
      motivo: 'SIN_CONSENTIMIENTO',
    });
    expect(prisma.carritoAbandonadoTienda.filas).toHaveLength(0);
  });

  it('con la casilla: guarda contacto, prueba del consentimiento y el valor con precios del servidor', async () => {
    const { svc, prisma } = montar();
    const r = await svc.guardar('mi-tienda', conConsentimiento, IP, undefined, DIA);
    expect(r).toMatchObject({ guardado: true });
    const fila = prisma.carritoAbandonadoTienda.filas[0];
    expect(fila).toMatchObject({
      empresaId: 1,
      canal: 'WHATSAPP',
      celular: '987654321',
      email: null,
      nombre: 'Ana Pérez',
      consentimientoTexto: TEXTO_CONSENTIMIENTO.WHATSAPP,
      consentimientoEn: DIA,
      unidades: 3,
      // 2 × 40 (oferta) + 1 × 30 — no los S/ 1 que mandó el navegador.
      subtotal: 110,
    });
    // En la base va el hash del token, nunca el token.
    expect(fila.tokenHash).toBe(hashSha256((r as { token: string }).token));
  });

  it('tienda con la función apagada: no guarda', async () => {
    const { svc } = montar({ activo: false });
    await expect(svc.guardar('mi-tienda', conConsentimiento, IP, undefined, DIA)).resolves.toEqual({ guardado: false, motivo: 'INACTIVO' });
  });

  it('canal sin configurar o contacto inválido: 400', async () => {
    const { svc } = montar({ canales: { whatsapp: false, email: true } });
    await expect(svc.guardar('mi-tienda', conConsentimiento, IP, undefined, DIA)).rejects.toThrow('no puede avisarte por WhatsApp');
    await expect(svc.guardar('mi-tienda', { ...conConsentimiento, canal: 'EMAIL', email: 'malo' }, IP, undefined, DIA)).rejects.toThrow('correo válido');
  });

  it('con el token se actualiza el mismo carrito (y su actividad); vacío lo borra', async () => {
    const { svc, prisma } = montar();
    const r = (await svc.guardar('mi-tienda', conConsentimiento, IP, undefined, DIA)) as { token: string };
    const r2 = (await svc.guardar('mi-tienda', { token: r.token, items: [ITEMS[1]] }, IP, undefined, h(1))) as { token: string };
    expect(prisma.carritoAbandonadoTienda.filas).toHaveLength(1);
    expect(prisma.carritoAbandonadoTienda.filas[0]).toMatchObject({ unidades: 1, actividadEn: h(1), celular: '987654321' });
    await svc.guardar('mi-tienda', { token: r2.token, items: [] }, IP, undefined, h(2));
    expect(prisma.carritoAbandonadoTienda.filas).toHaveLength(0);
  });

  it('un token ajeno (o de otra tienda) no toca nada', async () => {
    const { svc } = montar();
    const r = (await svc.guardar('mi-tienda', conConsentimiento, IP, undefined, DIA)) as { token: string };
    await expect(svc.guardar('otra', { token: r.token, items: ITEMS }, IP, undefined, DIA)).resolves.toEqual({ guardado: false, motivo: 'INACTIVO' });
    await expect(svc.guardar('mi-tienda', { token: 'inventado', items: ITEMS }, IP, undefined, DIA)).resolves.toEqual({
      guardado: false,
      motivo: 'NO_ENCONTRADO',
    });
  });

  it('desmarcar la casilla borra el carrito guardado', async () => {
    const { svc, prisma } = montar();
    const r = (await svc.guardar('mi-tienda', conConsentimiento, IP, undefined, DIA)) as { token: string };
    await expect(svc.quitar('mi-tienda', r.token)).resolves.toEqual({ quitado: true });
    expect(prisma.carritoAbandonadoTienda.filas).toHaveLength(0);
  });

  it('un contacto dado de baja no se guarda', async () => {
    const { svc, prisma } = montar();
    prisma.bajaMensajesTienda.filas.push({ id: 1, empresaId: 1, destino: '51987654321' });
    await expect(svc.guardar('mi-tienda', conConsentimiento, IP, undefined, DIA)).resolves.toEqual({ guardado: false, motivo: 'BAJA' });
  });

  it('cuenta con avisos activados: guarda con su celular verificado sin la casilla', async () => {
    const { svc, prisma } = montar();
    prisma.clienteTienda.filas.push({
      id: 7, empresaId: 1, celular: '987654321', celularVerificadoEn: DIA, email: null, emailVerificadoEn: null,
      avisosCarrito: true, avisosCarritoEn: h(-24), sesionVersion: 0, nombre: 'Ana',
    });
    const sesion = emitirSesion(1, 7, 0, DIA);
    await expect(svc.guardar('mi-tienda', { items: ITEMS }, IP, sesion, DIA)).resolves.toMatchObject({ guardado: true });
    expect(prisma.carritoAbandonadoTienda.filas[0]).toMatchObject({ clienteTiendaId: 7, celular: '987654321', consentimientoEn: h(-24) });
  });

  it('cuenta SIN avisos activados y sin casilla: no guarda', async () => {
    const { svc, prisma } = montar();
    prisma.clienteTienda.filas.push({ id: 7, empresaId: 1, celular: '987654321', celularVerificadoEn: DIA, avisosCarrito: false, sesionVersion: 0 });
    await expect(svc.guardar('mi-tienda', { items: ITEMS }, IP, emitirSesion(1, 7, 0, DIA), DIA)).resolves.toMatchObject({ guardado: false });
  });

  it('un carrito activo por contacto: otro dispositivo reemplaza al anterior', async () => {
    const { svc, prisma } = montar();
    await svc.guardar('mi-tienda', conConsentimiento, IP, undefined, DIA);
    await svc.guardar('mi-tienda', { ...conConsentimiento, items: [ITEMS[1]] }, '10.0.0.1', undefined, h(1));
    expect(prisma.carritoAbandonadoTienda.filas).toHaveLength(1);
    expect(prisma.carritoAbandonadoTienda.filas[0].unidades).toBe(1);
  });
});

describe('Carritos abandonados · job', () => {
  async function guardado(m: ReturnType<typeof montar>, cuando = DIA, datos = conConsentimiento) {
    await m.svc.guardar('mi-tienda', datos, IP, undefined, cuando);
    return m.prisma.carritoAbandonadoTienda.filas.at(-1);
  }

  it('a las 2 h y de día manda 1 recordatorio con enlace firmado, baja y nada más', async () => {
    const m = montar();
    await guardado(m);
    expect((await m.svc.ejecutar(h(1.9))).enviados).toBe(0);
    const r = await m.svc.ejecutar(h(2));
    expect(r.enviados).toBe(1);
    const { texto, destino, canal } = m.envio.enviados[0];
    expect({ destino, canal }).toEqual({ destino: '987654321', canal: 'WHATSAPP' });
    expect(texto).toContain('Hola Ana, dejaste productos en tu carrito de Mi Tienda: Polo negro x2, Short.');
    expect(texto).toMatch(/\/tienda\/mi-tienda\/carrito\/recuperar\?c=[0-9a-z]+-[0-9a-z]+\.[A-Za-z0-9_-]{27}/);
    expect(texto).toMatch(/\/tienda\/mi-tienda\/baja\?c=/);
    expect(m.prisma.carritoAbandonadoTienda.filas[0]).toMatchObject({ estado: 'RECORDADO', recordatorios: 1, ultimoRecordatorioEn: h(2) });
    // Correr otra vez no repite.
    expect((await m.svc.ejecutar(h(3))).enviados).toBe(0);
    expect((await m.svc.ejecutar(h(30))).enviados).toBe(0);
  });

  it('de noche no manda: sale a las 9:00 de Lima', async () => {
    const m = montar();
    const noche = new Date('2026-11-21T02:30:00Z'); // 21:30 Lima
    await guardado(m, noche);
    expect((await m.svc.ejecutar(h(3, noche))).enviados).toBe(0); // 00:30
    expect((await m.svc.ejecutar(new Date('2026-11-21T13:50:00Z'))).enviados).toBe(0); // 08:50
    expect((await m.svc.ejecutar(new Date('2026-11-21T14:00:00Z'))).enviados).toBe(1); // 09:00
  });

  it('segundo recordatorio opcional a las 24 h; nunca un tercero', async () => {
    const m = montar({ segundo: true });
    await guardado(m);
    await m.svc.ejecutar(h(2));
    expect((await m.svc.ejecutar(h(20))).enviados).toBe(0);
    expect((await m.svc.ejecutar(h(24))).enviados).toBe(1);
    expect(m.envio.enviados[1].texto).toContain('sigue guardado');
    expect((await m.svc.ejecutar(h(48))).enviados).toBe(0);
    expect(m.prisma.carritoAbandonadoTienda.filas[0].recordatorios).toBe(2);
  });

  it('con cupón vigente lo incluye; uno vencido no', async () => {
    const m = montar({ cuponId: 5 });
    await guardado(m);
    await m.svc.ejecutar(h(2));
    expect(m.envio.enviados[0].texto).toContain('Usa el código VUELVE10 (10% de descuento).');
    const m2 = montar({ cuponId: 6 });
    await guardado(m2);
    await m2.svc.ejecutar(h(2));
    expect(m2.envio.enviados[0].texto).not.toContain('VENCIDO');
  });

  it('si pidió la baja no se envía y queda en BAJA', async () => {
    const m = montar();
    await guardado(m);
    m.prisma.bajaMensajesTienda.filas.push({ id: 1, empresaId: 1, destino: '51987654321' });
    const r = await m.svc.ejecutar(h(2));
    expect(r).toMatchObject({ enviados: 0, bajas: 1 });
    expect(m.prisma.carritoAbandonadoTienda.filas[0].estado).toBe('BAJA');
  });

  it('si ya compró (otro dispositivo) no se envía: COMPRADO', async () => {
    const m = montar();
    await guardado(m);
    m.prisma.pedidoTienda.filas.push({ id: 77, empresaId: 1, clienteTelefono: '+51987654321', estado: 'PENDIENTE', creadoEn: h(1) });
    const r = await m.svc.ejecutar(h(2));
    expect(r).toMatchObject({ enviados: 0, comprados: 1 });
    expect(m.prisma.carritoAbandonadoTienda.filas[0]).toMatchObject({ estado: 'COMPRADO', pedidoId: 77 });
  });

  it('un pedido cancelado o de antes del carrito no cuenta como compra', async () => {
    const m = montar();
    await guardado(m);
    m.prisma.pedidoTienda.filas.push(
      { id: 1, empresaId: 1, clienteTelefono: '987654321', estado: 'CANCELADO', creadoEn: h(1) },
      { id: 2, empresaId: 1, clienteTelefono: '987654321', estado: 'ENTREGADO', creadoEn: h(-5) },
    );
    expect((await m.svc.ejecutar(h(2))).enviados).toBe(1);
  });

  it('proveedor caído: no se reintenta en bucle y queda el motivo', async () => {
    const m = montar();
    await guardado(m);
    m.envio.falla = true;
    const r = await m.svc.ejecutar(h(2));
    expect(r).toMatchObject({ enviados: 0, fallidos: 1 });
    expect(m.prisma.carritoAbandonadoTienda.filas[0]).toMatchObject({ recordatorios: 1, ultimoError: 'proveedor caído' });
    m.envio.falla = false;
    expect((await m.svc.ejecutar(h(3))).enviados).toBe(0);
  });

  it('dos réplicas a la vez: solo una envía (reserva atómica)', async () => {
    const m = montar();
    await guardado(m);
    const otra = new CarritosAbandonadosService(m.prisma, m.envio as never, m.cuentas);
    const [a, b] = await Promise.all([m.svc.ejecutar(h(2)), otra.ejecutar(h(2))]);
    expect(a.enviados + b.enviados).toBe(1);
    expect(m.envio.enviados).toHaveLength(1);
  });

  it('a los 7 días sin compra vence', async () => {
    const m = montar();
    await guardado(m);
    const r = await m.svc.ejecutar(h(24 * 7 + 1));
    expect(r.vencidos).toBe(1);
    expect(m.prisma.carritoAbandonadoTienda.filas[0].estado).toBe('VENCIDO');
  });

  it('CARRITOS_ABANDONADOS_JOBS_ENABLED=false apaga el cron', async () => {
    const m = montar();
    const espia = jest.spyOn(m.svc, 'ejecutar');
    process.env.CARRITOS_ABANDONADOS_JOBS_ENABLED = 'false';
    await m.svc.ejecutarProgramado();
    delete process.env.CARRITOS_ABANDONADOS_JOBS_ENABLED;
    expect(espia).not.toHaveBeenCalled();
  });
});

describe('Carritos abandonados · comprar, recuperar y baja', () => {
  it('comprar después del recordatorio = RECUPERADO; antes = COMPRADO', async () => {
    const m = montar();
    const r = (await m.svc.guardar('mi-tienda', conConsentimiento, IP, undefined, DIA)) as { token: string };
    await m.svc.ejecutar(h(2));
    await m.svc.alCrearPedido(1, { id: 9, clienteTelefono: '999000111' }, r.token, h(3));
    expect(m.prisma.carritoAbandonadoTienda.filas[0]).toMatchObject({ estado: 'RECUPERADO', pedidoId: 9 });

    const m2 = montar();
    await m2.svc.guardar('mi-tienda', conConsentimiento, IP, undefined, DIA);
    await m2.svc.alCrearPedido(1, { id: 10, clienteTelefono: '+51 987 654 321' }, null, h(1));
    expect(m2.prisma.carritoAbandonadoTienda.filas[0]).toMatchObject({ estado: 'COMPRADO', pedidoId: 10 });
    expect((await m2.svc.ejecutar(h(5))).enviados).toBe(0);
  });

  it('el pedido de otra tienda no toca este carrito', async () => {
    const m = montar();
    await m.svc.guardar('mi-tienda', conConsentimiento, IP, undefined, DIA);
    await m.svc.alCrearPedido(2, { id: 10, clienteTelefono: '987654321' }, null, h(1));
    expect(m.prisma.carritoAbandonadoTienda.filas[0].estado).toBe('PENDIENTE');
  });

  it('el enlace restaura solo lo que sigue a la venta y rota el token', async () => {
    const m = montar();
    await m.svc.guardar('mi-tienda', { ...conConsentimiento, items: [...ITEMS, { productoId: 12, cantidad: 1, descripcion: 'Retirado' }] }, IP, undefined, DIA);
    const fila = m.prisma.carritoAbandonadoTienda.filas[0];
    const tokenViejo = fila.tokenHash;
    const r = await m.svc.recuperar('mi-tienda', firmarEnlace('recuperar', fila.id, 1, fila.creadoEn), h(3));
    expect(r.items.map((i) => i.productoId)).toEqual([10, 11]);
    expect(r).toMatchObject({ quitados: 1, nombre: 'Ana Pérez', yaComprado: false });
    // Precio de hoy (oferta 40), no el S/ 1 que mandó el navegador al guardar.
    expect(r.items[0]).toMatchObject({ id: 10, cantidad: 2, precioUnitario: 40 });
    expect(r.items[1]).toMatchObject({ id: 11, precioUnitario: 30 });
    expect(fila.tokenHash).not.toBe(tokenViejo);
    expect(fila.tokenHash).toBe(hashSha256(r.token!));
    expect(fila.abiertoEn).toEqual(h(3));
  });

  it('enlace manipulado, de otra tienda o de baja: 404', async () => {
    const m = montar();
    await m.svc.guardar('mi-tienda', conConsentimiento, IP, undefined, DIA);
    const fila = m.prisma.carritoAbandonadoTienda.filas[0];
    await expect(m.svc.recuperar('mi-tienda', 'x-y.zzzzzzzzzzzzzzzzzzzzzzzzzzz', DIA)).rejects.toThrow('ya no está disponible');
    await expect(m.svc.recuperar('otra', firmarEnlace('recuperar', fila.id, 1, fila.creadoEn), DIA)).rejects.toThrow();
    await expect(m.svc.recuperar('mi-tienda', firmarEnlace('baja', fila.id, 1, fila.creadoEn), DIA)).rejects.toThrow();
  });

  it('baja por enlace: registra la baja del celular, corta sus carritos y su cuenta', async () => {
    const m = montar();
    await m.svc.guardar('mi-tienda', conConsentimiento, IP, undefined, DIA);
    m.prisma.clienteTienda.filas.push({ id: 3, empresaId: 1, celular: '987654321', avisosCarrito: true });
    m.prisma.suscriptorTienda.filas.push({ id: 4, empresaId: 1, celular: '987654321', bajaEn: null });
    const fila = m.prisma.carritoAbandonadoTienda.filas[0];
    const c = firmarEnlace('baja', fila.id, 1, fila.creadoEn);
    await expect(m.svc.infoBaja('mi-tienda', c, DIA)).resolves.toEqual({ tienda: 'Mi Tienda', canal: 'WHATSAPP', yaDeBaja: false });
    await m.svc.darseDeBaja('mi-tienda', c, DIA);
    expect(m.prisma.bajaMensajesTienda.filas).toEqual([expect.objectContaining({ empresaId: 1, destino: '51987654321' })]);
    expect(fila.estado).toBe('BAJA');
    expect(m.prisma.clienteTienda.filas[0].avisosCarrito).toBe(false);
    expect(m.prisma.suscriptorTienda.filas[0].bajaEn).toEqual(DIA);
    // Dos veces no duplica.
    await m.svc.darseDeBaja('mi-tienda', c, DIA);
    expect(m.prisma.bajaMensajesTienda.filas).toHaveLength(1);
    expect((await m.svc.ejecutar(h(5))).enviados).toBe(0);
  });

  it('baja por correo va a su propia lista', async () => {
    const m = montar();
    await m.svc.guardar('mi-tienda', { consentimiento: true, canal: 'EMAIL', email: 'Ana@Mail.com', items: ITEMS }, IP, undefined, DIA);
    const fila = m.prisma.carritoAbandonadoTienda.filas[0];
    await m.svc.darseDeBaja('mi-tienda', firmarEnlace('baja', fila.id, 1, fila.creadoEn), DIA);
    expect(m.prisma.bajaMensajesTienda.filas).toEqual([expect.objectContaining({ empresaId: 1, destino: 'ana@mail.com' })]);
    await expect(m.svc.guardar('mi-tienda', { consentimiento: true, canal: 'EMAIL', email: 'ana@mail.com', items: ITEMS }, IP, undefined, h(1))).resolves.toEqual({
      guardado: false,
      motivo: 'BAJA',
    });
  });
});

describe('Carritos abandonados · panel', () => {
  it('config: valida que el cupón sea de la tienda y que haya canal', async () => {
    const m = montar({ activo: false });
    await expect(m.svc.guardarConfig(1, { carritoActivo: true, carritoHoras: 3, carritoSegundo: true, carritoCuponId: 999 })).rejects.toThrow('no es de tu tienda');
    const sinCanal = montar({ activo: false, canales: { whatsapp: false, email: false } });
    await expect(sinCanal.svc.guardarConfig(1, { carritoActivo: true, carritoHoras: 2, carritoSegundo: false })).rejects.toThrow('Conecta tu WhatsApp');
    const c = await m.svc.guardarConfig(1, { carritoActivo: true, carritoHoras: 3, carritoSegundo: true, carritoCuponId: 5 });
    expect(c).toMatchObject({ carritoActivo: true, carritoHoras: 3, carritoSegundo: true, carritoCuponId: 5 });
    // Solo cupones vigentes para elegir.
    expect(c.cupones.map((x) => x.codigo)).toEqual(['VUELVE10']);
  });

  it('resumen: valor recuperable y tasa de recuperación', async () => {
    const m = montar();
    const base = { empresaId: 1, actividadEn: new Date(), canal: 'WHATSAPP' };
    m.prisma.carritoAbandonadoTienda.filas.push(
      { ...base, id: 1, estado: 'PENDIENTE', subtotal: 100, recordatorios: 0 },
      { ...base, id: 2, estado: 'RECORDADO', subtotal: 50, recordatorios: 1 },
      { ...base, id: 3, estado: 'RECUPERADO', subtotal: 80, recordatorios: 1 },
      { ...base, id: 4, estado: 'VENCIDO', subtotal: 20, recordatorios: 2 },
      { ...base, id: 5, empresaId: 2, estado: 'PENDIENTE', subtotal: 999, recordatorios: 0 },
    );
    const r = await m.svc.resumen(1);
    expect(r).toMatchObject({ valorRecuperable: 150, recordados: 3, recuperados: 1, tasaRecuperacion: 33.3 });
  });
});
