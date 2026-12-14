import { ShalomService } from './shalom.service';

describe('ShalomService.estadoServicio (aviso del despacho)', () => {
  const crear = (lat: any) => new (ShalomService as any)({}, lat);
  it('.lat caído pero Mathyu responde: no se avisa (MARELL 21-11)', async () => {
    const s = crear({ estadoServicio: () => ({ caido: true, desde: new Date() }), mathyuCliente: { activo: true }, revisarDisponibilidad: async () => ({ caido: false, desde: null }) });
    expect(await s.estadoServicio()).toEqual({ caido: false, desde: null });
  });
  it('los dos caídos: se avisa', async () => {
    const desde = new Date('2026-11-21T19:16:00Z');
    const s = crear({ estadoServicio: () => ({ caido: true, desde }), mathyuCliente: { activo: true }, revisarDisponibilidad: async () => ({ caido: true, desde }) });
    expect(await s.estadoServicio()).toEqual({ caido: true, desde });
  });
  it('sin Mathyu: lo que diga .lat', async () => {
    const desde = new Date();
    const s = crear({ estadoServicio: () => ({ caido: true, desde }), mathyuCliente: { activo: false }, revisarDisponibilidad: jest.fn() });
    expect(await s.estadoServicio()).toEqual({ caido: true, desde });
  });
});
