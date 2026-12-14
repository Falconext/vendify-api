import { CuponesTiendaService } from '../cupones/cupones-tienda.service';
import { leerPopup } from './popup-bienvenida';
import { prismaRetencion } from './retencion.mock';
import { SuscripcionService, TEXTO_CONSENTIMIENTO_POPUP } from './suscripcion.service';

const AHORA = new Date('2026-11-20T15:00:00Z');

function montar(popup: Record<string, unknown> | null, ip = '200.1.1.1') {
  const prisma = prismaRetencion({
    empresas: [{ id: 1, slugTienda: 'mi-tienda', nombreComercial: 'Mi Tienda', disenoOverride: popup ? JSON.stringify({ popupBienvenida: popup }) : null }],
    cupones: [
      {
        id: 5, empresaId: 1, codigo: 'BIENVENIDA10', tipo: 'PORCENTAJE', valor: 10, montoMinimo: 50, descuentoMaximo: 30,
        activo: true, fechaInicio: null, fechaFin: null, alcance: 'TODO', categoriaIds: [], productoIds: [],
      },
      { id: 6, empresaId: 1, codigo: 'APAGADO', tipo: 'MONTO_FIJO', valor: 5, activo: false, fechaInicio: null, fechaFin: null, alcance: 'TODO', categoriaIds: [], productoIds: [] },
    ],
  });
  const cupones = new CuponesTiendaService(prisma);
  const svc = new SuscripcionService(prisma, cupones);
  const suscribir = (dto: Record<string, unknown>, desde = ip) => svc.suscribir('mi-tienda', { consentimiento: true, ...dto } as never, desde, AHORA);
  return { prisma, svc, cupones, suscribir };
}

describe('popup de bienvenida · configuración', () => {
  it('valores raros se sanean; sin cupón elegido no hay regalo', () => {
    const p = leerPopup({ popupBienvenida: { activo: true, retrasoSeg: 9999, frecuenciaDias: -3, paginas: ['inicio', 'checkout', 'x'], imagenUrl: 'javascript:1', cuponModo: 'UNICO' } });
    expect(p).toMatchObject({ activo: true, retrasoSeg: 120, frecuenciaDias: 1, paginas: ['inicio'], imagenUrl: null, cuponModo: 'NINGUNO', cuponId: null });
    expect(leerPopup(null).activo).toBe(false);
    expect(leerPopup({ popupBienvenida: 'x' }).activo).toBe(false);
  });
});

describe('SuscripcionService', () => {
  it('popup apagado: no suscribe', async () => {
    const { suscribir } = montar({ activo: false });
    await expect(suscribir({ email: 'a@b.com' })).rejects.toThrow('no está disponible');
  });

  it('sin consentimiento no se guarda', async () => {
    const { svc, prisma } = montar({ activo: true });
    await expect(svc.suscribir('mi-tienda', { email: 'a@b.com', consentimiento: false } as never, '1.1.1.1', AHORA)).rejects.toThrow('aceptar');
    expect(prisma.suscriptorTienda.filas).toHaveLength(0);
  });

  it('sin cupón configurado: solo suscribe (no inventa descuentos) y guarda la prueba del consentimiento', async () => {
    const { suscribir, prisma } = montar({ activo: true, pedir: 'EMAIL' });
    await expect(suscribir({ email: ' Ana@Mail.com ' })).resolves.toEqual({ suscrito: true, cupon: null });
    expect(prisma.suscriptorTienda.filas[0]).toMatchObject({
      empresaId: 1, email: 'ana@mail.com', consentimientoEn: AHORA, consentimientoTexto: TEXTO_CONSENTIMIENTO_POPUP,
    });
    expect(prisma.cuponTienda.filas).toHaveLength(2);
  });

  it('pide el campo que se configuró', async () => {
    const { suscribir } = montar({ activo: true, pedir: 'CELULAR' });
    await expect(suscribir({ email: 'a@b.com' })).rejects.toThrow('celular');
    await expect(suscribir({ celular: '12345' })).rejects.toThrow('9 dígitos');
  });

  it('cupón EXISTENTE: entrega su código tal cual', async () => {
    const { suscribir } = montar({ activo: true, cuponModo: 'EXISTENTE', cuponId: 5 });
    await expect(suscribir({ email: 'a@b.com' })).resolves.toEqual({
      suscrito: true,
      cupon: { codigo: 'BIENVENIDA10', texto: '10% de descuento en compras desde S/ 50' },
    });
  });

  it('cupón inactivo o de otra tienda: solo suscribe', async () => {
    const { suscribir } = montar({ activo: true, cuponModo: 'EXISTENTE', cuponId: 6 });
    await expect(suscribir({ email: 'a@b.com' })).resolves.toEqual({ suscrito: true, cupon: null });
    const m = montar({ activo: true, cuponModo: 'EXISTENTE', cuponId: 999 });
    await expect(m.suscribir({ email: 'a@b.com' })).resolves.toEqual({ suscrito: true, cupon: null });
  });

  it('cupón UNICO: crea un código de 1 uso, solo primera compra, con el descuento del base; el mismo contacto recibe el mismo', async () => {
    const { suscribir, prisma, cupones } = montar({ activo: true, cuponModo: 'UNICO', cuponId: 5 });
    const crear = jest.spyOn(cupones, 'crear');
    const r = await suscribir({ email: 'a@b.com' });
    expect(r.cupon?.codigo).toMatch(/^BIENV[A-Z2-9]{6}$/);
    expect(crear).toHaveBeenCalledTimes(1);
    const nuevo = prisma.cuponTienda.filas.find((c: { codigo: string }) => c.codigo === r.cupon!.codigo);
    expect(nuevo).toMatchObject({
      tipo: 'PORCENTAJE', valor: 10, montoMinimo: 50, descuentoMaximo: 30, usosMaximos: 1, usosPorCliente: 1, soloPrimeraCompra: true, activo: true,
    });
    // Vence en 30 días como máximo (23:59 de Lima del 20-12).
    expect(nuevo.fechaFin.toISOString()).toBe('2026-12-21T04:59:59.999Z');
    const otra = await suscribir({ email: 'A@B.com' }, '200.2.2.2');
    expect(otra.cupon?.codigo).toBe(r.cupon?.codigo);
    expect(crear).toHaveBeenCalledTimes(1);
    expect(prisma.suscriptorTienda.filas).toHaveLength(1);
  });

  it('5 suscripciones por IP cada 15 min (no se fabrican cupones sin fin)', async () => {
    const { suscribir } = montar({ activo: true, cuponModo: 'UNICO', cuponId: 5 });
    for (let i = 0; i < 5; i++) await suscribir({ email: `p${i}@b.com` });
    await expect(suscribir({ email: 'p9@b.com' })).rejects.toThrow('Demasiados intentos');
  });
});
