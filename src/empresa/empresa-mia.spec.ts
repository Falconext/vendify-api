import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  camposDeMiEmpresa,
  empresaSinSecretos,
  validarComprobanteDefault,
} from './empresa-mia';
import { MARCADOR_SECRETO } from '../common/security/secretos-empresa';

describe('PUT /empresa/mia: qué puede cambiar cada rol', () => {
  it.each([
    'planId',
    'fechaExpiracion',
    'fechaActivacion',
    'brand',
    'producto',
    'ruc',
    'razonSocial',
    'tipoEmpresa',
    'rubroId',
    'usaDemo',
    'billingProvider',
    'billingApiToken',
    'providerToken',
    'usuario',
    'id',
  ])('el administrador no puede cambiar %s', (campo) => {
    expect(
      camposDeMiEmpresa({ [campo]: 1, nombreComercial: 'X' }, 'ADMIN_EMPRESA'),
    ).toEqual({ nombreComercial: 'X' });
  });

  // "Mis precios son sin IGV" cambia lo que paga el cliente: solo el administrador.
  it('preciosSinIgv lo guarda el administrador y no un empleado', () => {
    expect(camposDeMiEmpresa({ preciosSinIgv: true }, 'ADMIN_EMPRESA')).toEqual({
      preciosSinIgv: true,
    });
    expect(() =>
      camposDeMiEmpresa({ preciosSinIgv: true }, 'USUARIO_EMPRESA'),
    ).toThrow(ForbiddenException);
  });

  // "Peso y medidas en los envíos": lo enciende o apaga solo el administrador.
  it('envioPesoMedidas lo guarda el administrador y no un empleado', () => {
    expect(camposDeMiEmpresa({ envioPesoMedidas: true }, 'ADMIN_EMPRESA')).toEqual({
      envioPesoMedidas: true,
    });
    expect(camposDeMiEmpresa({ envioPesoMedidas: false }, 'ADMIN_EMPRESA')).toEqual({
      envioPesoMedidas: false,
    });
    expect(() =>
      camposDeMiEmpresa({ envioPesoMedidas: true }, 'USUARIO_EMPRESA'),
    ).toThrow(ForbiddenException);
  });

  it('un empleado sigue guardando las preferencias del POS', () => {
    const cuerpo = {
      cotizTerminosDefault: 'T',
      usarPrecioLoteFefo: true,
      facturaFormatoConfig: { a: 1 },
    };
    expect(camposDeMiEmpresa(cuerpo, 'USUARIO_EMPRESA')).toEqual(cuerpo);
  });

  it.each(['yapeNumero', 'shalomPassword', 'whatsappPhoneNumberId', 'logo'])(
    'un empleado no puede cambiar %s',
    (campo) => {
      expect(() =>
        camposDeMiEmpresa({ [campo]: 'x' }, 'USUARIO_EMPRESA'),
      ).toThrow(ForbiddenException);
    },
  );

  it('un empleado que manda un campo de sistema no cambia nada', () => {
    expect(camposDeMiEmpresa({ planId: 9 }, 'USUARIO_EMPRESA')).toEqual({});
  });

  it('respeta false, cero, vacío y null para poder apagar o borrar', () => {
    const cuerpo = {
      culqiActivo: false,
      yapeNumero: '',
      whatsappPhoneNumberId: null,
    };
    expect(camposDeMiEmpresa(cuerpo, 'ADMIN_EMPRESA')).toEqual(cuerpo);
  });

  it('un cuerpo vacío no rompe', () => {
    expect(camposDeMiEmpresa(undefined, 'ADMIN_EMPRESA')).toEqual({});
  });

  it.each([
    'sunatClientSecret',
    'sireClientSecret',
    'sireClaveSol',
    'contrasenaPse',
    'culqiSecretKey',
    'niubizPassword',
    'whatsappApiToken',
    'shalomPassword',
  ])('%s en blanco o con el marcador conserva el guardado', (campo) => {
    for (const valor of ['', '   ', MARCADOR_SECRETO]) {
      expect(
        camposDeMiEmpresa(
          { [campo]: valor, sireClientId: 'ID' },
          'ADMIN_EMPRESA',
        ),
      ).toEqual({ sireClientId: 'ID' });
    }
  });

  it('guardar el SIRE sin reescribir el secret no lo borra', () => {
    // Lo que manda el web al guardar solo el client id y el usuario SOL.
    expect(
      camposDeMiEmpresa(
        { sireClientId: 'ID', sireClientSecret: '', sireUsuarioSol: 'USR01' },
        'ADMIN_EMPRESA',
      ),
    ).toEqual({ sireClientId: 'ID', sireUsuarioSol: 'USR01' });
  });

  it('un secreto nuevo sí pasa, y null lo borra a propósito', () => {
    expect(
      camposDeMiEmpresa(
        { sireClientSecret: 'nuevo', sireClaveSol: null },
        'ADMIN_EMPRESA',
      ),
    ).toEqual({ sireClientSecret: 'nuevo', sireClaveSol: null });
  });

  it('un empleado sigue sin poder tocar secretos, aunque vengan vacíos', () => {
    expect(() =>
      camposDeMiEmpresa({ sireClientSecret: '' }, 'USUARIO_EMPRESA'),
    ).toThrow(ForbiddenException);
  });
});

describe('comprobante con el que arranca el POS', () => {
  it('una empresa RUS no puede quedar en Siempre Factura', () => {
    expect(() =>
      validarComprobanteDefault({ posComprobanteDefault: 'FACTURA' }, 'RUS'),
    ).toThrow(BadRequestException);
  });

  it.each([
    [{ posComprobanteDefault: 'BOLETA' }, 'RUS'],
    [{ posComprobanteDefault: 'NOTA_DE_VENTA' }, 'RUS'],
    [{ posComprobanteDefault: 'FACTURA' }, 'GENERAL'],
    [{ posComprobanteDefault: 'FACTURA' }, null],
    [{}, 'RUS'],
  ])('%p con régimen %p se acepta', (datos, regimen) => {
    expect(() => validarComprobanteDefault(datos, regimen)).not.toThrow();
  });
});

describe('empresaSinSecretos', () => {
  const empresa = {
    id: 1,
    usuarioPse: 'visible',
    culqiPublicKey: 'pk',
    contrasenaPse: 's',
    mpAccessToken: 's',
    mpRefreshToken: 's',
    whatsappApiToken: 's',
    instagramToken: 's',
    tiktokToken: 's',
    tiktokRefreshToken: 's',
    facebookPageToken: 's',
    billingApiToken: 's',
    billingApiPassword: 's',
    providerToken: 's',
    takiyAppKey: 's',
    takiyAuthKey: 's',
    culqiSecretKey: 's',
    niubizPassword: 's',
    sunatClientSecret: 's',
    sireClientSecret: 's',
    sireClaveSol: 's',
    shalomPassword: 's',
  };

  it('no deja salir ningún secreto y conserva lo demás', () => {
    const limpia = empresaSinSecretos(empresa);
    expect(JSON.stringify(limpia)).not.toContain('"s"');
    expect(limpia).toMatchObject({
      tieneSunatClientSecret: true,
      tieneSireClientSecret: true,
      tieneSireClaveSol: true,
      tieneContrasenaPse: true,
      tieneMpAccessToken: true,
    });
    expect(limpia).toMatchObject({
      id: 1,
      usuarioPse: 'visible',
      culqiPublicKey: 'pk',
    });
  });

  it('avisa si hay credenciales sin mostrarlas', () => {
    expect(empresaSinSecretos(empresa)).toMatchObject({
      whatsappApiTokenConfigured: true,
      shalomConfigured: true,
    });
    expect(empresaSinSecretos({ id: 1 })).toMatchObject({
      whatsappApiTokenConfigured: false,
      shalomConfigured: false,
    });
  });

  it('un número conectado por Embedded Signup cuenta como configurado', () => {
    expect(
      empresaSinSecretos({
        whatsappProvider: 'EMPRESA',
        whatsappPhoneNumberId: '123',
      }).whatsappApiTokenConfigured,
    ).toBe(true);
  });
});

describe('Notas al crédito sin fecha de vencimiento (PF 10-12)', () => {
  it('el administrador la prende', () => {
    expect(camposDeMiEmpresa({ creditoNotasSinVencimiento: true }, 'ADMIN_EMPRESA')).toEqual({ creditoNotasSinVencimiento: true });
  });
  it('el asesor no la cambia', () => {
    expect(() => camposDeMiEmpresa({ creditoNotasSinVencimiento: true }, 'USUARIO_EMPRESA')).toThrow(ForbiddenException);
  });
});

describe('PF fase 5: opciones por empresa', () => {
  const campos = {
    notaCobranzaDetalle: true,
    adelantoConVoucher: true,
    agenciasPropiasActivo: true,
    productoDatosLogisticosPos: true,
    whatsappBotonesNota: true,
    filtrosFechaRapidos: true,
    urlResenaNegocio: 'https://g.page/r/x/review',
    mensajeResena: 'Hola {cliente}',
    mensajePedidoRecibido: 'Recibimos {documento}',
    mensajePedidoEnviado: 'Enviamos {documento}',
  };
  it('el administrador las guarda', () => {
    expect(camposDeMiEmpresa(campos, 'ADMIN_EMPRESA')).toEqual(campos);
  });
  it('el asesor no las cambia', () => {
    expect(() => camposDeMiEmpresa({ whatsappBotonesNota: true }, 'USUARIO_EMPRESA')).toThrow(ForbiddenException);
  });
});
