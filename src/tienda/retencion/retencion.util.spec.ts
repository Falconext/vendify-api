import { createHmac } from 'node:crypto';
import {
  accionCarrito,
  destinoDe,
  emitirSesion,
  enHorarioDeEnvio,
  enmascararDestino,
  evaluarCodigo,
  firmarEnlace,
  generarCodigo,
  hashCodigo,
  leerEnlace,
  leerSesion,
  mensajeRecordatorio,
  normalizarCelularPe,
  normalizarEmail,
  OTP_INTENTOS,
  sanearLineas,
} from './retencion.util';

const env = { JWT_SECRET: 'x'.repeat(40) } as NodeJS.ProcessEnv;
/** 10:00 de Lima = 15:00 UTC. */
const DIA = new Date('2026-11-20T15:00:00Z');
/** 23:30 de Lima. */
const NOCHE = new Date('2026-11-21T04:30:00Z');
const horas = (h: number, desde = DIA) => new Date(desde.getTime() - h * 3600_000);

describe('contactos', () => {
  it.each([
    ['987654321', '987654321'],
    ['+51 987 654 321', '987654321'],
    ['51987654321', '987654321'],
    ['987-654-321', '987654321'],
    ['0051 987 654 321', '987654321'],
  ])('celular %s → %s', (v, e) => expect(normalizarCelularPe(v)).toBe(e));

  it.each(['12345678', '887654321', '5198765432', '0052987654321', '', null, '9876543210'])('no es celular: %s', (v) =>
    expect(normalizarCelularPe(v)).toBeNull(),
  );

  it('correo en minúsculas y sin espacios; rechaza los inválidos', () => {
    expect(normalizarEmail('  Diego@Gmail.COM ')).toBe('diego@gmail.com');
    expect(normalizarEmail('a@b')).toBeNull();
    expect(normalizarEmail('a b@c.com')).toBeNull();
    expect(normalizarEmail('<x>@c.com')).toBeNull();
  });

  it('destino decide el canal y enmascara', () => {
    expect(destinoDe('diego@gmail.com')).toEqual({ canal: 'EMAIL', destino: 'diego@gmail.com' });
    expect(destinoDe('987 654 321')).toEqual({ canal: 'WHATSAPP', destino: '987654321' });
    expect(destinoDe('hola')).toBeNull();
    expect(enmascararDestino('EMAIL', 'diego@gmail.com')).toBe('di***@gmail.com');
    expect(enmascararDestino('WHATSAPP', '987654321')).toBe('*** *** 321');
  });
});

describe('código de un solo uso', () => {
  const fila = (extra: Partial<Parameters<typeof evaluarCodigo>[0]> = {}) => ({
    id: 7,
    codigoHash: hashCodigo(7, '123456', env),
    intentos: 0,
    expiraEn: new Date(DIA.getTime() + 60_000),
    usadoEn: null,
    ...extra,
  });

  it('6 dígitos', () => {
    for (let i = 0; i < 50; i++) expect(generarCodigo()).toMatch(/^\d{6}$/);
  });

  it('correcto, con espacios incluso', () => {
    expect(evaluarCodigo(fila(), '123456', DIA, env)).toBe('VALIDO');
    expect(evaluarCodigo(fila(), ' 123 456 ', DIA, env)).toBe('VALIDO');
  });

  it('incorrecto o mal formado', () => {
    expect(evaluarCodigo(fila(), '123457', DIA, env)).toBe('INCORRECTO');
    expect(evaluarCodigo(fila(), '12345', DIA, env)).toBe('INCORRECTO');
    expect(evaluarCodigo(fila(), undefined, DIA, env)).toBe('INCORRECTO');
  });

  it('vencido: ni siquiera se compara', () => {
    expect(evaluarCodigo(fila({ expiraEn: DIA }), '123456', DIA, env)).toBe('VENCIDO');
  });

  it('agotado tras 5 intentos aunque sea el correcto', () => {
    expect(evaluarCodigo(fila({ intentos: OTP_INTENTOS }), '123456', DIA, env)).toBe('AGOTADO');
    expect(evaluarCodigo(fila({ intentos: OTP_INTENTOS - 1 }), '123456', DIA, env)).toBe('VALIDO');
  });

  it('usado no se reutiliza', () => {
    expect(evaluarCodigo(fila({ usadoEn: DIA }), '123456', DIA, env)).toBe('USADO');
  });

  it('el hash está atado a la fila: el mismo código en otra fila no sirve', () => {
    expect(evaluarCodigo(fila({ id: 8 }), '123456', DIA, env)).toBe('INCORRECTO');
  });

  it('otro JWT_SECRET, otro hash', () => {
    expect(hashCodigo(7, '123456', env)).not.toBe(hashCodigo(7, '123456', { JWT_SECRET: 'y'.repeat(40) } as NodeJS.ProcessEnv));
  });
});

describe('sesión del comprador', () => {
  it('ida y vuelta con tienda, cuenta y versión', () => {
    const t = emitirSesion(1, 42, 3, DIA, env);
    expect(t.startsWith('ct1.')).toBe(true);
    expect(leerSesion(t, DIA, env)).toMatchObject({ typ: 'cliente_tienda', e: 1, c: 42, v: 3 });
  });

  it('vence a los 30 días', () => {
    const t = emitirSesion(1, 42, 0, DIA, env);
    expect(leerSesion(t, new Date(DIA.getTime() + 29 * 86400_000), env)).not.toBeNull();
    expect(leerSesion(t, new Date(DIA.getTime() + 30 * 86400_000 + 1000), env)).toBeNull();
  });

  it('firma alterada o cuerpo cambiado: no sirve', () => {
    const t = emitirSesion(1, 42, 0, DIA, env);
    const [p, cuerpo, firma] = t.split('.');
    const otro = Buffer.from(JSON.stringify({ typ: 'cliente_tienda', e: 1, c: 43, v: 0, exp: 9e9 })).toString('base64url');
    expect(leerSesion(`${p}.${otro}.${firma}`, DIA, env)).toBeNull();
    expect(leerSesion(`${p}.${cuerpo}.${firma.slice(0, -1)}A`, DIA, env)).toBeNull();
    expect(leerSesion('basura', DIA, env)).toBeNull();
    expect(leerSesion(undefined, DIA, env)).toBeNull();
  });

  it('no se firma con la clave del personal: un HMAC con JWT_SECRET no abre la sesión', () => {
    const cuerpo = Buffer.from(JSON.stringify({ typ: 'cliente_tienda', e: 1, c: 1, v: 0, exp: 9e9 })).toString('base64url');
    const conClaveDelPersonal = createHmac('sha256', env.JWT_SECRET!).update(cuerpo).digest('base64url');
    expect(leerSesion(`ct1.${cuerpo}.${conClaveDelPersonal}`, DIA, env)).toBeNull();
  });

  it('un token de otro tipo con la misma clave se rechaza', () => {
    const t = emitirSesion(1, 42, 0, DIA, env);
    expect(leerSesion(t.replace('ct1.', 'jwt.'), DIA, env)).toBeNull();
  });
});

describe('enlaces firmados', () => {
  it('recuperar: ida y vuelta solo en su tienda', () => {
    const c = firmarEnlace('recuperar', 99, 1, DIA, env);
    expect(leerEnlace('recuperar', c, 1, DIA, env)).toBe(99);
    expect(leerEnlace('recuperar', c, 2, DIA, env)).toBeNull();
  });

  it('el enlace de recuperar no sirve para la baja (ni al revés)', () => {
    const c = firmarEnlace('recuperar', 99, 1, DIA, env);
    expect(leerEnlace('baja', c, 1, DIA, env)).toBeNull();
    expect(leerEnlace('recuperar', firmarEnlace('baja', 99, 1, DIA, env), 1, DIA, env)).toBeNull();
  });

  it('cambiar el id invalida la firma', () => {
    const c = firmarEnlace('recuperar', 99, 1, DIA, env);
    expect(leerEnlace('recuperar', c.replace(/^[0-9a-z]+/, (99 + 1).toString(36)), 1, DIA, env)).toBeNull();
  });

  it('vence a los 14 días de creado el carrito', () => {
    const c = firmarEnlace('recuperar', 99, 1, DIA, env);
    expect(leerEnlace('recuperar', c, 1, new Date(DIA.getTime() + 13 * 86400_000), env)).toBe(99);
    expect(leerEnlace('recuperar', c, 1, new Date(DIA.getTime() + 15 * 86400_000), env)).toBeNull();
  });
});

describe('horario de Lima', () => {
  it.each([
    ['2026-11-20T13:59:00Z', false], // 08:59
    ['2026-11-20T14:00:00Z', true], // 09:00
    ['2026-11-21T01:59:00Z', true], // 20:59
    ['2026-11-21T02:00:00Z', false], // 21:00
    ['2026-11-21T07:00:00Z', false], // 02:00
  ])('%s → %s', (iso, ok) => expect(enHorarioDeEnvio(new Date(iso))).toBe(ok));
});

describe('qué hacer con un carrito', () => {
  const cfg = { carritoHoras: 2, carritoSegundo: false };
  const c = (h: number, extra: Partial<Parameters<typeof accionCarrito>[0]> = {}) => ({
    estado: 'PENDIENTE' as const,
    recordatorios: 0,
    actividadEn: horas(h),
    ultimoRecordatorioEn: null,
    ...extra,
  });

  it('antes de las 2 h espera; a las 2 h recuerda', () => {
    expect(accionCarrito(c(1.9), cfg, DIA)).toBe('ESPERAR');
    expect(accionCarrito(c(2), cfg, DIA)).toBe('RECORDAR');
  });

  it('de noche no: espera a la mañana', () => {
    const carrito = { ...c(0), actividadEn: horas(3, NOCHE) };
    expect(accionCarrito(carrito, cfg, NOCHE)).toBe('ESPERAR');
  });

  it('sin segundo recordatorio activado, uno solo', () => {
    expect(accionCarrito(c(30, { recordatorios: 1, estado: 'RECORDADO', ultimoRecordatorioEn: horas(28) }), cfg, DIA)).toBe('ESPERAR');
  });

  it('el segundo a las 24 h y con 12 h desde el primero', () => {
    const con2 = { ...cfg, carritoSegundo: true };
    expect(accionCarrito(c(23, { recordatorios: 1, estado: 'RECORDADO', ultimoRecordatorioEn: horas(21) }), con2, DIA)).toBe('ESPERAR');
    expect(accionCarrito(c(25, { recordatorios: 1, estado: 'RECORDADO', ultimoRecordatorioEn: horas(11) }), con2, DIA)).toBe('ESPERAR');
    expect(accionCarrito(c(25, { recordatorios: 1, estado: 'RECORDADO', ultimoRecordatorioEn: horas(23) }), con2, DIA)).toBe('RECORDAR');
    expect(accionCarrito(c(48, { recordatorios: 2, estado: 'RECORDADO', ultimoRecordatorioEn: horas(23) }), con2, DIA)).toBe('ESPERAR');
  });

  it('horas fuera de rango: 0 o vacío = 2 h por defecto, 0.5 → 1 h, 500 → 48 h', () => {
    expect(accionCarrito(c(1), { carritoHoras: 0, carritoSegundo: false }, DIA)).toBe('ESPERAR');
    expect(accionCarrito(c(2), { carritoHoras: 0, carritoSegundo: false }, DIA)).toBe('RECORDAR');
    expect(accionCarrito(c(1), { carritoHoras: 0.5, carritoSegundo: false }, DIA)).toBe('RECORDAR');
    expect(accionCarrito(c(47), { carritoHoras: 500, carritoSegundo: false }, DIA)).toBe('ESPERAR');
    expect(accionCarrito(c(48), { carritoHoras: 500, carritoSegundo: false }, DIA)).toBe('RECORDAR');
  });

  it('a los 7 días vence', () => {
    expect(accionCarrito(c(24 * 7), cfg, DIA)).toBe('VENCER');
  });
});

describe('líneas del carrito', () => {
  it('se queda con lo necesario y descarta lo raro', () => {
    const r = sanearLineas([
      { id: 5, cantidad: 2, descripcion: 'Polo', precioUnitario: '39.9', imagenUrl: 'https://x/y.jpg', modificadores: [{ a: 1 }], __proto__: {} },
      { productoId: 6, varianteId: 60, presentacionCodigo: 'CAJA', cantidad: 1, imagenUrl: 'javascript:alert(1)' },
      { productoId: -1, cantidad: 1 },
      { productoId: 7, cantidad: 0 },
      { productoId: 8, cantidad: 1000 },
      'basura',
      null,
    ]);
    expect(r).toEqual([
      { productoId: 5, cantidad: 2, descripcion: 'Polo', precioUnitario: 39.9, imagenUrl: 'https://x/y.jpg' },
      { productoId: 6, varianteId: 60, presentacionCodigo: 'CAJA', cantidad: 1, descripcion: 'Producto', precioUnitario: 0 },
    ]);
  });

  it('máximo 50 líneas; no es arreglo → vacío', () => {
    expect(sanearLineas(Array.from({ length: 80 }, (_, i) => ({ productoId: i + 1, cantidad: 1 })))).toHaveLength(50);
    expect(sanearLineas({ productoId: 1 })).toEqual([]);
  });
});

describe('mensaje del recordatorio', () => {
  const base = {
    tienda: 'Moda Lima',
    nombre: 'Ana María',
    productos: ['Polo', 'Short x2', 'Gorra', 'Medias'],
    enlace: 'https://t/x?c=1',
    enlaceBaja: 'https://t/baja?c=1',
    canal: 'WHATSAPP' as const,
    segundo: false,
  };

  it('primer nombre, 3 productos y el resto contado, enlace y baja', () => {
    const m = mensajeRecordatorio(base);
    expect(m).toContain('Hola Ana, dejaste productos en tu carrito de Moda Lima: Polo, Short x2, Gorra y 1 más.');
    expect(m).toContain('https://t/x?c=1');
    expect(m).toContain('responde BAJA o entra a https://t/baja?c=1');
    expect(m).not.toContain('código');
  });

  it('con cupón lo menciona; por correo no pide responder BAJA', () => {
    const m = mensajeRecordatorio({ ...base, canal: 'EMAIL', cupon: { codigo: 'VUELVE10', texto: '10% de descuento' } });
    expect(m).toContain('Usa el código VUELVE10 (10% de descuento).');
    expect(m).not.toContain('responde BAJA');
    expect(m).toContain('https://t/baja?c=1');
  });

  it('el segundo dice que sigue guardado', () => {
    expect(mensajeRecordatorio({ ...base, nombre: null, segundo: true })).toMatch(/^Hola, tu carrito en Moda Lima sigue guardado/);
  });
});
