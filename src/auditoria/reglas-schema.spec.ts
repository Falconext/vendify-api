import { AUD } from './reglas';
import { AuditoriaInterceptor, camposDe } from './auditoria.interceptor';

/**
 * Las reglas se comparten con un schema más grande: aquí no existen todos los
 * campos que nombran. La lectura del antes/después no puede romperse por eso.
 */
describe('reglas de auditoría contra el schema', () => {
  it('toda entidad auditada es un modelo y tiene al menos un campo que existe', () => {
    for (const [nombre, regla] of Object.entries(AUD)) {
      if (!regla.entidad) continue;
      const campos = camposDe(regla.entidad);
      expect([nombre, campos !== null]).toEqual([nombre, true]);
      if (regla.campos?.length) {
        const existen = regla.campos.filter((c) => campos!.has(c));
        expect([nombre, existen.length > 0]).toEqual([nombre, true]);
      }
    }
  });

  it('al modelo solo se le piden los campos que tiene', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 5 });
    const interceptor: any = new AuditoriaInterceptor(
      { get: jest.fn() } as any,
      { usuario: { findUnique } } as any,
      {} as any,
    );
    await interceptor.leerRegistro(
      { entidad: 'usuario', campos: ['nombre', 'campoQueNoExiste'] },
      5,
    );
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 5 },
      select: { nombre: true, empresaId: true },
    });
  });
});
