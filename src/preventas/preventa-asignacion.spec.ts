import {
  avisoPreventaLista,
  disponibleTrasPreventa,
  estadoDeLinea,
  factorDeLinea,
  lineasQuePidenPreventa,
  mensajePreventaIncompleta,
  ordenarCola,
  pendienteDeLinea,
  referenciaDePedido,
  repartirAsignaciones,
  resumenPreventaDeNota,
  unidadesAsignadas,
} from './preventa-asignacion';

/**
 * Preventas de PUNTO FERRETERO: el stock que entra se reparte entre los
 * pedidos que esperan, por orden de llegada, sin asignar la misma unidad dos
 * veces ni más de lo que hay.
 */
describe('preventa: reparto del stock', () => {
  const linea = (
    detalleId: number,
    comprobanteId: number,
    cantidad: number,
    asignada = 0,
    extra: Record<string, unknown> = {},
  ) => ({
    detalleId,
    comprobanteId,
    fechaEmision: new Date(2026, 10, comprobanteId),
    cantidad,
    asignada,
    ...extra,
  });

  const suma = (xs: { asignada: number }[]) => xs.reduce((a, x) => a + x.asignada, 0);

  describe('repartirAsignaciones', () => {
    it('sin stock nadie recibe nada', () => {
      const r = repartirAsignaciones([linea(1, 1, 5), linea(2, 2, 3)], 0);
      expect(r.map((x) => x.asignada)).toEqual([0, 0]);
      expect(r.some((x) => x.cambia)).toBe(false);
    });

    it('llena en orden de llegada y el último se queda con lo que sobra', () => {
      const r = repartirAsignaciones([linea(1, 1, 5), linea(2, 2, 3), linea(3, 3, 4)], 7);
      expect(r.map((x) => x.asignada)).toEqual([5, 2, 0]);
    });

    it('nunca asigna más que el stock, por más que se pida', () => {
      const r = repartirAsignaciones([linea(1, 1, 50), linea(2, 2, 50), linea(3, 3, 50)], 60);
      expect(suma(r)).toBe(60);
      expect(r.map((x) => x.asignada)).toEqual([50, 10, 0]);
    });

    it('con stock de sobra cada línea recibe solo lo suyo', () => {
      const r = repartirAsignaciones([linea(1, 1, 5), linea(2, 2, 3)], 100);
      expect(r.map((x) => x.asignada)).toEqual([5, 3]);
    });

    it('si el stock bajó, pierden los últimos de la cola', () => {
      // Antes había 8 y estaban las dos completas; ahora quedan 6.
      const r = repartirAsignaciones([linea(1, 1, 5, 5), linea(2, 2, 3, 3)], 6);
      expect(r.map((x) => x.asignada)).toEqual([5, 1]);
      expect(r.map((x) => x.cambia)).toEqual([false, true]);
    });

    it('es determinista: recalcular dos veces da lo mismo y no cambia nada', () => {
      const cola = [linea(1, 1, 5), linea(2, 2, 3), linea(3, 3, 4)];
      const primera = repartirAsignaciones(cola, 9);
      const segunda = repartirAsignaciones(
        cola.map((l, i) => ({ ...l, asignada: primera[i].asignada })),
        9,
      );
      expect(segunda.map((x) => x.asignada)).toEqual(primera.map((x) => x.asignada));
      expect(segunda.some((x) => x.cambia)).toBe(false);
    });

    it('el orden de entrada no importa: manda la fecha del pedido, luego su id y la línea', () => {
      const desordenada = [linea(3, 3, 4), linea(1, 1, 5), linea(2, 2, 3)];
      const r = repartirAsignaciones(desordenada, 6);
      expect(r.map((x) => [x.detalleId, x.asignada])).toEqual([
        [1, 5],
        [2, 1],
        [3, 0],
      ]);
      // Misma fecha: gana el pedido con id menor; mismo pedido: la línea menor.
      const mismaFecha = [
        { detalleId: 9, comprobanteId: 7, fechaEmision: '2026-11-20', cantidad: 2 },
        { detalleId: 4, comprobanteId: 7, fechaEmision: '2026-11-20', cantidad: 2 },
        { detalleId: 8, comprobanteId: 5, fechaEmision: '2026-11-20', cantidad: 2 },
      ];
      expect(ordenarCola(mismaFecha).map((l) => l.detalleId)).toEqual([8, 4, 9]);
    });

    it('marca la línea que quedó completa en este recálculo (y no la que ya lo estaba)', () => {
      const r = repartirAsignaciones([linea(1, 1, 5, 5), linea(2, 2, 3, 1), linea(3, 3, 4)], 9);
      expect(r.map((x) => x.recienCompleta)).toEqual([false, true, false]);
    });

    it('stock negativo o basura vale cero', () => {
      for (const disponible of [-4, NaN, undefined, null, 'abc']) {
        const r = repartirAsignaciones([linea(1, 1, 5, 2)], disponible);
        expect(r[0].asignada).toBe(0);
        expect(r[0].cambia).toBe(true);
      }
    });

    it('cantidades con decimales (venta por peso) no acumulan error de coma flotante', () => {
      const r = repartirAsignaciones([linea(1, 1, 0.1), linea(2, 2, 0.2), linea(3, 3, 0.3)], 0.3);
      expect(r.map((x) => x.asignada)).toEqual([0.1, 0.2, 0]);
    });

    it('un paquete se asigna entero o no se asigna', () => {
      // Caja de 10 unidades: 2 cajas pedidas, hay 15 unidades sueltas.
      const r = repartirAsignaciones(
        [linea(1, 1, 2, 0, { unidadesPorPaquete: 10 }), linea(2, 2, 6)],
        15,
      );
      // 1 caja (10 u) para el primero; las 5 que sobran van al segundo.
      expect(r.map((x) => x.asignada)).toEqual([1, 5]);
      expect(unidadesAsignadas([{ asignada: 1, unidadesPorPaquete: 10 }, { asignada: 5 }])).toBe(15);
    });

    it('cola vacía o nula no rompe', () => {
      expect(repartirAsignaciones([], 10)).toEqual([]);
      expect(repartirAsignaciones(null as any, 10)).toEqual([]);
    });

    it('propiedad: la suma asignada nunca pasa del stock ni de lo pedido', () => {
      let semilla = 7;
      const azar = () => (semilla = (semilla * 1103515245 + 12345) % 2147483648) / 2147483648;
      for (let caso = 0; caso < 200; caso++) {
        const cola = Array.from({ length: 1 + Math.floor(azar() * 8) }, (_, i) =>
          linea(i + 1, 1 + Math.floor(azar() * 4), Math.floor(azar() * 20), Math.floor(azar() * 20)),
        );
        const disponible = Math.floor(azar() * 60) - 5;
        const r = repartirAsignaciones(cola, disponible);
        expect(suma(r)).toBeLessThanOrEqual(Math.max(0, disponible));
        for (const x of r) {
          expect(x.asignada).toBeGreaterThanOrEqual(0);
          expect(x.asignada).toBeLessThanOrEqual(x.cantidad);
        }
        // Nadie de atrás recibe mientras alguien de adelante sigue incompleto.
        const primeroIncompleto = r.findIndex((x) => x.asignada < x.cantidad);
        if (primeroIncompleto >= 0) {
          expect(r.slice(primeroIncompleto + 1).every((x) => x.asignada === 0)).toBe(true);
        }
      }
    });
  });

  describe('estado y pendiente de una línea', () => {
    it('PENDIENTE, PARCIAL y LISTA', () => {
      expect(estadoDeLinea(5, 0)).toBe('PENDIENTE');
      expect(estadoDeLinea(5, 2)).toBe('PARCIAL');
      expect(estadoDeLinea(5, 5)).toBe('LISTA');
      expect(estadoDeLinea(5, 9)).toBe('LISTA');
      expect(estadoDeLinea(0, 0)).toBe('PENDIENTE');
      expect(estadoDeLinea(5, null)).toBe('PENDIENTE');
    });

    it('lo que falta nunca es negativo', () => {
      expect(pendienteDeLinea(5, 2)).toBe(3);
      expect(pendienteDeLinea(5, 9)).toBe(0);
      expect(pendienteDeLinea(0.3, 0.1)).toBe(0.2);
    });

    it('factor de paquete: 1 salvo que sea mayor', () => {
      expect(factorDeLinea(null)).toBe(1);
      expect(factorDeLinea(1)).toBe(1);
      expect(factorDeLinea(12)).toBe(12);
      expect(factorDeLinea('x')).toBe(1);
    });
  });

  describe('resumenPreventaDeNota (etiqueta del listado)', () => {
    it('sin líneas de preventa no hay etiqueta', () => {
      expect(resumenPreventaDeNota([{ esPreventa: false, cantidad: 2 }])).toBeNull();
      expect(resumenPreventaDeNota([])).toBeNull();
      expect(resumenPreventaDeNota(null)).toBeNull();
    });

    it('cuenta las líneas de preventa y las que siguen esperando', () => {
      expect(
        resumenPreventaDeNota([
          { esPreventa: true, cantidad: 5, cantidadAsignada: 5 },
          { esPreventa: true, cantidad: 3, cantidadAsignada: 1 },
          { esPreventa: false, cantidad: 9, cantidadAsignada: 0 },
        ]),
      ).toEqual({ lineas: 2, pendientes: 1 });
    });

    it('todo completo: 0 pendientes (la etiqueta pasa a "Lista")', () => {
      expect(
        resumenPreventaDeNota([{ esPreventa: true, cantidad: 5, cantidadAsignada: 5 }]),
      ).toEqual({ lineas: 1, pendientes: 0 });
    });
  });

  describe('disponibleTrasPreventa (lo que se le puede vender a otro)', () => {
    it('lo apartado para pedidos no se vende', () => {
      expect(disponibleTrasPreventa(10, 4)).toBe(6);
      expect(disponibleTrasPreventa(10, 0)).toBe(10);
      expect(disponibleTrasPreventa(3, 8)).toBe(0);
    });

    it('al pedido que se convierte se le devuelve lo suyo', () => {
      // 10 en almacén, 7 apartadas: 4 para ESTE pedido y 3 para otro.
      expect(disponibleTrasPreventa(10, 7, 4)).toBe(7);
      // Todo lo apartado es suyo: dispone de todo.
      expect(disponibleTrasPreventa(10, 4, 4)).toBe(10);
    });

    it('lo propio nunca suma por encima de lo disponible', () => {
      expect(disponibleTrasPreventa(10, 2, 9)).toBe(10);
      expect(disponibleTrasPreventa(-3, 2, 2)).toBe(0);
    });
  });

  describe('mensajePreventaIncompleta (convertir antes de que llegue)', () => {
    it('dice cuánto falta y de qué producto', () => {
      expect(
        mensajePreventaIncompleta({
          esPreventaDelPedido: true,
          descripcion: 'CEMENTO SOL 42.5KG',
          solicitado: 10,
          disponible: 4,
        }),
      ).toMatch(/^Faltan 6 de "CEMENTO SOL 42\.5KG" por llegar/);
    });

    it('si alcanza o el producto no es de preventa, no hay mensaje propio', () => {
      expect(
        mensajePreventaIncompleta({
          esPreventaDelPedido: true,
          descripcion: 'X',
          solicitado: 4,
          disponible: 4,
        }),
      ).toBeNull();
      expect(
        mensajePreventaIncompleta({
          esPreventaDelPedido: false,
          descripcion: 'X',
          solicitado: 10,
          disponible: 0,
        }),
      ).toBeNull();
    });
  });

  describe('lineasQuePidenPreventa (qué acepta el backend)', () => {
    it('solo las marcadas con producto del catálogo', () => {
      const r = lineasQuePidenPreventa([
        { productoId: 5, esPreventa: true },
        { productoId: 6 },
        { productoId: 7, esPreventa: 'true' },
        { productoId: null, esPreventa: true, descripcion: 'Flete' },
        { productoId: 8, esPreventa: true },
      ]);
      expect(r).toEqual({ indices: [0, 4], kitRechazado: null });
    });

    it('un kit marcado como preventa se rechaza con su nombre', () => {
      const r = lineasQuePidenPreventa([
        { productoId: null, comboId: 3, esPreventa: true, descripcion: 'KIT: Baño completo' },
        { productoId: 5, esPreventa: true },
      ]);
      expect(r.kitRechazado).toBe('KIT: Baño completo');
      expect(r.indices).toEqual([1]);
    });

    it('un kit sin marcar no molesta', () => {
      expect(lineasQuePidenPreventa([{ comboId: 3, productoId: null }])).toEqual({
        indices: [],
        kitRechazado: null,
      });
    });
  });

  describe('aviso interno', () => {
    it('referencia como en la lista de comprobantes', () => {
      expect(referenciaDePedido({ serie: 'NP01', correlativo: 12 })).toBe('NP01-00000012');
    });

    it('título, mensaje y metaData del aviso', () => {
      const a = avisoPreventaLista({ comprobanteId: 9, referencia: 'NP01-00000012', cliente: 'ACME' });
      expect(a.titulo).toBe('Pedido NP01-00000012 listo: llegó la mercadería');
      expect(a.mensaje).toContain('de ACME');
      expect(a.metaData).toEqual({
        tipo: 'PREVENTA_LISTA',
        comprobanteId: 9,
        referencia: 'NP01-00000012',
      });
    });
  });
});
