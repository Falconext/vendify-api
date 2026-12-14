import { HttpException } from '@nestjs/common';
import { EnviarSunatService, SunatPayloadException } from './enviar-sunat.service';
import { esRechazo0154 } from './rechazo-0154';

const rechazo0154 = () =>
  new HttpException(
    'QPSE rechazó el documento: 0154 - El RUC del archivo no corresponde al RUC del usuario',
    502,
  );

describe('rechazo 0154 pasajero de QPSE', () => {
  it('reconoce el 0154 y nada más', () => {
    expect(esRechazo0154(rechazo0154())).toBe(true);
    expect(esRechazo0154(new HttpException('QPSE rechazó el documento: 2800 - dato', 502))).toBe(false);
    expect(esRechazo0154(new SunatPayloadException('Código SUNAT 0154'))).toBe(false);
    expect(esRechazo0154(null)).toBe(false);
  });

  describe('execute', () => {
    jest.useFakeTimers();
    const armar = (yaEmitio: boolean) => {
      const prisma = {
        comprobante: {
          findUnique: jest.fn().mockResolvedValue({ empresaId: 78 }),
          findFirst: jest.fn().mockResolvedValue(yaEmitio ? { id: 1 } : null),
        },
      };
      const service = Object.create(EnviarSunatService.prototype) as any;
      service.prisma = prisma;
      const enviar = jest.spyOn(service, 'enviarUnaVez');
      return { service, enviar, prisma };
    };
    const correr = async (p: Promise<unknown>) => {
      const r = p.then((v) => ({ ok: v }), (e) => ({ err: e }));
      await jest.runAllTimersAsync();
      return r;
    };

    it('un negocio que ya emite reintenta una vez y sale aceptado', async () => {
      const { service, enviar } = armar(true);
      enviar.mockRejectedValueOnce(rechazo0154()).mockResolvedValueOnce({ status: 'ACEPTADO' });
      expect(await correr(service.execute(10))).toEqual({ ok: { status: 'ACEPTADO' } });
      expect(enviar).toHaveBeenCalledTimes(2);
    });

    it('si el reintento también falla, el error llega al usuario (sin bucle)', async () => {
      const { service, enviar } = armar(true);
      enviar.mockRejectedValue(rechazo0154());
      const r: any = await correr(service.execute(10));
      expect(r.err.message).toMatch(/0154/);
      expect(enviar).toHaveBeenCalledTimes(2);
    });

    it('un negocio que nunca emitió no reintenta (proveedor no autorizado de verdad)', async () => {
      const { service, enviar } = armar(false);
      enviar.mockRejectedValue(rechazo0154());
      const r: any = await correr(service.execute(10));
      expect(r.err.message).toMatch(/0154/);
      expect(enviar).toHaveBeenCalledTimes(1);
    });

    it('otros errores no se reintentan', async () => {
      const { service, enviar, prisma } = armar(true);
      enviar.mockRejectedValue(new HttpException('QPSE rechazó el documento: 2800 - dato', 502));
      await correr(service.execute(10));
      expect(enviar).toHaveBeenCalledTimes(1);
      expect(prisma.comprobante.findFirst).not.toHaveBeenCalled();
    });
  });
});
