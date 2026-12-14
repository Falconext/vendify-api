import { ForbiddenException } from '@nestjs/common';
import {
  exigirPuedeCambiarGuia,
  protegerCamposCourier,
  sinClaveRetiro,
  sinClaveRetiroPara,
  tieneDatosCourierProtegidos,
} from './datos-courier-protegidos';

const asesor = { rol: 'USUARIO_EMPRESA', datosCourierProtegidos: true };
const asesorLibre = { rol: 'USUARIO_EMPRESA', datosCourierProtegidos: false };
const admin = { rol: 'ADMIN_EMPRESA', datosCourierProtegidos: true };

describe('datos de Shalom protegidos (PUNTO FERRETERO 27-11)', () => {
  it('solo aplica al usuario de empresa con la marca', () => {
    expect(tieneDatosCourierProtegidos(asesor)).toBe(true);
    expect(tieneDatosCourierProtegidos(asesorLibre)).toBe(false);
    expect(tieneDatosCourierProtegidos(admin)).toBe(false);
    expect(tieneDatosCourierProtegidos({ rol: 'ADMIN_SISTEMA', datosCourierProtegidos: true })).toBe(false);
    expect(tieneDatosCourierProtegidos(null)).toBe(false);
  });

  describe('lectura: la clave de retiro no viaja', () => {
    it('la quita del despacho, anidado y en listas, sin tocar lo demás', () => {
      const fecha = new Date('2026-11-27T15:00:00Z');
      const original = {
        ventas: [
          { id: 1, claveEnvio: '4821', nroOrden: '71234567', envioDespacho: { claveEnvio: '4821', claveOrden: 'AB12', fechaEstimada: fecha } },
          { id: 2, envioDespacho: null, despachoAgrupado: { despacho: { claveEnvio: '9001', agenciaDestino: 'TACNA' } } },
        ],
      };
      const limpio = sinClaveRetiro(original);
      expect(limpio.ventas[0].claveEnvio).toBeNull();
      expect(limpio.ventas[0].nroOrden).toBe('71234567');
      expect(limpio.ventas[0].envioDespacho).toEqual({ claveEnvio: null, claveOrden: 'AB12', fechaEstimada: fecha });
      expect(limpio.ventas[0].envioDespacho!.fechaEstimada).toBe(fecha);
      expect(limpio.ventas[1].despachoAgrupado!.despacho).toEqual({ claveEnvio: null, agenciaDestino: 'TACNA' });
      // No cambia lo que recibió: la misma respuesta puede ir a un administrador.
      expect(original.ventas[0].envioDespacho!.claveEnvio).toBe('4821');
    });

    it('también la que devuelve el courier al crear la guía y la de la guía pendiente', () => {
      const limpio = sinClaveRetiro({
        nroOrden: '71234567',
        claveEnvio: '4821',
        claveReemplazada: { solicitada: '1111', usada: '4821', motivo: '' },
        respuesta: { orderNumber: '71234567', securityCode: '4821', data: { securityPin: '4821', pin: '4821' } },
        guiaPendienteDatos: { clave: '4821', tipoProducto: 2 },
      });
      expect(limpio.claveReemplazada).toBeNull();
      expect(limpio.respuesta).toEqual({ orderNumber: '71234567', securityCode: null, data: { securityPin: null, pin: null } });
      expect(limpio.guiaPendienteDatos.clave).toBeUndefined();
      expect(limpio.guiaPendienteDatos.tipoProducto).toBe(2);
      expect(JSON.stringify(limpio)).not.toContain('4821');
    });

    it('el administrador y el asesor sin la marca la siguen viendo', () => {
      const envio = { claveEnvio: '4821' };
      expect(sinClaveRetiroPara(admin, envio)).toBe(envio);
      expect(sinClaveRetiroPara(asesorLibre, envio)).toBe(envio);
      expect(sinClaveRetiroPara(asesor, envio)).toEqual({ claveEnvio: null });
    });

    it('deja pasar null, textos y números', () => {
      expect(sinClaveRetiro(null)).toBeNull();
      expect(sinClaveRetiro('4821')).toBe('4821');
      expect(sinClaveRetiro(7)).toBe(7);
    });
  });

  describe('escritura: qué puede guardar', () => {
    const pedido = () => ({
      celularDest: '987654321',
      claveEnvio: '1234',
      nroOrden: '79999999',
      claveOrden: 'ZZ99',
      codigoGuia: 'G-1',
      shalomTipoProducto: 3,
      tipoMercaderia: 'PAQUETERIA',
    });

    it('nunca escribe la clave, el N° de orden ni los códigos', () => {
      const dto = protegerCamposCourier(asesor, pedido(), null);
      expect(dto).toEqual({ celularDest: '987654321', shalomTipoProducto: 3, tipoMercaderia: 'PAQUETERIA' });
    });

    it('se quitan del pedido, no se mandan en null: lo guardado no se borra', () => {
      const dto = protegerCamposCourier(asesor, { claveEnvio: null, nroOrden: '', claveOrden: null, codigoGuia: null } as any, {});
      expect(Object.keys(dto)).toEqual([]);
    });

    it('el tipo de paquete se fija la primera vez', () => {
      const dto = protegerCamposCourier(asesor, pedido(), { shalomTipoProducto: null, shalomTamano: null, tipoMercaderia: '' });
      expect(dto.shalomTipoProducto).toBe(3);
      expect(dto.tipoMercaderia).toBe('PAQUETERIA');
    });

    it('pero uno ya guardado no se cambia', () => {
      const dto = protegerCamposCourier(asesor, pedido(), { shalomTipoProducto: 1, shalomTamano: 'XS', tipoMercaderia: null });
      expect('shalomTipoProducto' in dto).toBe(false);
      // Cada campo por separado: el que seguía vacío sí se puede llenar.
      expect(dto.tipoMercaderia).toBe('PAQUETERIA');
    });

    it('al administrador y al asesor sin la marca no les quita nada', () => {
      expect(protegerCamposCourier(admin, pedido(), { shalomTipoProducto: 1 })).toEqual(pedido());
      expect(protegerCamposCourier(asesorLibre, pedido(), { shalomTipoProducto: 1 })).toEqual(pedido());
    });
  });

  describe('guía ya generada', () => {
    it('con la marca no se regenera ni se anula', () => {
      expect(() => exigirPuedeCambiarGuia(asesor, { nroOrden: '71234567' })).toThrow(ForbiddenException);
      expect(() => exigirPuedeCambiarGuia(asesor, { nroOrden: null, codigoGuia: 'G-1' })).toThrow(
        'Tu usuario no puede cambiar los datos de Shalom de este envío. Pídeselo al administrador.',
      );
    });

    it('la primera guía sí la puede generar', () => {
      expect(() => exigirPuedeCambiarGuia(asesor, { nroOrden: null, claveOrden: '', codigoGuia: null })).not.toThrow();
      expect(() => exigirPuedeCambiarGuia(asesor, null)).not.toThrow();
    });

    it('el administrador sí', () => {
      expect(() => exigirPuedeCambiarGuia(admin, { nroOrden: '71234567' })).not.toThrow();
    });
  });
});
