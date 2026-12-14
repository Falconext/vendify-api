import { HttpException } from '@nestjs/common';
import { CuentaClienteService } from './cuenta-cliente.service';
import { envioFalso, prismaRetencion } from './retencion.mock';
import { emitirSesion } from './retencion.util';

const AHORA = new Date('2026-11-20T15:00:00Z');
const min = (m: number) => new Date(AHORA.getTime() + m * 60_000);
const IP = '200.1.2.3';

function montar(opts: Parameters<typeof prismaRetencion>[0] = {}, canales = { whatsapp: true, email: true }) {
  const prisma = prismaRetencion({
    empresas: [
      { id: 1, slugTienda: 'mi-tienda', nombreComercial: 'Mi Tienda' },
      { id: 2, slugTienda: 'otra', nombreComercial: 'Otra' },
      { id: 3, slugTienda: 'sin-plan', nombreComercial: 'Sin plan', tieneTienda: false },
    ],
    ...opts,
  });
  const envio = envioFalso(canales);
  const svc = new CuentaClienteService(prisma, envio as never);
  return { prisma, envio, svc };
}

const codigoEnviado = (envio: ReturnType<typeof envioFalso>) => envio.enviados.at(-1)!.texto.slice(0, 6);
const estado = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof HttpException ? `${e.getStatus()}:${(e as Error).name}` : String(e);
  }
};

describe('CuentaClienteService · pedir código', () => {
  it('manda 6 dígitos por WhatsApp al celular y guarda solo el hash', async () => {
    const { svc, prisma, envio } = montar();
    const r = await svc.solicitarCodigo('mi-tienda', '+51 987 654 321', IP, AHORA);
    expect(r).toMatchObject({ enviado: true, canal: 'WHATSAPP', destino: '*** *** 321', venceEnSeg: 600 });
    expect(envio.enviados[0]).toMatchObject({ empresaId: 1, canal: 'WHATSAPP', destino: '987654321' });
    const codigo = codigoEnviado(envio);
    expect(codigo).toMatch(/^\d{6}$/);
    const fila = prisma.codigoAccesoTienda.filas[0];
    expect(fila.codigoHash).not.toContain(codigo);
    expect(fila.ipHash).not.toContain('200.1');
    expect(fila.expiraEn).toEqual(min(10));
  });

  it('por correo cuando escribe un correo', async () => {
    const { svc, envio } = montar();
    await svc.solicitarCodigo('mi-tienda', 'Ana@Mail.com', IP, AHORA);
    expect(envio.enviados[0]).toMatchObject({ canal: 'EMAIL', destino: 'ana@mail.com' });
    expect(envio.enviados[0].asunto).toMatch(/^\d{6} es tu código de Mi Tienda$/);
  });

  it('rechaza destinos inválidos y canales que la tienda no tiene', async () => {
    const { svc } = montar({}, { whatsapp: false, email: true });
    expect(await estado(svc.solicitarCodigo('mi-tienda', 'hola', IP, AHORA))).toBe('400:BadRequestException');
    await expect(svc.solicitarCodigo('mi-tienda', '987654321', IP, AHORA)).rejects.toThrow('por correo');
  });

  it('tienda sin plan de tienda: 404', async () => {
    const { svc } = montar();
    expect(await estado(svc.solicitarCodigo('sin-plan', '987654321', IP, AHORA))).toBe('404:NotFoundException');
  });

  it('máximo 3 códigos por destino cada 15 min (aunque cambie de IP)', async () => {
    const { svc } = montar();
    for (let i = 0; i < 3; i++) await svc.solicitarCodigo('mi-tienda', '987654321', `10.0.0.${i}`, min(i));
    expect(await estado(svc.solicitarCodigo('mi-tienda', '987654321', '10.0.0.9', min(4)))).toBe('429:HttpException');
    // A los 15 min vuelve a poder.
    await expect(svc.solicitarCodigo('mi-tienda', '987654321', '10.0.0.9', min(16))).resolves.toMatchObject({ enviado: true });
  });

  it('máximo 8 por día por destino', async () => {
    const { svc } = montar();
    for (let i = 0; i < 8; i++) await svc.solicitarCodigo('mi-tienda', '987654321', `10.0.1.${i}`, min(i * 20));
    await expect(svc.solicitarCodigo('mi-tienda', '987654321', '10.0.1.99', min(8 * 20))).rejects.toThrow('máximo de códigos por hoy');
  });

  it('máximo 10 por IP cada 15 min (destinos distintos, todas las tiendas)', async () => {
    const { svc } = montar();
    for (let i = 0; i < 10; i++) await svc.solicitarCodigo(i % 2 ? 'otra' : 'mi-tienda', `98765430${i}`, IP, AHORA);
    expect(await estado(svc.solicitarCodigo('mi-tienda', '987654399', IP, AHORA))).toBe('429:HttpException');
    await expect(svc.solicitarCodigo('mi-tienda', '987654399', '200.9.9.9', AHORA)).resolves.toBeTruthy();
  });

  it('si el proveedor falla: 503 y el código no queda usable ni cuenta para el límite', async () => {
    const { svc, prisma, envio } = montar();
    envio.falla = true;
    expect(await estado(svc.solicitarCodigo('mi-tienda', '987654321', IP, AHORA))).toBe('503:ServiceUnavailableException');
    expect(prisma.codigoAccesoTienda.filas).toHaveLength(0);
  });
});

describe('CuentaClienteService · verificar código', () => {
  async function conCodigo(destino = '987654321') {
    const m = montar();
    await m.svc.solicitarCodigo('mi-tienda', destino, IP, AHORA);
    return { ...m, codigo: codigoEnviado(m.envio) };
  }

  it('correcto: crea la cuenta, marca el celular verificado y abre sesión de ESA tienda', async () => {
    const { svc, prisma, codigo } = await conCodigo();
    const r = await svc.verificarCodigo('mi-tienda', '987654321', codigo, IP, min(1));
    expect(r.cliente).toMatchObject({ celular: '987654321', celularVerificado: true, emailVerificado: false });
    expect(prisma.clienteTienda.filas[0].celularVerificadoEn).toEqual(min(1));
    expect(await svc.autenticar(1, r.token, min(2))).toEqual({ id: r.cliente.id, empresaId: 1 });
    // El mismo token en otra tienda no sirve.
    expect(await svc.autenticar(2, r.token, min(2))).toBeNull();
  });

  it('un solo uso: el segundo intento con el mismo código falla', async () => {
    const { svc, codigo } = await conCodigo();
    await svc.verificarCodigo('mi-tienda', '987654321', codigo, IP, min(1));
    expect(await estado(svc.verificarCodigo('mi-tienda', '987654321', codigo, IP, min(1)))).toBe('400:CodigoSinCodigo');
  });

  it('incorrecto descuenta intentos y al quinto se agota (aunque luego mande el correcto)', async () => {
    const { svc, codigo } = await conCodigo();
    const malo = codigo === '000000' ? '111111' : '000000';
    for (let i = 4; i >= 1; i--) {
      await expect(svc.verificarCodigo('mi-tienda', '987654321', malo, IP, min(1))).rejects.toThrow(
        `Te quedan ${i} ${i === 1 ? 'intento' : 'intentos'}`,
      );
    }
    expect(await estado(svc.verificarCodigo('mi-tienda', '987654321', malo, IP, min(1)))).toBe('400:CodigoAgotado');
    expect(await estado(svc.verificarCodigo('mi-tienda', '987654321', codigo, IP, min(1)))).toBe('400:CodigoAgotado');
  });

  it('vencido a los 10 minutos', async () => {
    const { svc, codigo } = await conCodigo();
    expect(await estado(svc.verificarCodigo('mi-tienda', '987654321', codigo, IP, min(10)))).toBe('400:CodigoVencido');
  });

  it('pedir otro código invalida el anterior', async () => {
    const { svc, envio } = await conCodigo();
    const primero = codigoEnviado(envio);
    await svc.solicitarCodigo('mi-tienda', '987654321', IP, min(1));
    const segundo = codigoEnviado(envio);
    if (primero !== segundo) {
      expect(await estado(svc.verificarCodigo('mi-tienda', '987654321', primero, IP, min(2)))).not.toBe('ok');
    }
    await expect(svc.verificarCodigo('mi-tienda', '987654321', segundo, IP, min(2))).resolves.toHaveProperty('token');
  });

  it('20 fallos desde una IP la frenan (aunque rote destinos)', async () => {
    const { svc } = montar();
    for (let i = 0; i < 20; i++) await estado(svc.verificarCodigo('mi-tienda', `9876543${String(i).padStart(2, '0')}`, '000000', IP, AHORA));
    expect(await estado(svc.verificarCodigo('mi-tienda', '987654321', '000000', IP, AHORA))).toBe('429:HttpException');
  });

  it('entrar por correo con una cuenta que ya tenía ese correo la reutiliza', async () => {
    const { svc, prisma, envio } = montar();
    await svc.solicitarCodigo('mi-tienda', 'ana@mail.com', IP, AHORA);
    const a = await svc.verificarCodigo('mi-tienda', 'ana@mail.com', codigoEnviado(envio), IP, min(1));
    await svc.solicitarCodigo('mi-tienda', 'ana@mail.com', IP, min(20));
    const b = await svc.verificarCodigo('mi-tienda', 'ana@mail.com', codigoEnviado(envio), IP, min(21));
    expect(a.cliente.id).toBe(b.cliente.id);
    expect(prisma.clienteTienda.filas).toHaveLength(1);
  });
});

describe('CuentaClienteService · sesión y mi cuenta', () => {
  async function conCuenta(pedidos: Parameters<typeof prismaRetencion>[0]['pedidos'] = []) {
    const m = montar({ pedidos });
    await m.svc.solicitarCodigo('mi-tienda', '987654321', IP, AHORA);
    const { token, cliente } = await m.svc.verificarCodigo('mi-tienda', '987654321', codigoEnviado(m.envio), IP, min(1));
    return { ...m, token, clienteId: cliente.id };
  }

  it('sin sesión o con token de otra tienda: 401', async () => {
    const { svc } = montar();
    expect(await estado(svc.perfil('mi-tienda', undefined))).toBe('401:UnauthorizedException');
    expect(await estado(svc.perfil('mi-tienda', emitirSesion(2, 1, 0)))).toBe('401:UnauthorizedException');
  });

  it('cerrar sesión en todos invalida los tokens emitidos', async () => {
    const { svc, token } = await conCuenta();
    await svc.cerrarSesiones('mi-tienda', token);
    expect(await estado(svc.perfil('mi-tienda', token))).toBe('401:UnauthorizedException');
  });

  it('mis pedidos: los de la cuenta y los de su celular VERIFICADO (escrito de cualquier forma), nunca los de otra tienda', async () => {
    const { svc, token, clienteId } = await conCuenta([
      { id: 1, empresaId: 1, clienteTelefono: '+51 987-654-321', codigoSeguimiento: 'PT-A', total: 50, creadoEn: min(-100), items: [] },
      { id: 2, empresaId: 1, clienteTelefono: '999888777', codigoSeguimiento: 'PT-B', total: 10, creadoEn: min(-50), items: [] },
      { id: 3, empresaId: 2, clienteTelefono: '987654321', codigoSeguimiento: 'PT-C', total: 10, creadoEn: min(-40), items: [] },
      { id: 4, empresaId: 1, clienteTelefono: '911111111', codigoSeguimiento: 'PT-D', total: 20, creadoEn: min(-10), items: [] },
    ]);
    const { prisma } = (svc as unknown as { prisma: ReturnType<typeof prismaRetencion> });
    prisma.pedidoTienda.filas.find((p: { id: number }) => p.id === 4).clienteTiendaId = clienteId;
    prisma.pedidoTienda.findMany.mockImplementation(async (a: { where: { id: { in: number[] } } }) =>
      prisma.pedidoTienda.filas
        .filter((p: { id: number }) => a.where.id.in.includes(p.id))
        .map((p: Record<string, unknown>) => ({ ...p, _count: { items: 0 } })),
    );
    const pedidos = await svc.misPedidos('mi-tienda', token);
    expect(pedidos.map((p) => p.codigoSeguimiento).sort()).toEqual(['PT-A', 'PT-D']);
    expect(pedidos[0].seguimientoUrl).toContain('/tienda/mi-tienda/seguimiento?codigo=');
  });

  it('un celular escrito en el perfil sin verificar no abre los pedidos de ese número', async () => {
    const m = montar({ pedidos: [{ id: 1, empresaId: 1, clienteTelefono: '955555555', clienteEmail: null, codigoSeguimiento: 'X', creadoEn: AHORA }] });
    await m.svc.solicitarCodigo('mi-tienda', 'ana@mail.com', IP, AHORA);
    const { token } = await m.svc.verificarCodigo('mi-tienda', 'ana@mail.com', codigoEnviado(m.envio), IP, min(1));
    const perfil = await m.svc.actualizarPerfil('mi-tienda', token, { celular: '955 555 555', documento: '12345678' });
    expect(perfil).toMatchObject({ celular: '955555555', celularVerificado: false, documento: '12345678' });
    const c = m.prisma.clienteTienda.filas[0];
    expect(await m.svc.idsPedidosDeCliente(1, c)).toEqual([]);
  });

  it('no deja quitar a la vez el celular y el correo con que entra', async () => {
    const { svc, token } = await conCuenta();
    await expect(svc.actualizarPerfil('mi-tienda', token, { celular: '' })).rejects.toThrow('No puedes cambiar a la vez');
  });

  it('direcciones: la primera queda predeterminada, otra puede pasar a serlo y no se toca la de otro', async () => {
    const { svc, token, prisma } = await conCuenta();
    await svc.guardarDireccion('mi-tienda', token, { direccion: 'Av. Arequipa 123, Lima' });
    const p = await svc.guardarDireccion('mi-tienda', token, { direccion: 'Jr. Cusco 456', etiqueta: 'Trabajo', predeterminada: true });
    expect(p.direcciones.map((d) => [d.direccion, d.predeterminada])).toEqual([
      ['Jr. Cusco 456', true],
      ['Av. Arequipa 123, Lima', false],
    ]);
    prisma.direccionClienteTienda.filas.push({ id: 999, clienteTiendaId: 12345, direccion: 'ajena', predeterminada: true });
    expect(await estado(svc.guardarDireccion('mi-tienda', token, { direccion: 'Hackeada 1' }, 999))).toBe('404:NotFoundException');
    expect(await estado(svc.borrarDireccion('mi-tienda', token, 999))).toBe('404:NotFoundException');
  });

  it('desactivar los avisos de carrito borra sus carritos guardados', async () => {
    const { svc, token, prisma, clienteId } = await conCuenta();
    await svc.actualizarPerfil('mi-tienda', token, { avisosCarrito: true });
    prisma.carritoAbandonadoTienda.filas.push({ id: 1, empresaId: 1, clienteTiendaId: clienteId, estado: 'PENDIENTE' });
    await svc.actualizarPerfil('mi-tienda', token, { avisosCarrito: false });
    expect(prisma.carritoAbandonadoTienda.filas).toHaveLength(0);
  });

  it('eliminar cuenta: borra cuenta, direcciones, carritos y suscripción; los pedidos quedan; el token deja de servir', async () => {
    const { svc, token, prisma } = await conCuenta([{ id: 1, empresaId: 1, clienteTelefono: '987654321', creadoEn: AHORA }]);
    await svc.guardarDireccion('mi-tienda', token, { direccion: 'Av. Arequipa 123' });
    prisma.carritoAbandonadoTienda.filas.push({ id: 1, empresaId: 1, celular: '987654321', estado: 'PENDIENTE' });
    prisma.suscriptorTienda.filas.push({ id: 1, empresaId: 1, celular: '987654321' });
    await svc.eliminarCuenta('mi-tienda', token);
    expect(prisma.clienteTienda.filas).toHaveLength(0);
    expect(prisma.carritoAbandonadoTienda.filas).toHaveLength(0);
    expect(prisma.suscriptorTienda.filas).toHaveLength(0);
    expect(prisma.pedidoTienda.filas).toHaveLength(1);
    expect(await estado(svc.perfil('mi-tienda', token))).toBe('401:UnauthorizedException');
  });
});
