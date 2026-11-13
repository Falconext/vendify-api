import * as fs from 'fs';
import * as path from 'path';
import { of, lastValueFrom } from 'rxjs';
import { ResponseInterceptor } from '../interceptors/response.interceptor';
import {
  MARCADOR_SECRETO,
  SECRETOS_EMPRESA,
  campoTiene,
  limpiarSecretosRespuesta,
  ocultarSecretosEmpresa,
  secretoSinCambio,
} from './secretos-empresa';

/** Un valor distinto por secreto: si alguno se cuela, el grep lo encuentra. */
const empresaConSecretos = () =>
  Object.fromEntries([
    ['id', 7],
    ['razonSocial', 'ACME SAC'],
    ['usuarioPse', 'USUARIO-VISIBLE'],
    ['sunatClientId', 'id-visible'],
    ...SECRETOS_EMPRESA.map((s) => [s, `SECRETO-${s}`]),
  ]) as Record<string, unknown>;

const sinSecretos = (json: unknown) => {
  const texto = JSON.stringify(json);
  return SECRETOS_EMPRESA.filter((s) => texto.includes(`SECRETO-${s}`));
};

describe('secretos de la empresa', () => {
  it('la lista cubre todo campo con pinta de credencial del modelo Empresa', () => {
    const schema = fs.readFileSync(
      path.join(__dirname, '../../../prisma/schema.prisma'),
      'utf8',
    );
    const modelo = schema.slice(
      schema.indexOf('model Empresa {'),
      schema.indexOf('\n}', schema.indexOf('model Empresa {')),
    );
    const campos = [...modelo.matchAll(/^\s+(\w+)\s+String\?/gm)].map(
      (m) => m[1],
    );
    // Lo que NO es secreto aunque el nombre lo parezca: ids, usuarios,
    // vencimientos, llaves públicas y los mensajes de error del token.
    const noSecretos = new Set([
      'usuarioPse',
      'billingApiUser',
      'sireUsuarioSol',
      'niubizUsuario',
      'culqiPublicKey',
      'mpPublicKey',
      'instagramErrorToken',
      'tiktokErrorToken',
      'facebookErrorToken',
      'instagramComentariosClave',
      'tiktokComentariosClave',
      'shalomClavesRetiro',
    ]);
    const sospechosos = campos.filter(
      (c) =>
        /token|secret|password|contrasena|clave|pin$|key$|securitycode/i.test(
          c,
        ) && !noSecretos.has(c),
    );
    // La lista también nombra credenciales de integraciones que este
    // schema no tiene; lo que importa es que no falte ninguna de las que sí.
    expect(sospechosos.length).toBeGreaterThan(0);
    expect(
      sospechosos.filter((c) => !(SECRETOS_EMPRESA as readonly string[]).includes(c)),
    ).toEqual([]);
  });

  it('ocultarSecretosEmpresa no deja salir ningún valor y avisa con tiene<Campo>', () => {
    const limpia = ocultarSecretosEmpresa(empresaConSecretos());
    expect(sinSecretos(limpia)).toEqual([]);
    for (const s of SECRETOS_EMPRESA) expect(limpia[campoTiene(s)]).toBe(true);
    expect(limpia).toMatchObject({
      id: 7,
      usuarioPse: 'USUARIO-VISIBLE',
      sunatClientId: 'id-visible',
      tieneSunatClientSecret: true,
      tieneSireClaveSol: true,
    });
  });

  it('sunatClientSecret sale como marcador (la app publicada lee su existencia)', () => {
    expect(
      ocultarSecretosEmpresa({ sunatClientSecret: 'abc' }).sunatClientSecret,
    ).toBe(MARCADOR_SECRETO);
    expect(ocultarSecretosEmpresa({ sunatClientSecret: null })).toEqual({
      sunatClientSecret: null,
      tieneSunatClientSecret: false,
    });
    expect(
      ocultarSecretosEmpresa({ sunatClientSecret: '  ' })
        .tieneSunatClientSecret,
    ).toBe(false);
  });

  it('sin secretos devuelve el mismo objeto (no copia de más)', () => {
    const e = { id: 1, nombreComercial: 'X' };
    expect(ocultarSecretosEmpresa(e)).toBe(e);
    expect(limpiarSecretosRespuesta(e)).toBe(e);
  });

  it('limpia secretos anidados en listas (include: { empresa: true }) sin mutar el original', () => {
    const empresa = empresaConSecretos();
    const respuesta = {
      data: [
        { id: 1, serie: 'T001', empresa },
        { id: 2, serie: 'T001', empresa: { ...empresa } },
      ],
      total: 2,
      fecha: new Date('2026-11-13T00:00:00Z'),
    };
    const limpia = limpiarSecretosRespuesta(respuesta);
    expect(sinSecretos(limpia)).toEqual([]);
    expect(limpia.data[0].empresa).toMatchObject({
      razonSocial: 'ACME SAC',
      tieneProviderToken: true,
    });
    expect(limpia.fecha).toBe(respuesta.fecha);
    // El original queda intacto (podría ser un objeto en caché del servidor).
    expect(empresa.providerToken).toBe('SECRETO-providerToken');
  });

  it('deja intactos los tipos que no son objetos planos', () => {
    const buffer = Buffer.from('x');
    expect(limpiarSecretosRespuesta(buffer)).toBe(buffer);
    expect(limpiarSecretosRespuesta(null)).toBeNull();
    expect(limpiarSecretosRespuesta('texto')).toBe('texto');
    expect(limpiarSecretosRespuesta(3)).toBe(3);
  });

  it.each([
    [undefined, true],
    ['', true],
    ['   ', true],
    [MARCADOR_SECRETO, true],
    ['nuevo', false],
    [null, false],
  ])('secretoSinCambio(%p) = %p', (valor, esperado) => {
    expect(secretoSinCambio(valor)).toBe(esperado);
  });
});

describe('ResponseInterceptor: ningún secreto sale al cliente', () => {
  const interceptar = async (
    rol: string | undefined,
    data: unknown,
    url = '/auth/perfil',
  ) => {
    const req = { user: rol ? { rol } : undefined, originalUrl: url };
    const ctx = {
      switchToHttp: () => ({
        getRequest: () => req,
        getResponse: () => ({ locals: {} }),
      }),
    };
    return lastValueFrom(
      new ResponseInterceptor().intercept(ctx as never, {
        handle: () => of(data),
      }),
    );
  };

  it.each(['ADMIN_EMPRESA', 'USUARIO_EMPRESA', undefined])(
    'rol %p no recibe secretos',
    async (rol) => {
      const res = await interceptar(rol, {
        empresa: empresaConSecretos(),
      });
      expect(sinSecretos(res)).toEqual([]);
      expect(res).toMatchObject({
        code: 1,
        data: { empresa: { tieneSunatClientSecret: true } },
      });
    },
  );

  it('la API pública (/v1) tampoco', async () => {
    const res = await interceptar(
      'ADMIN_EMPRESA',
      [empresaConSecretos()],
      '/api/v1/negocio/empresa',
    );
    expect(sinSecretos(res)).toEqual([]);
  });

  it.each(['ADMIN_SISTEMA', 'RESELLER'])(
    '%s sigue administrando las credenciales de facturación',
    async (rol) => {
      const res = (await interceptar(rol, empresaConSecretos())) as {
        data: Record<string, unknown>;
      };
      expect(res.data.contrasenaPse).toBe('SECRETO-contrasenaPse');
    },
  );
});
