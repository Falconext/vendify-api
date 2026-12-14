import { GuiaRemisionService } from './guia-remision.service';

// El formulario muestra la serie con que de verdad sale la guía: la configurada
// de la empresa manda sobre la que pide el front (WAWA: T004, no T001).
describe('getSiguienteNumero', () => {
  const servicio = (configurada: any, ultima: any) =>
    Object.assign(Object.create(GuiaRemisionService.prototype), {
      prisma: {
        empresaSerie: { findFirst: jest.fn().mockResolvedValue(configurada) },
        guiaRemision: { findFirst: jest.fn().mockResolvedValue(ultima) },
      },
    }) as GuiaRemisionService;

  it('devuelve la serie configurada y el número que sigue', async () => {
    await expect(servicio({ serie: 'T004', correlativo: 1 }, { correlativo: 1 }).getSiguienteNumero('T001', 36))
      .resolves.toEqual({ serie: 'T004', correlativo: 2 });
  });

  it('respeta el correlativo inicial configurado si es mayor', async () => {
    await expect(servicio({ serie: 'T004', correlativo: 50 }, null).getSiguienteNumero('T001', 36))
      .resolves.toEqual({ serie: 'T004', correlativo: 50 });
  });

  it('sin serie configurada usa la pedida', async () => {
    await expect(servicio(null, null).getSiguienteNumero('t001', 1)).resolves.toEqual({ serie: 'T001', correlativo: 1 });
    await expect(servicio(null, { correlativo: 7 }).getNextCorrelativo('V001', 1)).resolves.toBe(8);
  });
});
