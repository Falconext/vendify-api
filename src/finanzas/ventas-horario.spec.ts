import { horaYDiaEnPeru, normalizarTurnos, resumirVentasPorHorario, turnosGuardados } from './ventas-horario';

// Hora de Perú = UTC − 5.
const lima = (fecha: string, hora: string) => new Date(`${fecha}T${hora}:00-05:00`);

describe('ventas por horario', () => {
  it('hora y día se leen en hora de Perú', () => {
    // Viernes 20-11 a las 23:30 de Lima (ya sábado en UTC).
    expect(horaYDiaEnPeru(lima('2026-11-20', '23:30'))).toEqual({ hora: 23, minuto: 30, dia: 5 });
    expect(horaYDiaEnPeru(lima('2026-11-20', '05:45'))).toEqual({ hora: 5, minuto: 45, dia: 5 });
  });

  it('agrupa por hora, vendedora, franja y canal', () => {
    const r = resumirVentasPorHorario([
      { creadoEn: lima('2026-11-20', '06:10'), vendedorId: 1, vendedorNombre: 'Ana', canalVenta: 'TIKTOK', monto: 50 },
      { creadoEn: lima('2026-11-20', '06:40'), vendedorId: 1, vendedorNombre: 'Ana', canalVenta: 'tiktok', monto: 30 },
      { creadoEn: lima('2026-11-20', '21:05'), vendedorId: 2, vendedorNombre: 'Bea', canalVenta: null, monto: 20 },
    ]);
    expect(r.totalPedidos).toBe(3);
    expect(r.totalMonto).toBe(100);
    expect(r.horaPico).toBe(6);
    expect(r.porHora[6]).toEqual({ hora: 6, pedidos: 2, monto: 80 });
    expect(r.mapaCalor[5][21]).toBe(1);
    const ana = r.porVendedor[0];
    expect(ana).toMatchObject({ nombre: 'Ana', pedidos: 2, horaPico: 6, diasConVentas: 1, promedioPorDia: 2 });
    expect(ana.porFranja).toEqual({ madrugada: 0, manana: 2, tarde: 0, noche: 0 });
    expect(r.porCanal.map((c) => [c.canal, c.pedidos])).toEqual([['TIKTOK', 2], ['SIN_CANAL', 1]]);
  });

  it('con comisión desde el pedido N cuenta días que llegó y pedidos que pagan', () => {
    const filas = Array.from({ length: 12 }, (_, i) => ({
      creadoEn: lima('2026-11-20', `${String(8 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`),
      vendedorId: 1,
      vendedorNombre: 'Ana',
      canalVenta: 'TIKTOK',
      monto: 10,
    }));
    filas.push({ creadoEn: lima('2026-11-21', '09:00'), vendedorId: 1, vendedorNombre: 'Ana', canalVenta: 'TIKTOK', monto: 10 });
    const r = resumirVentasPorHorario(filas, 11);
    expect(r.desdePedido).toBe(11);
    // 20-11: 12 pedidos → pagan el 11 y el 12. 21-11: 1 pedido → no llega.
    expect(r.porVendedor[0]).toMatchObject({ diasConVentas: 2, mejorDia: 12, diasConComision: 1, pedidosConComision: 2 });
    expect(resumirVentasPorHorario(filas).porVendedor[0].pedidosConComision).toBeNull();
  });
});

describe('turnos propios (lives)', () => {
  const turnos = [
    { nombre: 'Live día', desde: '05:30', hasta: '08:30' },
    { nombre: 'Live tarde', desde: '14:30', hasta: '16:30' },
    { nombre: 'Live noche', desde: '20:30', hasta: '23:00' },
  ];

  it('valida nombre, formato, cruces y medianoche', () => {
    expect(normalizarTurnos(turnos)).toEqual([
      { id: 't1', nombre: 'Live día', desde: '05:30', hasta: '08:30' },
      { id: 't2', nombre: 'Live tarde', desde: '14:30', hasta: '16:30' },
      { id: 't3', nombre: 'Live noche', desde: '20:30', hasta: '23:00' },
    ]);
    expect(normalizarTurnos([{ nombre: '', desde: '05:30', hasta: '08:30' }])).toMatch(/nombre/);
    expect(normalizarTurnos([{ nombre: 'A', desde: '5:30', hasta: '08:30' }])).toMatch(/formato/);
    expect(normalizarTurnos([{ nombre: 'A', desde: '08:00', hasta: '08:00' }])).toMatch(/misma hora/);
    expect(
      normalizarTurnos([
        { nombre: 'A', desde: '05:30', hasta: '08:30' },
        { nombre: 'B', desde: '08:00', hasta: '09:00' },
      ]),
    ).toMatch(/se cruzan/);
    // Cruza la medianoche y choca con uno de madrugada.
    expect(
      normalizarTurnos([
        { nombre: 'Trasnoche', desde: '23:00', hasta: '01:00' },
        { nombre: 'Madrugada', desde: '00:30', hasta: '02:00' },
      ]),
    ).toMatch(/se cruzan/);
    expect(turnosGuardados(null)).toBeNull();
    expect(turnosGuardados('basura')).toBeNull();
  });

  it('reparte por turno con minutos, días con turno, promedio y fuera de turno', () => {
    const t = normalizarTurnos(turnos) as any;
    const v = (fecha: string, hora: string, id = 1) => ({
      creadoEn: lima(fecha, hora),
      vendedorId: id,
      vendedorNombre: id === 1 ? 'Nirka' : 'Bea',
      canalVenta: 'TIKTOK',
      monto: 10,
    });
    const r = resumirVentasPorHorario(
      [
        v('2026-11-20', '05:29'), // fuera: el live empieza 5:30
        v('2026-11-20', '05:30'),
        v('2026-11-20', '08:29'),
        v('2026-11-21', '06:00'),
        v('2026-11-20', '15:00', 2),
        v('2026-11-20', '16:00', 2),
        v('2026-11-20', '16:10', 2),
        v('2026-11-20', '16:30', 2), // fuera: termina 16:30
      ],
      null,
      t,
    );
    expect(r.turnosPropios).toBe(true);
    expect(r.franjas.map((f) => [f.nombre, f.pedidos, f.dias, f.promedioPorDia, f.porcentaje])).toEqual([
      ['Live día', 3, 2, 1.5, 37.5],
      ['Live tarde', 3, 1, 3, 37.5],
      ['Live noche', 0, 0, 0, 0],
      ['Fuera de turno', 2, 1, 2, 25],
    ]);
    const nirka = r.porVendedor.find((x) => x.nombre === 'Nirka')!;
    expect(nirka.porFranja).toEqual({ t1: 3, t2: 0, t3: 0, fuera: 1 });
  });

  it('sin turnos propios usa mañana/tarde/noche y no muestra "fuera"', () => {
    const r = resumirVentasPorHorario(
      [{ creadoEn: lima('2026-11-20', '13:00'), vendedorId: 1, vendedorNombre: 'A', canalVenta: null, monto: 5 }],
    );
    expect(r.turnosPropios).toBe(false);
    expect(r.franjas.map((f) => f.id)).toEqual(['madrugada', 'manana', 'tarde', 'noche']);
    expect(r.franjas[2]).toMatchObject({ desde: '12:00', hasta: '18:00', pedidos: 1, dias: 1 });
  });
});
