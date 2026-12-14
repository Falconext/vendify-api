/**
 * Encuestas de satisfacción: qué venta se encuesta, a nombre de quién, con qué
 * texto, y qué se acepta de la página pública.
 */
import {
  MAX_COMENTARIO,
  MENSAJE_ENCUESTA_POR_DEFECTO,
  celularValido,
  decisionAutomatica,
  encuestaDeLaCadena,
  encuestaVigente,
  esRespuestaBaja,
  expiraEncuesta,
  mensajeEncuesta,
  motivoNoEncuestable,
  normalizarMensajeConfig,
  nuevoTokenEncuesta,
  primerNombre,
  rangoDeFechas,
  referenciaDe,
  resumirEncuestas,
  telefonoDeLaVenta,
  urlBaseEncuesta,
  urlEncuesta,
  validarRespuesta,
  vendedorDeLaVenta,
  type FilaResumen,
  type VentaParaEncuesta,
} from './encuesta-venta';

const AHORA = new Date('2026-12-10T15:00:00.000Z');
const DESDE = new Date('2026-12-01T15:00:00.000Z');
const hace = (min: number) => new Date(AHORA.getTime() - min * 60_000);

const venta = (extra: Partial<VentaParaEncuesta> = {}): VentaParaEncuesta => ({
  tipoDoc: 'NV',
  estadoEnvioSunat: 'NO_APLICA',
  fechaEmision: hace(120),
  creadoEn: hace(120),
  usuarioId: 7,
  usuario: { nombre: 'Ana Caja' },
  cliente: { nombre: 'Luis Ramos', telefono: '987654321' },
  ...extra,
});
const decidir = (extra: Partial<VentaParaEncuesta> = {}, desde: Date | null = DESDE) =>
  decisionAutomatica(venta(extra), { desde, ahora: AHORA });

describe('token y vigencia', () => {
  it('token opaco de 32 bytes en base64url, distinto cada vez', () => {
    const a = nuevoTokenEncuesta();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(nuevoTokenEncuesta()).not.toBe(a);
  });

  it('vence a los 30 días', () => {
    const expira = expiraEncuesta(AHORA);
    expect(expira.getTime() - AHORA.getTime()).toBe(30 * 24 * 60 * 60 * 1000);
    expect(encuestaVigente({ expiraEn: expira }, AHORA)).toBe(true);
    expect(encuestaVigente({ expiraEn: expira }, new Date(expira.getTime() + 1))).toBe(false);
    expect(encuestaVigente({ expiraEn: expira }, expira)).toBe(false);
  });

  it('sin fila no hay enlace', () => {
    expect(encuestaVigente(null)).toBe(false);
    expect(encuestaVigente(undefined)).toBe(false);
  });
});

describe('vendedorDeLaVenta', () => {
  it('manda el vendedor de campo de la venta', () => {
    expect(
      vendedorDeLaVenta({
        usuarioId: 1,
        usuario: { nombre: 'Admin' },
        vendedorCampoId: 9,
        vendedorCampoNombre: 'Pedro',
        comprobanteOrigen: { usuarioId: 5, usuario: { nombre: 'Otro' } },
      }),
    ).toEqual({ id: 9, nombre: 'Pedro' });
  });

  it('si no, el vendedor de campo del pedido de origen', () => {
    expect(
      vendedorDeLaVenta({
        usuarioId: 1,
        usuario: { nombre: 'Admin' },
        comprobanteOrigen: { usuarioId: 5, vendedorCampoId: 8, vendedorCampoNombre: 'Rosa' },
      }),
    ).toEqual({ id: 8, nombre: 'Rosa' });
  });

  it('admin convierte el pedido del asesor: el dueño es el asesor', () => {
    expect(
      vendedorDeLaVenta({
        usuarioId: 1,
        usuario: { nombre: 'Admin' },
        comprobanteOrigen: { usuarioId: 5, usuario: { nombre: 'Asesor Juan' } },
      }),
    ).toEqual({ id: 5, nombre: 'Asesor Juan' });
  });

  it('venta directa: quien la emitió', () => {
    expect(vendedorDeLaVenta({ usuarioId: 1, usuario: { nombre: ' Admin ' } })).toEqual({
      id: 1,
      nombre: 'Admin',
    });
  });

  it('sin nadie (venta de la tienda web): sin asesor', () => {
    expect(vendedorDeLaVenta({ usuarioId: null })).toEqual({ id: null, nombre: null });
  });
});

describe('teléfono', () => {
  it.each([
    ['987654321', '987654321'],
    ['+51 987 654 321', '987654321'],
    ['51987654321', '987654321'],
    ['012345678', null],
    ['4567890', null],
    ['', null],
    [null, null],
  ])('%p → %p', (entrada, esperado) => {
    expect(celularValido(entrada)).toBe(esperado);
  });

  it('prefiere el celular del destinatario del envío', () => {
    expect(
      telefonoDeLaVenta(
        venta({ envioDespacho: { estado: 'ENTREGADO', celularDest: '911111111' } }),
      ),
    ).toBe('911111111');
  });

  it('si el del envío no sirve, el del cliente', () => {
    expect(
      telefonoDeLaVenta(venta({ envioDespacho: { estado: 'ENTREGADO', celularDest: '123' } })),
    ).toBe('987654321');
  });
});

describe('motivoNoEncuestable', () => {
  it.each(['NV', '01', '03'])('%s cuenta', (tipoDoc) => {
    expect(motivoNoEncuestable({ tipoDoc, estadoEnvioSunat: 'EMITIDO' })).toBeNull();
  });

  it.each(['NP', 'COT', 'OT', '07', '08', 'TICKET'])('%s no cuenta', (tipoDoc) => {
    expect(motivoNoEncuestable({ tipoDoc, estadoEnvioSunat: 'EMITIDO' })).toMatch(/solo para/);
  });

  it.each(['ANULADO', 'RECHAZADO'])('%s no se encuesta', (estado) => {
    expect(motivoNoEncuestable({ tipoDoc: '03', estadoEnvioSunat: estado })).toMatch(/anulada/);
  });
});

describe('decisionAutomatica', () => {
  it('venta sin despacho, hace 2 horas, con celular → ENVIAR', () => {
    expect(decidir()).toBe('ENVIAR');
  });

  it('sin `encuestaDesde` nunca se envía', () => {
    expect(decidir({}, null)).toBe('NO');
  });

  it('NUNCA una venta anterior a la activación', () => {
    const antes = new Date(DESDE.getTime() - 60_000);
    expect(decidir({ fechaEmision: antes, creadoEn: antes })).toBe('NO');
  });

  it('venta fechada hacia atrás (emitida antes, registrada después): no', () => {
    expect(decidir({ fechaEmision: new Date(DESDE.getTime() - 60_000) })).toBe('NO');
  });

  it('venta registrada antes de activar pero fechada después: tampoco', () => {
    const d = new Date('2026-12-10T10:00:00.000Z');
    expect(
      decisionAutomatica(venta({ creadoEn: new Date('2026-12-10T09:00:00.000Z'), fechaEmision: hace(120) }), {
        desde: d,
        ahora: AHORA,
      }),
    ).toBe('NO');
  });

  it('más de 3 días: ya no', () => {
    expect(decidir({ creadoEn: hace(3 * 24 * 60 + 1), fechaEmision: hace(3 * 24 * 60 + 1) })).toBe('NO');
    expect(decidir({ creadoEn: hace(3 * 24 * 60 - 1), fechaEmision: hace(3 * 24 * 60 - 1) })).toBe('ENVIAR');
  });

  it.each(['NP', 'COT', 'OT', '07'])('%s no se encuesta', (tipoDoc) => {
    expect(decidir({ tipoDoc })).toBe('NO');
  });

  it('anulada: no', () => {
    expect(decidir({ estadoEnvioSunat: 'ANULADO' })).toBe('NO');
  });

  it('sin despacho y menos de 60 min: ESPERAR', () => {
    expect(decidir({ creadoEn: hace(59), fechaEmision: hace(59) })).toBe('ESPERAR');
    expect(decidir({ creadoEn: hace(60), fechaEmision: hace(60) })).toBe('ENVIAR');
  });

  it('con despacho sin entregar: ESPERAR, por más tiempo que pase', () => {
    for (const estado of ['PREPARANDO', 'CONFIRMADO', 'EN_CAMINO', 'EN_AGENCIA', 'EN_DESTINO']) {
      expect(decidir({ envioDespacho: { estado, celularDest: '911111111' } })).toBe('ESPERAR');
    }
  });

  it('con despacho ENTREGADO: ENVIAR aunque la venta sea de hace minutos', () => {
    expect(
      decidir({
        creadoEn: hace(5),
        fechaEmision: hace(5),
        envioDespacho: { estado: 'ENTREGADO', celularDest: null },
      }),
    ).toBe('ENVIAR');
  });

  it('despacho devuelto: no se pregunta', () => {
    expect(decidir({ envioDespacho: { estado: 'DEVUELTO' } })).toBe('NO');
  });

  it('viaja en el paquete de otra nota: manda el estado de ese despacho', () => {
    expect(decidir({ despachoAgrupado: { despacho: { estado: 'EN_CAMINO' } } })).toBe('ESPERAR');
    expect(decidir({ despachoAgrupado: { despacho: { estado: 'ENTREGADO' } } })).toBe('ENVIAR');
  });

  it('lista pero sin celular que sirva: SIN_NUMERO', () => {
    expect(decidir({ cliente: { nombre: 'Luis', telefono: '4455667' } })).toBe('SIN_NUMERO');
    expect(decidir({ cliente: { nombre: 'Luis', telefono: null } })).toBe('SIN_NUMERO');
  });

  it('ya tiene encuesta: no', () => {
    expect(decidir({ encuesta: { id: 3 } })).toBe('NO');
  });

  it('boleta de una nota ya encuestada: no se crea otra', () => {
    expect(decidir({ tipoDoc: '03', comprobanteOrigen: { encuesta: { id: 3 } } })).toBe('NO');
  });

  it('boleta que junta varias notas, una ya encuestada: no', () => {
    expect(
      decidir({
        tipoDoc: '03',
        comprobanteOrigen: { encuesta: null },
        origenesExtra: [{ origen: { encuesta: null } }, { origen: { encuesta: { id: 4 } } }],
      }),
    ).toBe('NO');
  });

  it('nota ya facturada: pregunta el formal, no la nota', () => {
    expect(decidir({ comprobantesDerivados: [{ estadoEnvioSunat: 'EMITIDO' }] })).toBe('NO');
    expect(decidir({ consolidadoEn: { formal: { estadoEnvioSunat: 'EMITIDO' } } })).toBe('NO');
  });

  it('nota cuya boleta se anuló: vuelve a contar', () => {
    expect(decidir({ comprobantesDerivados: [{ estadoEnvioSunat: 'ANULADO' }] })).toBe('ENVIAR');
  });

  it('boleta que nace de un pedido sin encuesta: se envía', () => {
    expect(decidir({ tipoDoc: '03', comprobanteOrigen: { usuarioId: 5, encuesta: null } })).toBe('ENVIAR');
  });
});

describe('encuestaDeLaCadena', () => {
  it('la propia, la del origen o la del formal', () => {
    expect(encuestaDeLaCadena(venta())).toBeNull();
    expect(encuestaDeLaCadena(venta({ encuesta: { id: 1 } }))).toBe(1);
    expect(encuestaDeLaCadena(venta({ comprobanteOrigen: { encuesta: { id: 2 } } }))).toBe(2);
    expect(encuestaDeLaCadena(venta({ comprobantesDerivados: [{ encuesta: { id: 3 } }] }))).toBe(3);
    expect(encuestaDeLaCadena(venta({ consolidadoEn: { formal: { encuesta: { id: 4 } } } }))).toBe(4);
  });
});

describe('mensajeEncuesta', () => {
  it('no duplica el punto cuando el nombre del negocio ya termina en punto', () => {
    const v = { nombre: 'Prueba Uno', empresa: 'MODA & LINEA S.A.C.', asesor: 'Steysy', enlace: 'https://x/encuesta/abc' };
    const t = mensajeEncuesta(null, v);
    expect(t).toContain('*MODA & LINEA S.A.C*.');
    expect(t).not.toContain('..');
    expect(mensajeEncuesta('Compraste en {{empresa}}. Opina: {{enlace}}', v)).toBe(
      'Compraste en MODA & LINEA S.A.C. Opina: https://x/encuesta/abc',
    );
    // Sin punto después en la plantilla, el nombre queda entero.
    expect(mensajeEncuesta('{{empresa}} te saluda: {{enlace}}', v)).toBe(
      'MODA & LINEA S.A.C. te saluda: https://x/encuesta/abc',
    );
    // Un enlace seguido de punto no pierde nada.
    expect(mensajeEncuesta('Opina en {{enlace}}.', v)).toBe('Opina en https://x/encuesta/abc.');
  });

  const vars = { nombre: 'LUIS RAMOS', empresa: 'Punto Ferretero', asesor: 'Juan', enlace: 'https://x.pe/encuesta/abc' };

  it('texto de fábrica con las cuatro variables', () => {
    const t = mensajeEncuesta(null, vars);
    expect(t).toContain('Hola Luis 👋');
    expect(t).toContain('*Punto Ferretero*');
    expect(t).toContain('la atención de Juan');
    expect(t).toContain('https://x.pe/encuesta/abc');
    expect(t).not.toMatch(/\{\{/);
  });

  it('texto propio del negocio, con espacios dentro de las llaves', () => {
    expect(mensajeEncuesta('{{ nombre }}, califica a {{ASESOR}}: {{enlace}}', vars)).toBe(
      'Luis, califica a Juan: https://x.pe/encuesta/abc',
    );
  });

  it('si el texto propio olvidó el enlace, va al final', () => {
    expect(mensajeEncuesta('Gracias por comprar en {{empresa}}.', vars)).toBe(
      'Gracias por comprar en Punto Ferretero.\nhttps://x.pe/encuesta/abc',
    );
  });

  it('cliente genérico: saluda sin nombre y sin huecos', () => {
    const t = mensajeEncuesta(null, { ...vars, nombre: 'CLIENTES VARIOS' });
    expect(t.startsWith('Hola 👋 Gracias')).toBe(true);
    expect(mensajeEncuesta('Hola {{nombre}}, ¿qué tal? {{enlace}}', { ...vars, nombre: null })).toBe(
      'Hola, ¿qué tal? https://x.pe/encuesta/abc',
    );
  });

  it('sin asesor ni empresa usa textos neutros', () => {
    const t = mensajeEncuesta(null, { enlace: 'https://x.pe/e/1', asesor: ' ', empresa: null });
    expect(t).toContain('nuestro equipo');
    expect(t).toContain('*la tienda*');
  });

  it('una variable que trae llaves no se vuelve a expandir', () => {
    expect(mensajeEncuesta('{{asesor}} {{enlace}}', { ...vars, asesor: '{{enlace}}' })).toBe(
      '{{enlace}} https://x.pe/encuesta/abc',
    );
  });
});

describe('primerNombre', () => {
  it.each([
    ['luis ramos', 'Luis'],
    ['MARÍA', 'María'],
    ['CLIENTES VARIOS', ''],
    ['Cliente', ''],
    ['Público general', ''],
    ['20123456789 SAC', ''],
    ['', ''],
    [null, ''],
  ])('%p → %p', (entrada, esperado) => {
    expect(primerNombre(entrada)).toBe(esperado);
  });
});

describe('normalizarMensajeConfig', () => {
  it('vacío o igual al de fábrica = usar el de fábrica', () => {
    expect(normalizarMensajeConfig('   ')).toBeNull();
    expect(normalizarMensajeConfig(null)).toBeNull();
    expect(normalizarMensajeConfig(MENSAJE_ENCUESTA_POR_DEFECTO)).toBeNull();
  });

  it('guarda el texto propio limpio', () => {
    expect(normalizarMensajeConfig('  Hola {{nombre}}\r\n{{enlace}} ')).toBe('Hola {{nombre}}\n{{enlace}}');
  });

  it('rechaza lo que no es texto o es demasiado largo', () => {
    expect(() => normalizarMensajeConfig(5)).toThrow('no es válido');
    expect(() => normalizarMensajeConfig('x'.repeat(601))).toThrow('600');
  });
});

describe('validarRespuesta', () => {
  it('acepta notas 1..5 y comentario opcional', () => {
    expect(validarRespuesta({ notaAsesor: 5, notaExperiencia: 1 })).toEqual({
      notaAsesor: 5,
      notaExperiencia: 1,
      comentario: null,
    });
    expect(validarRespuesta({ notaAsesor: '4', notaExperiencia: 3, comentario: '  Todo bien  ' })).toEqual({
      notaAsesor: 4,
      notaExperiencia: 3,
      comentario: 'Todo bien',
    });
  });

  it.each([0, 6, 2.5, -1, '3.0', 'cinco', true, [3], null, undefined, {}])(
    'nota del asesor %p → 400 con mensaje claro',
    (v) => {
      expect(() => validarRespuesta({ notaAsesor: v, notaExperiencia: 5 })).toThrow(
        'Califica a tu asesor con 1 a 5 estrellas.',
      );
    },
  );

  it('falta la experiencia', () => {
    expect(() => validarRespuesta({ notaAsesor: 5 })).toThrow(
      'Califica tu experiencia de compra con 1 a 5 estrellas.',
    );
  });

  it('cuerpo vacío o que no es objeto', () => {
    expect(() => validarRespuesta(null)).toThrow('Califica a tu asesor');
    expect(() => validarRespuesta('hola' as never)).toThrow('Califica a tu asesor');
  });

  it(`comentario de más de ${MAX_COMENTARIO} caracteres → 400`, () => {
    const base = { notaAsesor: 5, notaExperiencia: 5 };
    expect(validarRespuesta({ ...base, comentario: 'a'.repeat(MAX_COMENTARIO) }).comentario).toHaveLength(MAX_COMENTARIO);
    expect(() => validarRespuesta({ ...base, comentario: 'a'.repeat(MAX_COMENTARIO + 1) })).toThrow('500');
  });

  it('comentario que no es texto → 400', () => {
    expect(() => validarRespuesta({ notaAsesor: 5, notaExperiencia: 5, comentario: { a: 1 } })).toThrow(
      'El comentario no es válido.',
    );
  });

  it('limpia caracteres de control y saltos de más', () => {
    expect(
      validarRespuesta({ notaAsesor: 5, notaExperiencia: 5, comentario: 'uno\u0000\u0007\r\n\n\n\ndos' }).comentario,
    ).toBe('uno\n\ndos');
  });

  it('no deja pasar campos de más', () => {
    const r = validarRespuesta({ notaAsesor: 5, notaExperiencia: 5, empresaId: 9, respondidaEn: null } as never);
    expect(Object.keys(r).sort()).toEqual(['comentario', 'notaAsesor', 'notaExperiencia']);
  });
});

describe('esRespuestaBaja', () => {
  it('≤ 2 en cualquiera de las dos', () => {
    expect(esRespuestaBaja({ notaAsesor: 2, notaExperiencia: 5 })).toBe(true);
    expect(esRespuestaBaja({ notaAsesor: 5, notaExperiencia: 1 })).toBe(true);
    expect(esRespuestaBaja({ notaAsesor: 3, notaExperiencia: 3 })).toBe(false);
    expect(esRespuestaBaja({ notaAsesor: null, notaExperiencia: null })).toBe(false);
  });
});

describe('resumirEncuestas', () => {
  const R = new Date('2026-12-05T10:00:00Z');
  const fila = (extra: Partial<FilaResumen>): FilaResumen => ({
    vendedorId: 1,
    vendedorNombre: 'Juan',
    envioEstado: 'ENVIADA',
    notaAsesor: null,
    notaExperiencia: null,
    respondidaEn: null,
    ...extra,
  });

  it('sin filas: todo en cero, promedios nulos', () => {
    expect(resumirEncuestas([])).toEqual({
      enviadas: 0,
      respondidas: 0,
      tasaRespuesta: 0,
      promedioAsesor: null,
      promedioExperiencia: null,
      porVendedor: [],
    });
  });

  it('totales, tasa, promedios y bajas por asesor', () => {
    const r = resumirEncuestas([
      fila({ notaAsesor: 5, notaExperiencia: 4, respondidaEn: R }),
      fila({ notaAsesor: 2, notaExperiencia: 5, respondidaEn: R }),
      fila({}),
      fila({ vendedorId: 2, vendedorNombre: 'Rosa', envioEstado: 'MANUAL', notaAsesor: 4, notaExperiencia: 4, respondidaEn: R }),
      fila({ vendedorId: 2, vendedorNombre: 'Rosa', envioEstado: 'ERROR' }),
      fila({ vendedorId: 2, vendedorNombre: 'Rosa', envioEstado: 'SIN_NUMERO' }),
      fila({ vendedorId: null, vendedorNombre: null }),
    ]);
    expect(r.enviadas).toBe(5);
    expect(r.respondidas).toBe(3);
    expect(r.tasaRespuesta).toBe(60);
    expect(r.promedioAsesor).toBe(3.67);
    expect(r.promedioExperiencia).toBe(4.33);
    expect(r.porVendedor).toEqual([
      { vendedorId: 1, nombre: 'Juan', enviadas: 3, respondidas: 2, promedioAsesor: 3.5, promedioExperiencia: 4.5, bajas: 1 },
      { vendedorId: 2, nombre: 'Rosa', enviadas: 1, respondidas: 1, promedioAsesor: 4, promedioExperiencia: 4, bajas: 0 },
      { vendedorId: null, nombre: 'Sin asesor', enviadas: 1, respondidas: 0, promedioAsesor: null, promedioExperiencia: null, bajas: 0 },
    ]);
  });

  it('un envío con error que igual se respondió (enlace a mano) cuenta', () => {
    const r = resumirEncuestas([fila({ envioEstado: 'ERROR', notaAsesor: 5, notaExperiencia: 5, respondidaEn: R })]);
    expect(r.enviadas).toBe(1);
    expect(r.respondidas).toBe(1);
    expect(r.tasaRespuesta).toBe(100);
  });

  it('toma el nombre de cualquier fila del asesor', () => {
    const r = resumirEncuestas([fila({ vendedorNombre: null }), fila({ vendedorNombre: 'Juan' })]);
    expect(r.porVendedor[0].nombre).toBe('Juan');
  });
});

describe('fechas, referencia y URL', () => {
  it('rango por día de calendario en Lima', () => {
    const r = rangoDeFechas('2026-12-01', '2026-12-01');
    expect(r.gte?.toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(r.lte?.toISOString()).toBe('2026-12-02T04:59:59.999Z');
    expect(rangoDeFechas('ayer', '')).toEqual({});
  });

  it('referencia con 8 dígitos', () => {
    expect(referenciaDe({ serie: 'NV01', correlativo: 12 })).toBe('NV01-00000012');
  });

  it('la URL sale del entorno y, si no, la del sistema', () => {
    expect(urlBaseEncuesta(null, {})).toBe('https://app.vendify.pe');
    expect(urlBaseEncuesta(null, { FRONTEND_URL: 'https://mi.app/' })).toBe('https://mi.app');
    expect(urlEncuesta('https://mi.app/', 'tok')).toBe('https://mi.app/encuesta/tok');
  });
});
