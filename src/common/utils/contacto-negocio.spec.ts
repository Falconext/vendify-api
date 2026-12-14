import { contactoNegocio } from './contacto-negocio';

describe('contactoNegocio', () => {
  const admin = { celular: '902848858', email: 'gonbaquim@gmail.com' };

  it('celular: WhatsApp de la tienda antes que el del administrador', () => {
    expect(contactoNegocio({ whatsappTienda: '902647001', usuarios: [admin] })).toEqual({
      celular: '902647001',
      email: 'gonbaquim@gmail.com',
    });
  });

  it('sin WhatsApp de tienda: el contacto del administrador', () => {
    expect(contactoNegocio({ whatsappTienda: '  ', usuarios: [admin] })).toEqual({
      celular: '902848858',
      email: 'gonbaquim@gmail.com',
    });
  });

  it('sin datos: vacío, nunca undefined', () => {
    expect(contactoNegocio(undefined)).toEqual({ celular: '', email: '' });
    expect(contactoNegocio({ usuarios: [] })).toEqual({ celular: '', email: '' });
  });
});
