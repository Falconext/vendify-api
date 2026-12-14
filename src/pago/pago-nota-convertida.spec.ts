import { BadRequestException } from '@nestjs/common';
import { PagoService } from './pago.service';

// Una nota convertida se cobra en su boleta/factura, no a mano en la nota.
describe('asegurarNoConvertida', () => {
  const servicio = (directo: any, extra: any = null) =>
    Object.assign(Object.create(PagoService.prototype), {
      prisma: {
        comprobante: { findFirst: jest.fn().mockResolvedValue(directo) },
        comprobanteOrigenExtra: { findUnique: jest.fn().mockResolvedValue(extra) },
      },
    }) as PagoService;

  it('rechaza el cobro de una nota convertida y nombra el formal', async () => {
    await expect(servicio({ serie: 'F0A1', correlativo: 3 }).asegurarNoConvertida(28812))
      .rejects.toThrow(new BadRequestException('Esta nota ya se convirtió a F0A1-00000003. Registra el pago en ese comprobante.'));
  });

  it('rechaza la nota facturada junto con otras', async () => {
    await expect(servicio(null, { formal: { serie: 'F001', correlativo: 9, estadoEnvioSunat: 'ACEPTADO' } }).asegurarNoConvertida(1))
      .rejects.toThrow(/F001-00000009/);
  });

  it('deja cobrar si no hay formal o si el formal está anulado', async () => {
    await expect(servicio(null).asegurarNoConvertida(1)).resolves.toBeUndefined();
    await expect(servicio(null, { formal: { serie: 'F001', correlativo: 9, estadoEnvioSunat: 'ANULADO' } }).asegurarNoConvertida(1)).resolves.toBeUndefined();
  });
});
