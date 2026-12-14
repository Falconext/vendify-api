/**
 * Dirección de entrega a domicilio ligada al cliente y al pedido (PUNTO
 * FERRETERO, 28-11). Las tres reglas de `direccion-domicilio.ts`.
 */
import {
  direccionDeDomicilio,
  direccionDestinoDomicilio,
  direccionParaFichaCliente,
  elegirUltimaDireccion,
  referenciaDeEnvio,
  traeDireccion,
} from './direccion-domicilio';

const ENVIO = {
  tipoEnvio: 'DOMICILIO',
  agenciaDestino: 'Jr. Los Pinos 456',
  direccionDestino: 'Jr. Los Pinos 456',
  distrito: 'Ate',
  distritoUbigeo: '150103',
  provincia: 'Lima',
  departamento: 'Lima',
  referencia: 'Frente al parque, portón verde',
};

describe('direccionDestino a domicilio', () => {
  it('copia la dirección que el formulario dejó en agenciaDestino', () => {
    expect(direccionDestinoDomicilio({ tipoEnvio: 'DOMICILIO', agenciaDestino: '  Av. Lima 123 ' })).toBe('Av. Lima 123');
  });

  it('respeta la dirección que llega explícita', () => {
    expect(
      direccionDestinoDomicilio({ tipoEnvio: 'DOMICILIO', agenciaDestino: 'Av. Lima 123 - Ate', direccionDestino: 'Av. Lima 123' }),
    ).toBeUndefined();
  });

  it('en agencia no toca nada: agenciaDestino es el nombre de la agencia', () => {
    expect(direccionDestinoDomicilio({ tipoEnvio: 'AGENCIA', agenciaDestino: 'Shalom Cusco Centro' })).toBeUndefined();
    expect(direccionDestinoDomicilio({ agenciaDestino: 'Shalom Cusco Centro' })).toBeUndefined();
  });

  it('al editar usa el tipo ya guardado si el DTO no lo trae', () => {
    expect(direccionDestinoDomicilio({ agenciaDestino: 'Av. Lima 123' }, { tipoEnvio: 'DOMICILIO' })).toBe('Av. Lima 123');
    expect(direccionDestinoDomicilio({ agenciaDestino: 'Olva Tacna' }, { tipoEnvio: 'AGENCIA' })).toBeUndefined();
    // Pasa a agencia en esta edición: manda el DTO.
    expect(direccionDestinoDomicilio({ tipoEnvio: 'AGENCIA', agenciaDestino: 'Olva Tacna' }, { tipoEnvio: 'DOMICILIO' })).toBeUndefined();
  });

  it('un cambio de estado (sin destino) no escribe dirección', () => {
    expect(direccionDestinoDomicilio({}, { tipoEnvio: 'DOMICILIO' })).toBeUndefined();
    expect(traeDireccion({ estado: 'EN_CAMINO' })).toBe(false);
    expect(traeDireccion({ referencia: '' })).toBe(true);
  });
});

describe('dirección del envío → ficha del cliente', () => {
  const SIN_DIRECCION = { nombre: 'JUAN PEREZ', nroDoc: '12345678' };

  it('completa todo en un cliente sin dirección', () => {
    expect(direccionParaFichaCliente(SIN_DIRECCION, ENVIO)).toEqual({
      direccion: 'Jr. Los Pinos 456',
      distrito: 'Ate',
      provincia: 'Lima',
      departamento: 'Lima',
      ubigeo: '150103',
      referencia: 'Frente al parque, portón verde',
    });
  });

  it('nunca pisa lo que la ficha ya tiene', () => {
    const cliente = { ...SIN_DIRECCION, direccion: 'JR. LOS PINOS 456', distrito: 'ATE VITARTE' };
    expect(direccionParaFichaCliente(cliente, ENVIO)).toEqual({
      provincia: 'Lima',
      departamento: 'Lima',
      ubigeo: '150103',
      referencia: 'Frente al parque, portón verde',
    });
  });

  it('con otra dirección en la ficha no mezcla distrito ni referencia', () => {
    const cliente = { ...SIN_DIRECCION, direccion: 'Av. Fiscal 100, Miraflores' };
    expect(direccionParaFichaCliente(cliente, ENVIO)).toEqual({});
  });

  it('un guion importado cuenta como vacío', () => {
    expect(direccionParaFichaCliente({ ...SIN_DIRECCION, direccion: '-' }, ENVIO).direccion).toBe('Jr. Los Pinos 456');
  });

  it('manda lo escrito en el formulario (agenciaDestino) sobre un direccionDestino viejo', () => {
    // Despacho anterior a la regla: direccionDestino quedó con la dirección fiscal.
    const envio = { tipoEnvio: 'DOMICILIO', agenciaDestino: 'Av. Lima 123', direccionDestino: 'Av. Fiscal 100' };
    expect(direccionParaFichaCliente(SIN_DIRECCION, envio)).toEqual({ direccion: 'Av. Lima 123' });
    expect(direccionDeDomicilio({ direccionDestino: 'Av. Lima 123' })).toBe('Av. Lima 123');
  });

  it('el enlace del cliente guarda "dirección - distrito": el distrito no se repite', () => {
    expect(
      direccionDeDomicilio({ agenciaDestino: 'Av. Sol 123 - Wanchaq', direccionDestino: 'Av. Sol 123', distrito: 'Wanchaq' }),
    ).toBe('Av. Sol 123');
  });

  it('CLIENTES VARIOS no guarda dirección, ni con "actualizar ficha"', () => {
    expect(direccionParaFichaCliente({ nombre: 'CLIENTES VARIOS' }, ENVIO)).toEqual({});
    expect(direccionParaFichaCliente({ nombre: 'clientes varios ' }, ENVIO, { sobrescribir: true })).toEqual({});
    expect(direccionParaFichaCliente(null, ENVIO)).toEqual({});
  });

  it('un recojo en agencia o un envío sin dirección no escriben nada', () => {
    expect(direccionParaFichaCliente(SIN_DIRECCION, { ...ENVIO, tipoEnvio: 'AGENCIA' })).toEqual({});
    expect(direccionParaFichaCliente(SIN_DIRECCION, { tipoEnvio: 'DOMICILIO', distrito: 'Ate' })).toEqual({});
  });

  it('un ubigeo que no es de 6 dígitos no se guarda', () => {
    expect(direccionParaFichaCliente(SIN_DIRECCION, { ...ENVIO, distritoUbigeo: '1501' }).ubigeo).toBeUndefined();
  });

  describe('con "actualizar ficha"', () => {
    it('reemplaza la dirección y limpia lo que era de la anterior', () => {
      const cliente = {
        ...SIN_DIRECCION,
        direccion: 'Av. Vieja 1',
        distrito: 'Surco',
        ubigeo: '150140',
        referencia: 'Casa azul',
      };
      const envio = { tipoEnvio: 'DOMICILIO', direccionDestino: 'Jr. Nuevo 2', distrito: 'Ate' };
      expect(direccionParaFichaCliente(cliente, envio, { sobrescribir: true })).toEqual({
        direccion: 'Jr. Nuevo 2',
        distrito: 'Ate',
        ubigeo: null,
        referencia: null,
      });
    });

    it('misma dirección: solo cambia lo que el envío trae distinto', () => {
      const cliente = { ...SIN_DIRECCION, direccion: 'Jr. Los Pinos 456', distrito: 'Ate', referencia: 'Casa azul' };
      expect(direccionParaFichaCliente(cliente, { ...ENVIO, distritoUbigeo: '', provincia: '', departamento: '' }, { sobrescribir: true })).toEqual({
        referencia: 'Frente al parque, portón verde',
      });
    });

    it('con RUC la dirección es la fiscal: solo se completa lo vacío', () => {
      const cliente = { nombre: 'FERRETERA SAC', nroDoc: '20123456789', direccion: 'Av. Fiscal 100' };
      expect(direccionParaFichaCliente(cliente, ENVIO, { sobrescribir: true })).toEqual({});
    });
  });
});

describe('última dirección del cliente', () => {
  const CLIENTE = {
    nombre: 'JUAN PEREZ',
    telefono: '987 654 321',
    direccion: 'Av. Ficha 100',
    distrito: 'Miraflores',
    provincia: 'Lima',
    departamento: 'Lima',
    ubigeo: '150122',
    referencia: 'Edificio gris',
  };

  it('prefiere el último envío a domicilio con dirección', () => {
    const r = elegirUltimaDireccion(CLIENTE, [
      { tipoEnvio: 'DOMICILIO', direccionDestino: '', agenciaDestino: '' },
      { ...ENVIO, coordenadas: '-12.05,-77.04', celularDest: '999888777', nombreDestinatario: 'Ana' },
      { tipoEnvio: 'DOMICILIO', direccionDestino: 'Más vieja 1' },
    ]);
    expect(r).toEqual({
      origen: 'ENVIO_ANTERIOR',
      direccion: 'Jr. Los Pinos 456',
      distrito: 'Ate',
      distritoUbigeo: '150103',
      provincia: 'Lima',
      departamento: 'Lima',
      referencia: 'Frente al parque, portón verde',
      coordenadas: '-12.05,-77.04',
      celularDest: '999888777',
      nombreDestinatario: 'Ana',
    });
  });

  it('las observaciones de un envío viejo no pasan como referencia', () => {
    const r = elegirUltimaDireccion(CLIENTE, [
      { tipoEnvio: 'DOMICILIO', agenciaDestino: 'Av. Lima 123', observaciones: 'Entregar después de las 2pm' },
    ]);
    expect(r.origen).toBe('ENVIO_ANTERIOR');
    expect(r.direccion).toBe('Av. Lima 123');
    expect(r.referencia).toBeNull();
  });

  it('sin envíos a domicilio, la ficha', () => {
    const r = elegirUltimaDireccion(CLIENTE, [{ tipoEnvio: 'AGENCIA', agenciaDestino: 'Shalom Cusco' }]);
    expect(r).toEqual({
      origen: 'CLIENTE',
      direccion: 'Av. Ficha 100',
      distrito: 'Miraflores',
      distritoUbigeo: '150122',
      provincia: 'Lima',
      departamento: 'Lima',
      referencia: 'Edificio gris',
      coordenadas: null,
      celularDest: '987654321',
      nombreDestinatario: 'JUAN PEREZ',
    });
  });

  it('sin envíos ni dirección en la ficha: origen null', () => {
    const r = elegirUltimaDireccion({ nombre: 'JUAN PEREZ', distrito: 'Ate' }, []);
    expect(r.origen).toBeNull();
    expect(r.direccion).toBeNull();
    expect(r.distrito).toBeNull();
  });

  it('CLIENTES VARIOS no precarga nada aunque tenga envíos', () => {
    expect(elegirUltimaDireccion({ nombre: 'CLIENTES VARIOS', direccion: 'Mostrador' }, [ENVIO]).origen).toBeNull();
  });

  it('"WSP 9…" no es nombre de destinatario', () => {
    const r = elegirUltimaDireccion({ nombre: 'WSP 987654321', direccion: 'Av. Ficha 100' }, []);
    expect(r.origen).toBe('CLIENTE');
    expect(r.nombreDestinatario).toBeNull();
  });
});

describe('referencia para el repartidor', () => {
  it('la columna nueva manda; los despachos viejos caen a observaciones', () => {
    expect(referenciaDeEnvio({ referencia: 'Portón verde', observaciones: 'otra cosa' })).toBe('Portón verde');
    expect(referenciaDeEnvio({ referencia: null, observaciones: 'Frente al grifo' })).toBe('Frente al grifo');
    expect(referenciaDeEnvio({ referencia: '', observaciones: '' })).toBeNull();
  });
});
