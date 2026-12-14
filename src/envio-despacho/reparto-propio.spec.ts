import {
  aCobrarDe,
  cobroDe,
  ATRASO_MAXIMO_ACCION_MS,
  errorDeTransicion,
  horaRealDeAccion,
  esJefeDeReparto,
  esMedioDeCobro,
  esMotorizado,
  filtroDeSituacion,
  leerMotivoNoEntrega,
  motivoGuardado,
  noEntregadoDe,
  redondear2,
  referenciaDeNota,
  repartirCobro,
  saldoDeNota,
  situacionDeReparto,
  SITUACIONES_REPARTO,
  totalesDelPaquete,
  yaEstabaHecho,
} from './reparto-propio';

/** Reparto propio (fase 3): las reglas que comparten el jefe, el motorizado y el enlace. */
describe('reparto propio — reglas', () => {
  describe('quién es quién', () => {
    it('el jefe es el admin o quien el admin marcó', () => {
      expect(esJefeDeReparto({ rol: 'ADMIN_EMPRESA' })).toBe(true);
      expect(esJefeDeReparto({ rol: 'ADMIN_SISTEMA' })).toBe(true);
      expect(esJefeDeReparto({ rol: 'USUARIO_EMPRESA', jefeReparto: true })).toBe(true);
    });

    it('un usuario cualquiera no es jefe', () => {
      expect(esJefeDeReparto({ rol: 'USUARIO_EMPRESA', jefeReparto: false })).toBe(false);
      expect(esJefeDeReparto({ rol: 'USUARIO_EMPRESA' })).toBe(false);
      expect(esJefeDeReparto({ rol: 'RESELLER', jefeReparto: true })).toBe(false);
      expect(esJefeDeReparto(null)).toBe(false);
    });

    it('motorizado es quien tiene un repartidor ligado', () => {
      expect(esMotorizado({ rol: 'USUARIO_EMPRESA', repartidorId: 4 })).toBe(true);
      expect(esMotorizado({ rol: 'USUARIO_EMPRESA', repartidorId: null })).toBe(false);
      expect(esMotorizado({ rol: 'USUARIO_EMPRESA' })).toBe(false);
      expect(esMotorizado(undefined)).toBe(false);
    });
  });

  describe('situación del pedido', () => {
    it('sin repartidor y sin salir: SIN_ASIGNAR', () => {
      expect(situacionDeReparto({ estado: 'PREPARANDO', repartidorId: null })).toBe('SIN_ASIGNAR');
      expect(situacionDeReparto({ estado: 'CONFIRMADO' })).toBe('SIN_ASIGNAR');
    });

    it('con repartidor y sin salir: ASIGNADO', () => {
      expect(situacionDeReparto({ estado: 'PREPARANDO', repartidorId: 3 })).toBe('ASIGNADO');
      expect(situacionDeReparto({ estado: 'CONFIRMADO', repartidorId: 3 })).toBe('ASIGNADO');
    });

    it('en la calle: EN_CAMINO, aunque arrastre un intento fallido viejo', () => {
      expect(situacionDeReparto({ estado: 'EN_CAMINO', repartidorId: 3 })).toBe('EN_CAMINO');
      expect(
        situacionDeReparto({ estado: 'EN_CAMINO', repartidorId: 3, noEntregadoEn: new Date() }),
      ).toBe('EN_CAMINO');
    });

    it('volvió a CONFIRMADO con la marca: NO_ENTREGADO', () => {
      expect(
        situacionDeReparto({ estado: 'CONFIRMADO', repartidorId: 3, noEntregadoEn: new Date() }),
      ).toBe('NO_ENTREGADO');
      // Aunque le hayan quitado el repartidor, sigue siendo un intento fallido.
      expect(
        situacionDeReparto({ estado: 'CONFIRMADO', repartidorId: null, noEntregadoEn: new Date() }),
      ).toBe('NO_ENTREGADO');
    });

    it('lo cerrado gana a todo', () => {
      expect(
        situacionDeReparto({ estado: 'ENTREGADO', repartidorId: null, noEntregadoEn: new Date() }),
      ).toBe('ENTREGADO');
      expect(
        situacionDeReparto({ estado: 'DEVUELTO', repartidorId: 3, noEntregadoEn: new Date() }),
      ).toBe('DEVUELTO');
    });

    it('el filtro de BD dice lo mismo que la etiqueta', () => {
      // Se simula el `where` de Prisma sobre los casos posibles: cada despacho
      // tiene que caer en el filtro de SU situación y en ningún otro.
      const cumple = (d: any, filtro: any): boolean =>
        Object.entries(filtro).every(([campo, cond]: [string, any]) => {
          const v = d[campo] ?? null;
          if (cond === null) return v === null;
          if (typeof cond !== 'object') return v === cond;
          if ('in' in cond) return cond.in.includes(v);
          if ('notIn' in cond) return !cond.notIn.includes(v);
          if ('not' in cond) return v !== cond.not;
          return false;
        });
      const estados = ['PREPARANDO', 'CONFIRMADO', 'EN_CAMINO', 'EN_AGENCIA', 'EN_DESTINO', 'ENTREGADO', 'DEVUELTO'];
      for (const estado of estados) {
        for (const repartidorId of [null, 5]) {
          for (const noEntregadoEn of [null, new Date()]) {
            const d = { estado, repartidorId, noEntregadoEn };
            const situacion = situacionDeReparto(d);
            for (const s of SITUACIONES_REPARTO) {
              expect([JSON.stringify(d), s, cumple(d, filtroDeSituacion(s))]).toEqual([
                JSON.stringify(d),
                s,
                s === situacion,
              ]);
            }
          }
        }
      }
    });

    it('una situación desconocida no filtra', () => {
      expect(filtroDeSituacion(undefined)).toBeNull();
      expect(filtroDeSituacion('CUALQUIERA')).toBeNull();
    });
  });

  describe('lo que puede marcar el motorizado', () => {
    it('"en camino" solo desde un pedido que no salió', () => {
      expect(errorDeTransicion('PREPARANDO', 'EN_CAMINO')).toBeNull();
      expect(errorDeTransicion('CONFIRMADO', 'EN_CAMINO')).toBeNull();
      expect(errorDeTransicion('EN_CAMINO', 'EN_CAMINO')).toMatch(/ya está marcado en camino/);
      expect(errorDeTransicion('EN_AGENCIA', 'EN_CAMINO')).not.toBeNull();
    });

    it('"entregado" desde cualquier pedido abierto', () => {
      expect(errorDeTransicion('PREPARANDO', 'ENTREGADO')).toBeNull();
      expect(errorDeTransicion('CONFIRMADO', 'ENTREGADO')).toBeNull();
      expect(errorDeTransicion('EN_CAMINO', 'ENTREGADO')).toBeNull();
    });

    it('"no entregado" solo si salió', () => {
      expect(errorDeTransicion('EN_CAMINO', 'NO_ENTREGADO')).toBeNull();
      expect(errorDeTransicion('PREPARANDO', 'NO_ENTREGADO')).toMatch(/Primero marca que saliste/);
      expect(errorDeTransicion('CONFIRMADO', 'NO_ENTREGADO')).toMatch(/Primero marca que saliste/);
    });

    it('nada desde entregado o devuelto', () => {
      for (const accion of ['EN_CAMINO', 'ENTREGADO', 'NO_ENTREGADO']) {
        expect(errorDeTransicion('ENTREGADO', accion)).toMatch(/ya figura como entregado/);
        expect(errorDeTransicion('DEVUELTO', accion)).toMatch(/ya figura como devuelto/);
      }
    });

    it('una acción que no es suya se rechaza', () => {
      expect(errorDeTransicion('EN_CAMINO', 'DEVUELTO')).not.toBeNull();
      expect(errorDeTransicion('PREPARANDO', 'PREPARANDO')).not.toBeNull();
    });
  });

  describe('motivos de no entrega', () => {
    it('acepta los del catálogo, en cualquier caja', () => {
      const m = leerMotivoNoEntrega('cliente_ausente');
      expect(m).toEqual({
        motivo: 'CLIENTE_AUSENTE',
        nota: null,
        texto: 'Cliente ausente',
        guardado: 'CLIENTE_AUSENTE',
      });
    });

    it('con nota, la suma al texto y a lo guardado', () => {
      const m = leerMotivoNoEntrega('DIRECCION_INCORRECTA', '  no existe   el número ');
      expect(m).toMatchObject({
        texto: 'Dirección incorrecta — no existe el número',
        guardado: 'DIRECCION_INCORRECTA: no existe el número',
      });
    });

    it('OTRO exige la nota', () => {
      expect(leerMotivoNoEntrega('OTRO')).toEqual({ error: expect.stringMatching(/nota es obligatoria/) });
      expect(leerMotivoNoEntrega('OTRO', '   ')).toHaveProperty('error');
      expect(leerMotivoNoEntrega('OTRO', 'se malogró la moto')).toMatchObject({
        texto: 'se malogró la moto',
        guardado: 'OTRO: se malogró la moto',
      });
    });

    it('rechaza lo que no está en la lista', () => {
      expect(leerMotivoNoEntrega('')).toHaveProperty('error');
      expect(leerMotivoNoEntrega(undefined)).toHaveProperty('error');
      expect(leerMotivoNoEntrega('NO_QUISE')).toHaveProperty('error');
      // No se cuelan propiedades heredadas del objeto.
      expect(leerMotivoNoEntrega('constructor')).toHaveProperty('error');
      expect(leerMotivoNoEntrega('toString')).toHaveProperty('error');
    });

    it('recorta una nota larguísima', () => {
      const m = leerMotivoNoEntrega('OTRO', 'x'.repeat(1000));
      expect('nota' in m && m.nota?.length).toBe(300);
    });

    it('lee lo guardado de vuelta', () => {
      expect(motivoGuardado('CLIENTE_AUSENTE')).toEqual({ motivo: 'CLIENTE_AUSENTE', motivoTexto: 'Cliente ausente' });
      expect(motivoGuardado('NO_TENIA_PAGO: solo tenía 20')).toEqual({
        motivo: 'NO_TENIA_PAGO',
        motivoTexto: 'El cliente no tenía el pago — solo tenía 20',
      });
      expect(motivoGuardado('OTRO: llovía: no se pudo')).toEqual({ motivo: 'OTRO', motivoTexto: 'llovía: no se pudo' });
      expect(motivoGuardado('texto libre viejo')).toEqual({ motivo: 'OTRO', motivoTexto: 'texto libre viejo' });
      expect(motivoGuardado(null)).toBeNull();
      expect(motivoGuardado('  ')).toBeNull();
    });

    it('arma el intento fallido vigente', () => {
      const en = new Date('2026-11-28T15:00:00Z');
      expect(noEntregadoDe({ noEntregadoEn: en, noEntregadoMotivo: 'RECHAZO_PEDIDO', intentosEntrega: 2 })).toEqual({
        en,
        motivo: 'RECHAZO_PEDIDO',
        motivoTexto: 'El cliente rechazó el pedido',
        intentos: 2,
      });
      // Sin marca vigente no hay nada que mostrar, aunque queden intentos contados.
      expect(noEntregadoDe({ noEntregadoEn: null, noEntregadoMotivo: null, intentosEntrega: 2 })).toBeNull();
    });
  });

  describe('dinero', () => {
    it('redondea al céntimo', () => {
      expect(redondear2(10.005)).toBe(10.01);
      expect(redondear2(499.9999999999)).toBe(500);
      expect(redondear2(0.1 + 0.2)).toBe(0.3);
      expect(redondear2('abc')).toBe(0);
      expect(redondear2(null)).toBe(0);
    });

    it('medios de cobro', () => {
      for (const m of ['EFECTIVO', 'yape', 'Plin', 'TRANSFERENCIA', 'pos']) {
        expect(esMedioDeCobro(m)).toBe(true);
      }
      expect(esMedioDeCobro('NO_COBRAR')).toBe(false);
      expect(esMedioDeCobro('')).toBe(false);
      expect(esMedioDeCobro(undefined)).toBe(false);
    });

    it('saldo de una nota: el suyo, o el total si quedó pendiente con saldo 0', () => {
      expect(saldoDeNota({ mtoImpVenta: 100, saldo: 40, estadoPago: 'PAGO_PARCIAL' })).toBe(40);
      expect(saldoDeNota({ mtoImpVenta: 100, saldo: 0, estadoPago: 'COMPLETADO' })).toBe(0);
      expect(saldoDeNota({ mtoImpVenta: 100, saldo: 0, estadoPago: 'PENDIENTE_PAGO' })).toBe(100);
      expect(saldoDeNota({ mtoImpVenta: 100, saldo: -5, estadoPago: 'COMPLETADO' })).toBe(0);
      expect(saldoDeNota(null)).toBe(0);
    });

    it('un paquete con varias notas suma lo de todas, en soles', () => {
      expect(
        totalesDelPaquete([
          { mtoImpVenta: 100, saldo: 100, estadoPago: 'PENDIENTE_PAGO' },
          { mtoImpVenta: 50.5, saldo: 20.25, estadoPago: 'PAGO_PARCIAL' },
          null,
        ]),
      ).toEqual({ total: 150.5, saldoPendiente: 120.25 });
      // Venta en dólares: al tipo de cambio del comprobante.
      expect(
        totalesDelPaquete([
          { mtoImpVenta: 10, saldo: 10, estadoPago: 'PENDIENTE_PAGO', tipoMoneda: 'USD', tipoCambio: 3.75 },
        ]),
      ).toEqual({ total: 37.5, saldoPendiente: 37.5 });
    });

    describe('a cobrar al entregar', () => {
      it('con monto escrito en el despacho, ese', () => {
        expect(aCobrarDe({ montoCOD: 45, tipoVentaReparto: 'CONTRAENTREGA' }, 100)).toBe(45);
        expect(aCobrarDe({ montoCOD: 45.555, tipoVentaReparto: null }, 0)).toBe(45.56);
      });

      it('contraentrega sin monto: lo que falta pagar', () => {
        expect(aCobrarDe({ montoCOD: null, tipoVentaReparto: 'CONTRAENTREGA' }, 80.1)).toBe(80.1);
        expect(aCobrarDe({ montoCOD: 0, tipoVentaReparto: 'CONTRAENTREGA_CAMBIO' }, 30)).toBe(30);
      });

      it('contraentrega ya pagada: 0, nunca el total de nuevo', () => {
        expect(aCobrarDe({ tipoVentaReparto: 'CONTRAENTREGA' }, 0)).toBe(0);
        expect(aCobrarDe({ tipoVentaReparto: 'CONTRAENTREGA' }, -3)).toBe(0);
      });

      it('solo entrega, cambio o recojo sin monto: no cobra', () => {
        expect(aCobrarDe({ tipoVentaReparto: 'SOLO_ENTREGA' }, 100)).toBe(0);
        expect(aCobrarDe({ tipoVentaReparto: 'CAMBIO' }, 100)).toBe(0);
        expect(aCobrarDe({ tipoVentaReparto: 'RECOJO' }, 100)).toBe(0);
        expect(aCobrarDe({ tipoVentaReparto: null }, 100)).toBe(0);
      });

      it('cobro ya confirmado por el jefe: 0', () => {
        expect(
          aCobrarDe({ montoCOD: 45, tipoVentaReparto: 'CONTRAENTREGA', cobroConfirmadoEn: new Date() }, 45),
        ).toBe(0);
      });
    });

    describe('repartir un cobro entre las notas del paquete', () => {
      const notas = [
        { comprobanteId: 1, saldo: 100 },
        { comprobanteId: 2, saldo: 0 },
        { comprobanteId: 3, saldo: 50.5 },
      ];

      it('primero la principal, después las demás', () => {
        expect(repartirCobro(120, notas)).toEqual({
          partes: [
            { comprobanteId: 1, monto: 100 },
            { comprobanteId: 3, monto: 20 },
          ],
          sobrante: 0,
        });
      });

      it('un cobro parcial queda en la principal', () => {
        expect(repartirCobro(60.3, notas)).toEqual({
          partes: [{ comprobanteId: 1, monto: 60.3 }],
          sobrante: 0,
        });
      });

      it('exacto al céntimo', () => {
        expect(repartirCobro(150.5, notas)).toEqual({
          partes: [
            { comprobanteId: 1, monto: 100 },
            { comprobanteId: 3, monto: 50.5 },
          ],
          sobrante: 0,
        });
      });

      it('lo que excede la deuda queda como sobrante', () => {
        expect(repartirCobro(160, notas).sobrante).toBe(9.5);
        expect(repartirCobro(10, [])).toEqual({ partes: [], sobrante: 10 });
      });
    });

    it('el cobro del despacho', () => {
      expect(cobroDe({})).toBeNull();
      const declaradoEn = new Date('2026-11-28T16:00:00Z');
      expect(
        cobroDe({
          cobroDeclaradoMonto: 45,
          cobroDeclaradoMedio: 'YAPE',
          cobroDeclaradoReferencia: '998877',
          cobroDeclaradoEn: declaradoEn,
          cobroDeclaradoPor: 'Luis',
        }),
      ).toEqual({
        monto: 45,
        medio: 'YAPE',
        referencia: '998877',
        declaradoEn,
        declaradoPor: 'Luis',
        confirmadoEn: null,
        confirmadoPor: null,
      });
      // Confirmado directo por el jefe, sin declaración previa: también hay cobro.
      expect(cobroDe({ cobroDeclaradoMonto: 45, cobroConfirmadoEn: declaradoEn, cobroConfirmadoPor: 'Ana' })).toMatchObject({
        monto: 45,
        declaradoEn: null,
        confirmadoPor: 'Ana',
      });
    });

    it('la referencia de la nota', () => {
      expect(referenciaDeNota({ serie: 'NV01', correlativo: 12 })).toBe('NV01-00000012');
    });
  });
});

describe('itemsDelPaquete', () => {
  const { itemsDelPaquete } = jest.requireActual('./reparto-propio');

  it('junta los productos de todas las notas del paquete', () => {
    expect(
      itemsDelPaquete([
        { detalles: [{ cantidad: 1, descripcion: 'Taladro' }] },
        { detalles: [{ cantidad: 2, descripcion: 'Broca 8mm' }] },
      ]),
    ).toEqual([
      { cantidad: 1, descripcion: 'Taladro' },
      { cantidad: 2, descripcion: 'Broca 8mm' },
    ]);
  });

  it('el mismo producto en dos notas sale en una línea con la cantidad sumada', () => {
    expect(
      itemsDelPaquete([
        { detalles: [{ cantidad: 1, descripcion: 'Taladro' }] },
        { detalles: [{ cantidad: '2', descripcion: ' taladro ' }] },
      ]),
    ).toEqual([{ cantidad: 3, descripcion: 'Taladro' }]);
  });

  it('las notas anuladas no viajan', () => {
    expect(
      itemsDelPaquete([
        { detalles: [{ cantidad: 1, descripcion: 'Taladro' }] },
        { estadoEnvioSunat: 'ANULADO', detalles: [{ cantidad: 5, descripcion: 'Broca' }] },
        { estadoPago: 'ANULADO', detalles: [{ cantidad: 5, descripcion: 'Lija' }] },
        null,
      ]),
    ).toEqual([{ cantidad: 1, descripcion: 'Taladro' }]);
  });
});

describe('acciones hechas sin señal', () => {
  const ahora = new Date('2026-12-07T15:00:00.000Z');
  const menos = (min: number) => new Date(ahora.getTime() - min * 60_000).toISOString();
  const mas = (min: number) => new Date(ahora.getTime() + min * 60_000).toISOString();

  describe('horaRealDeAccion', () => {
    it('sin campos, o con basura, vale ahora (como siempre)', () => {
      expect(horaRealDeAccion(undefined, undefined, ahora)).toEqual(ahora);
      expect(horaRealDeAccion('', '', ahora)).toEqual(ahora);
      expect(horaRealDeAccion('no-es-fecha', menos(0), ahora)).toEqual(ahora);
    });

    it('con reloj bien: lo que pasó entre hacerlo y mandarlo', () => {
      expect(horaRealDeAccion(menos(40), menos(0), ahora).toISOString()).toBe(menos(40));
    });

    it('reloj del celular adelantado 3 h: se corrige con enviadoEn', () => {
      expect(horaRealDeAccion(mas(180 - 25), mas(180), ahora).toISOString()).toBe(menos(25));
    });

    it('reloj atrasado 1 día: igual se corrige', () => {
      expect(horaRealDeAccion(menos(1440 + 10), menos(1440), ahora).toISOString()).toBe(menos(10));
    });

    it('nunca en el futuro', () => {
      // Sin enviadoEn se confía en el reloj del celular, pero no más allá de ahora.
      expect(horaRealDeAccion(mas(60), undefined, ahora)).toEqual(ahora);
      // hechoEn después de enviadoEn no tiene sentido: ahora.
      expect(horaRealDeAccion(mas(5), mas(0), ahora)).toEqual(ahora);
    });

    it('nunca más de 48 h atrás', () => {
      const tope = new Date(ahora.getTime() - ATRASO_MAXIMO_ACCION_MS);
      expect(horaRealDeAccion(menos(60 * 72), menos(0), ahora)).toEqual(tope);
      expect(horaRealDeAccion(menos(60 * 72), undefined, ahora)).toEqual(tope);
      expect(horaRealDeAccion(menos(60 * 47), menos(0), ahora).toISOString()).toBe(menos(60 * 47));
    });

    it('sin enviadoEn usa hechoEn tal cual', () => {
      expect(horaRealDeAccion(menos(12), undefined, ahora).toISOString()).toBe(menos(12));
      expect(horaRealDeAccion(menos(12), 'basura', ahora).toISOString()).toBe(menos(12));
    });
  });

  describe('yaEstabaHecho', () => {
    it('la misma marca sobre el mismo estado es un reintento', () => {
      expect(yaEstabaHecho({ estado: 'ENTREGADO' }, 'ENTREGADO')).toBe(true);
      expect(yaEstabaHecho({ estado: 'EN_CAMINO' }, 'en_camino')).toBe(true);
    });

    it('lo demás no lo es (y sigue las reglas de siempre)', () => {
      expect(yaEstabaHecho({ estado: 'DEVUELTO' }, 'ENTREGADO')).toBe(false);
      expect(yaEstabaHecho({ estado: 'ENTREGADO' }, 'EN_CAMINO')).toBe(false);
      expect(yaEstabaHecho({ estado: 'EN_CAMINO' }, 'ENTREGADO')).toBe(false);
      expect(yaEstabaHecho({ estado: 'CONFIRMADO' }, 'EN_CAMINO')).toBe(false);
    });

    it('"no entregado": solo con la marca vigente y el mismo motivo', () => {
      const marcado = { estado: 'CONFIRMADO', noEntregadoEn: new Date(), noEntregadoMotivo: 'CLIENTE_AUSENTE' };
      expect(yaEstabaHecho(marcado, 'NO_ENTREGADO', 'CLIENTE_AUSENTE')).toBe(true);
      expect(yaEstabaHecho(marcado, 'NO_ENTREGADO', 'OTRO: x')).toBe(false);
      expect(yaEstabaHecho({ ...marcado, noEntregadoEn: null }, 'NO_ENTREGADO', 'CLIENTE_AUSENTE')).toBe(false);
      // Volvió a salir: es un intento nuevo, no un reintento.
      expect(yaEstabaHecho({ ...marcado, estado: 'EN_CAMINO' }, 'NO_ENTREGADO', 'CLIENTE_AUSENTE')).toBe(false);
    });
  });
});
