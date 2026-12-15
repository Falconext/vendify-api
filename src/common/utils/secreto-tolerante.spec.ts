import axios from 'axios';
import {
  cifrarSecreto,
  descifrarSecreto,
  esSecretoCifrado,
  guardarSecreto,
  leerSecreto,
} from './secreto.util';
import { QpseClient } from './qpse.client';
import {
  MARCADOR_SECRETO,
  descifrarSecretosRespuesta,
  enmascararSecretosEmpresa,
  esMarcadorSecreto,
} from '../security/secretos-empresa';
import { EmpresaService } from '../../empresa/empresa.service';
import { ResellerService } from '../../reseller/reseller.service';
import * as bcrypt from 'bcrypt';

/**
 * Credenciales de la empresa cifradas "en modo seguro": primero todo lector
 * entiende los dos formatos; el cifrado al guardar se prende aparte
 * (`CIFRAR_SECRETOS_EMPRESA=true`). Acá se cuida que ninguna de las dos mitades
 * rompa lo que hoy emite, cobra y envía.
 */
describe('lectura tolerante de secretos', () => {
  const prendido = process.env.CIFRAR_SECRETOS_EMPRESA;
  afterEach(() => {
    if (prendido === undefined) delete process.env.CIFRAR_SECRETOS_EMPRESA;
    else process.env.CIFRAR_SECRETOS_EMPRESA = prendido;
    jest.restoreAllMocks();
  });

  it('texto plano sale tal cual; cifrado sale descifrado', () => {
    expect(leerSecreto('R8101clave')).toBe('R8101clave');
    expect(leerSecreto(cifrarSecreto('R8101clave'))).toBe('R8101clave');
    expect(leerSecreto(null)).toBeNull();
    expect(leerSecreto(undefined)).toBeUndefined();
    expect(leerSecreto('')).toBe('');
  });

  it('una clave en claro con dos puntos o que empieza con v1 no se confunde con cifrado', () => {
    for (const clave of ['a:b:c:d', 'v1:abc', 'v1:a:b:c', 'APP_USR-123:456', 'v1:AAAA:BBBB:CCCC']) {
      expect(esSecretoCifrado(clave)).toBe(false);
      expect(leerSecreto(clave)).toBe(clave);
    }
  });

  it('cifrado con otra llave → null ("no configurado"), nunca el texto cifrado', () => {
    const cifrado = cifrarSecreto('clave')!;
    const partes = cifrado.split(':');
    partes[3] = Buffer.from('otra-cosa').toString('base64');
    expect(leerSecreto(partes.join(':'))).toBeNull();
  });

  it('guardarSecreto apagado (por defecto) no cambia nada de lo que se guarda hoy', () => {
    delete process.env.CIFRAR_SECRETOS_EMPRESA;
    expect(guardarSecreto('clave')).toBe('clave');
    expect(guardarSecreto(' clave ')).toBe(' clave ');
    expect(guardarSecreto('')).toBe('');
    expect(guardarSecreto(null)).toBeNull();
    expect(guardarSecreto(undefined)).toBeUndefined();
  });

  it('guardarSecreto prendido cifra, no cifra dos veces y respeta vacío/null/undefined', () => {
    process.env.CIFRAR_SECRETOS_EMPRESA = 'true';
    const cifrado = guardarSecreto('clave') as string;
    expect(esSecretoCifrado(cifrado)).toBe(true);
    expect(descifrarSecreto(cifrado)).toBe('clave');
    expect(guardarSecreto(cifrado)).toBe(cifrado);
    expect(guardarSecreto('')).toBe('');
    expect(guardarSecreto(null)).toBeNull();
    expect(guardarSecreto(undefined)).toBeUndefined();
  });

  it('QPSE pide el token con la clave real, venga cifrada o en claro', async () => {
    const post = jest.spyOn(axios, 'post').mockResolvedValue({ data: { token_acceso: 't' } } as any);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const qpse = new (QpseClient as any)() as QpseClient;

    await qpse.obtenerTokenAcceso({ username: 'U1', password: cifrarSecreto('R8101clave')! });
    await qpse.obtenerTokenAcceso({ username: 'U1', password: ' R8101clave ' });
    expect(post.mock.calls[0][1]).toEqual({ username: 'U1', password: 'R8101clave' });
    expect(post.mock.calls[1][1]).toEqual({ username: 'U1', password: 'R8101clave' });
  });
});

describe('GET /empresa/:id sin credenciales + guardado que no las pisa', () => {
  it('enmascara lo guardado, deja null lo vacío y agrega tiene<Campo>', () => {
    const fila = { id: 7, ruc: '20100000001', contrasenaPse: 'R8101', providerToken: null, mpAccessToken: 'APP_USR-1', sireClaveSol: 'v1:x' };
    const r: any = enmascararSecretosEmpresa(fila);
    expect(r.contrasenaPse).toBe(MARCADOR_SECRETO);
    expect(r.tieneContrasenaPse).toBe(true);
    expect(r.providerToken).toBeNull();
    expect(r.tieneProviderToken).toBe(false);
    expect(r.mpAccessToken).toBe(MARCADOR_SECRETO);
    expect(r.sireClaveSol).toBe(MARCADOR_SECRETO);
    expect(r.ruc).toBe('20100000001');
    expect(JSON.stringify(r)).not.toContain('R8101');
    expect(JSON.stringify(r)).not.toContain('APP_USR-1');
    // No muta la fila (la usan otros flujos del service).
    expect(fila.contrasenaPse).toBe('R8101');
  });

  it('el marcador se reconoce entero o con algo tecleado encima', () => {
    expect(esMarcadorSecreto(MARCADOR_SECRETO)).toBe(true);
    expect(esMarcadorSecreto(`${MARCADOR_SECRETO}abc`)).toBe(true);
    expect(esMarcadorSecreto('R8101')).toBe(false);
    expect(esMarcadorSecreto('')).toBe(false);
    expect(esMarcadorSecreto(undefined)).toBe(false);
  });

  const armar = () => {
    const prisma: any = {
      empresa: {
        findUnique: jest.fn().mockResolvedValue({ id: 7, brand: 'krezka', producto: 'mype', planId: 1 }),
        update: jest.fn().mockResolvedValue({ id: 7 }),
      },
    };
    const service = new EmpresaService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    jest.spyOn(service, 'obtenerPorId').mockResolvedValue({ id: 7 } as any);
    return { prisma, service };
  };
  const datos = (prisma: any) => prisma.empresa.update.mock.calls[0][0].data;

  it('el formulario reenvía el marcador: las credenciales reales NO se pisan', async () => {
    const { prisma, service } = armar();
    await service.actualizar({
      id: 7,
      usuarioPse: 'U1',
      contrasenaPse: MARCADOR_SECRETO,
      providerToken: MARCADOR_SECRETO,
      billingApiToken: MARCADOR_SECRETO,
      billingApiPassword: MARCADOR_SECRETO,
      whatsappApiToken: MARCADOR_SECRETO,
      shalomPassword: MARCADOR_SECRETO,
    } as any);
    expect(datos(prisma)).toEqual({ usuarioPse: 'U1' });
  });

  it('una clave nueva escrita en el formulario sí se guarda (en claro con el cifrado apagado)', async () => {
    delete process.env.CIFRAR_SECRETOS_EMPRESA;
    const { prisma, service } = armar();
    await service.actualizar({ id: 7, contrasenaPse: 'NuevaClave1', providerToken: 'tok' } as any);
    expect(datos(prisma)).toEqual({ contrasenaPse: 'NuevaClave1', providerToken: 'tok' });
  });

  it('con el cifrado prendido lo nuevo se guarda cifrado y legible con leerSecreto', async () => {
    process.env.CIFRAR_SECRETOS_EMPRESA = 'true';
    try {
      const { prisma, service } = armar();
      await service.actualizar({ id: 7, contrasenaPse: 'NuevaClave1', whatsappApiToken: 'EAAG1', shalomPassword: 'sh' } as any);
      const d = datos(prisma);
      for (const [campo, plano] of [['contrasenaPse', 'NuevaClave1'], ['whatsappApiToken', 'EAAG1'], ['shalomPassword', 'sh']]) {
        expect(esSecretoCifrado(d[campo])).toBe(true);
        expect(leerSecreto(d[campo])).toBe(plano);
      }
    } finally {
      delete process.env.CIFRAR_SECRETOS_EMPRESA;
    }
  });

  it('sistema y reseller reciben legible lo cifrado (sus formularios lo muestran y reenvían)', () => {
    const cuerpo = {
      items: [{ id: 1, empresa: { contrasenaPse: cifrarSecreto('R8101'), providerToken: 'plano', sireClaveSol: cifrarSecreto('sol') } }],
    };
    const r: any = descifrarSecretosRespuesta(cuerpo);
    expect(r.items[0].empresa.contrasenaPse).toBe('R8101');
    expect(r.items[0].empresa.providerToken).toBe('plano');
    // La clave SOL ya se entregaba cifrada: eso no cambia.
    expect(r.items[0].empresa.sireClaveSol).toBe(cuerpo.items[0].empresa.sireClaveSol);
    // Sin nada cifrado devuelve el mismo objeto.
    const igual = { a: [{ contrasenaPse: 'x' }] };
    expect(descifrarSecretosRespuesta(igual)).toBe(igual);
  });
});

describe('claves iniciales sin valor fijo', () => {
  it('crear reseller: clave aleatoria, devuelta una vez en `claveInicial`', async () => {
    const creados: any[] = [];
    const tx: any = {
      reseller: { create: jest.fn().mockResolvedValue({ id: 4, email: 'r@x.pe' }) },
      usuario: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async ({ data }: any) => creados.push(data)),
      },
    };
    const prisma: any = {
      reseller: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn().mockImplementation(async (fn: any) => fn(tx)),
    };
    const service = new ResellerService(prisma, {} as any, {} as any, {} as any);
    const a: any = await service.create({ nombre: 'R', email: 'r@x.pe', codigo: 'R1' });
    const b: any = await service.create({ nombre: 'R', email: 'r@x.pe', codigo: 'R1' });

    expect(a.id).toBe(4);
    expect(a.claveInicial).toMatch(/^[A-Za-z0-9]{10}$/);
    expect(a.claveInicial).not.toBe('123456');
    expect(a.claveInicial).not.toBe(b.claveInicial);
    expect(await bcrypt.compare(a.claveInicial, creados[0].password)).toBe(true);
    expect(await bcrypt.compare('123456', creados[0].password)).toBe(false);
  });
});
