import { ForbiddenException } from '@nestjs/common';
import { ComprobantePropioGuard } from './comprobante-propio.guard';

describe('ComprobantePropioGuard', () => {
  const asesora = { id: 5, rol: 'USUARIO_EMPRESA', empresaId: 1, soloNotasPedido: true };
  const ctx = (user: any, params: any) =>
    ({ switchToHttp: () => ({ getRequest: () => ({ user, params }) }) }) as any;
  const prismaCon = (comprobante: any, pago: any = null) => ({
    comprobante: { findFirst: jest.fn(async () => comprobante) },
    pago: { findFirst: jest.fn(async () => pago) },
  });

  it('no consulta nada para quien no está limitado', async () => {
    for (const user of [
      { id: 1, rol: 'ADMIN_EMPRESA', empresaId: 1 },
      { id: 2, rol: 'USUARIO_EMPRESA', empresaId: 1 },
    ]) {
      const prisma = prismaCon({ tipoDoc: 'NP', usuarioId: 99 });
      await expect(new ComprobantePropioGuard(prisma as any).canActivate(ctx(user, { comprobanteId: '8' }))).resolves.toBe(true);
      expect(prisma.comprobante.findFirst).not.toHaveBeenCalled();
    }
  });

  it('la asesora pasa con lo suyo y con lo que salió de su pedido', async () => {
    for (const comp of [
      { tipoDoc: 'NP', usuarioId: 5 },
      { tipoDoc: 'NV', usuarioId: 1, vendedorCampoId: 5 },
      { tipoDoc: '03', usuarioId: 1, vendedorCampoId: null, comprobanteOrigen: { usuarioId: 5 } },
    ]) {
      await expect(new ComprobantePropioGuard(prismaCon(comp) as any).canActivate(ctx(asesora, { comprobanteId: '8' }))).resolves.toBe(true);
    }
  });

  it('no pasa con el comprobante de otra', async () => {
    const guard = new ComprobantePropioGuard(prismaCon({ tipoDoc: 'NP', usuarioId: 6, vendedorCampoId: null }) as any);
    await expect(guard.canActivate(ctx(asesora, { comprobanteId: '8' }))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('por :pagoId llega al comprobante del pago', async () => {
    const prisma = prismaCon({ tipoDoc: 'NP', usuarioId: 6 }, { comprobanteId: 8 });
    await expect(new ComprobantePropioGuard(prisma as any).canActivate(ctx(asesora, { pagoId: '3' }))).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.comprobante.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 8, empresaId: 1 } }));
  });

  it('sin id en la ruta o con un id que no existe, deja que responda el endpoint', async () => {
    await expect(new ComprobantePropioGuard(prismaCon(null) as any).canActivate(ctx(asesora, {}))).resolves.toBe(true);
    await expect(new ComprobantePropioGuard(prismaCon(null) as any).canActivate(ctx(asesora, { comprobanteId: '8' }))).resolves.toBe(true);
  });
});
