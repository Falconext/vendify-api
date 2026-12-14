import { GuiaRemisionService } from './guia-remision.service';

// La guía no guarda el celular del destinatario: sale del cliente vinculado o
// del cliente de la empresa con el mismo documento.
describe('celularDestinatario', () => {
  const llamar = (guia: any, encontrado: any = null) => {
    const findFirst = jest.fn().mockResolvedValue(encontrado);
    const fake = { prisma: { cliente: { findFirst } } };
    const r = (GuiaRemisionService.prototype as any).celularDestinatario.call(fake, guia);
    return { r, findFirst };
  };

  it('usa el celular del cliente vinculado sin consultar', async () => {
    const { r, findFirst } = llamar({ empresaId: 36, destinatarioNumDoc: '20607846147', cliente: { telefono: ' 987654321 ' } });
    await expect(r).resolves.toBe('987654321');
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('busca por documento dentro de la misma empresa si no hay cliente vinculado', async () => {
    const { r, findFirst } = llamar({ empresaId: 36, destinatarioNumDoc: '20100070970', cliente: null }, { telefono: '912345678' });
    await expect(r).resolves.toBe('912345678');
    expect(findFirst.mock.calls[0][0].where).toEqual({ empresaId: 36, nroDoc: '20100070970', telefono: { gt: '' } });
  });

  it('devuelve vacío si no hay documento ni cliente con celular', async () => {
    await expect(llamar({ empresaId: 36, destinatarioNumDoc: '', cliente: { telefono: '' } }).r).resolves.toBe('');
    await expect(llamar({ empresaId: 36, destinatarioNumDoc: '10456', cliente: null }, null).r).resolves.toBe('');
  });
});
